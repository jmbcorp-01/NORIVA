import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Paddle (웹 결제, 판매 대행). 웹에서는 NORIVA 패스 월 구독만 팔아요.
 *  - 결제 창: Paddle.js 오버레이 (클라이언트 토큰 PADDLE_CLIENT_TOKEN, 가격 PADDLE_PASS_PRICE_ID)
 *  - 결과: Paddle이 보내는 알림(webhook)만 믿어요. 서명(PADDLE_WEBHOOK_SECRET)을 확인한 뒤 패스를 켜고 끄고 결제 기록을 남겨요.
 *  - 해지: 서버가 Paddle API(PADDLE_API_KEY)로 '다음 결제일에 해지'를 요청해요.
 * 키는 AWS Secrets Manager의 앱 비밀 값 묶음에 '행 추가'로 넣어요. 하나라도 없으면 웹 패스 결제는 꺼져 있어요.
 */

export type PaddleEnv = "sandbox" | "production";

export function paddleEnv(env = process.env): PaddleEnv {
  return env.PADDLE_ENV === "production" ? "production" : "sandbox";
}

export function paddleConfigured(env = process.env): boolean {
  return Boolean(env.PADDLE_CLIENT_TOKEN && env.PADDLE_PASS_PRICE_ID && env.PADDLE_WEBHOOK_SECRET && env.PADDLE_API_KEY);
}

export function paddleApiBase(env = process.env): string {
  return env.PADDLE_API_BASE || (paddleEnv(env) === "production" ? "https://api.paddle.com" : "https://sandbox-api.paddle.com");
}

/** 알림 서명 확인. 헤더 모양: "ts=1700000000;h1=<hex>". 5분보다 오래된 알림은 받지 않아요(같은 알림 재전송 막기). */
export function verifyPaddleSignature(raw: string, header: string | null, secret: string, nowSec = Math.floor(Date.now() / 1000)): boolean {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(
    header.split(";").map((kv) => {
      const i = kv.indexOf("=");
      return [kv.slice(0, i).trim(), kv.slice(i + 1).trim()];
    }),
  );
  const ts = Number(parts.ts);
  const h1 = parts.h1;
  if (!Number.isFinite(ts) || !h1 || Math.abs(nowSec - ts) > 300) return false;
  const expected = createHmac("sha256", secret).update(`${parts.ts}:${raw}`).digest("hex");
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(h1, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * 결제 창에 실어 보내는 회원 표시. 회원 번호에 서명을 붙여서, 알림이 왔을 때 우리가 연 결제 창인지 확인해요.
 * (서명 키는 알림 서명 키와 같은 값을 써요. 새 비밀 값을 따로 만들지 않으려고요.)
 */
export function readerTag(readerId: string, secret: string): { readerId: string; sig: string } {
  return { readerId, sig: createHmac("sha256", secret).update(`reader:${readerId}`).digest("hex").slice(0, 32) };
}

export function readerFromTag(custom: unknown, secret: string): string | null {
  const c = custom as { readerId?: unknown; sig?: unknown } | null;
  if (!c || typeof c.readerId !== "string" || typeof c.sig !== "string") return null;
  const want = readerTag(c.readerId, secret).sig;
  const a = Buffer.from(want);
  const b = Buffer.from(c.sig);
  return a.length === b.length && timingSafeEqual(a, b) ? c.readerId : null;
}

type SubData = {
  id?: string;
  status?: string;
  customer_id?: string;
  custom_data?: unknown;
  current_billing_period?: { starts_at?: string; ends_at?: string } | null;
  scheduled_change?: { action?: string; effective_at?: string } | null;
  canceled_at?: string | null;
  updated_at?: string;
};

export type PassChange = {
  readerId: string;
  externalId: string;
  customerId: string | null;
  status: "active" | "canceled";
  expiresAt: Date;
  renews: boolean;
  /** Paddle 쪽에서 구독이 바뀐 시각. 알림이 순서 없이 와도 오래된 알림이 새 상태를 덮지 않게 해요 */
  at: Date;
};

/**
 * Paddle 구독 알림을 우리 패스 상태로 바꿔요.
 *  - active / trialing / past_due(결제 재시도 중): 이번 결제 기간 끝까지 볼 수 있어요
 *  - 해지 예약(scheduled_change.action = cancel): 기간 끝까지 보고 갱신은 안 해요
 *  - canceled / paused: 바로 끝나요
 * 서명된 회원 표시가 없으면 null (우리가 연 결제 창이 아니에요).
 */
export function passChangeFrom(data: SubData, secret: string, now = new Date()): PassChange | null {
  const readerId = readerFromTag(data.custom_data, secret);
  if (!readerId || !data.id) return null;
  const at = data.updated_at && !Number.isNaN(Date.parse(data.updated_at)) ? new Date(data.updated_at) : now;
  const base = { readerId, externalId: data.id, customerId: data.customer_id ?? null, at };
  const ends = data.current_billing_period?.ends_at ? new Date(data.current_billing_period.ends_at) : null;
  if (data.status === "active" || data.status === "trialing" || data.status === "past_due") {
    const cancelling = data.scheduled_change?.action === "cancel";
    return { ...base, status: "active", expiresAt: ends ?? now, renews: !cancelling };
  }
  return { ...base, status: "canceled", expiresAt: now, renews: false };
}

/** 결제 완료(transaction.completed) 알림을 결제 기록으로. 금액은 Paddle이 최소 단위 문자열로 줘요 (원화는 원, 달러는 센트). */
export function paymentFrom(data: {
  id?: string;
  subscription_id?: string | null;
  currency_code?: string;
  custom_data?: unknown;
  details?: { totals?: { grand_total?: string; total?: string } };
}, secret: string): { readerId: string; transactionId: string; subscriptionId: string | null; currency: string; amountMinor: number; amountKrw: number } | null {
  const readerId = readerFromTag(data.custom_data, secret);
  if (!readerId || !data.id) return null;
  const currency = (data.currency_code || "KRW").toUpperCase();
  const amountMinor = Number(data.details?.totals?.grand_total ?? data.details?.totals?.total ?? 0) || 0;
  return { readerId, transactionId: data.id, subscriptionId: data.subscription_id ?? null, currency, amountMinor, amountKrw: currency === "KRW" ? amountMinor : 0 };
}

/**
 * 환불·지불 거절(adjustment) 알림 → 결제 기록 상태. 승인된 환불·지불 거절만 반영해요.
 * 전액이면 refunded, 일부면 partial_refunded.
 */
export function refundFrom(data: { action?: string; status?: string; type?: string; transaction_id?: string }): { transactionId: string; status: "refunded" | "partial_refunded" } | null {
  if (!data.transaction_id || data.status !== "approved") return null;
  if (data.action !== "refund" && data.action !== "chargeback") return null;
  return { transactionId: data.transaction_id, status: data.type === "partial" ? "partial_refunded" : "refunded" };
}

/** 다음 결제일에 해지 (이번 기간은 그대로 볼 수 있어요) */
export async function cancelAtPeriodEnd(subscriptionId: string, env = process.env): Promise<void> {
  const res = await fetch(`${paddleApiBase(env)}/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`, {
    method: "POST",
    headers: { authorization: `Bearer ${env.PADDLE_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ effective_from: "next_billing_period" }),
  });
  if (!res.ok) throw new Error(`paddle cancel ${res.status}`);
}
