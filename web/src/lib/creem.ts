import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Creem (웹 결제, 판매 대행). 웹에서는 NORIVA 패스 월 구독과 등불 묶음(일회성 상품)을 팔아요.
 *  - 결제 창: 서버가 Creem API로 결제 창을 만들고 그 주소로 보내요 (Creem이 호스팅하는 결제 페이지).
 *    패스는 CREEM_PRODUCT_ID, 등불 묶음은 판매 관리의 상품마다 적은 Creem 상품 ID(coin_products.creem_product_id)를 써요.
 *  - 결과: Creem이 보내는 알림(webhook)만 믿어요. 서명(CREEM_WEBHOOK_SECRET)을 확인한 뒤 패스를 켜고 끄거나 등불을 넣고, 결제 기록을 남겨요.
 *  - 해지: 서버가 Creem API(CREEM_API_KEY)로 '이번 기간 끝에 해지'를 요청해요.
 * 키는 AWS Secrets Manager의 앱 비밀 값 묶음에 '행 추가'로 넣어요. 하나라도 없으면 웹 패스 결제는 꺼져 있어요.
 * CREEM_ENV=live 일 때만 실제 결제 주소를 써요 (그 밖에는 시험 모드).
 */

export type CreemEnv = "test" | "live";

export function creemEnv(env = process.env): CreemEnv {
  return env.CREEM_ENV === "live" ? "live" : "test";
}

export function creemConfigured(env = process.env): boolean {
  return Boolean(env.CREEM_API_KEY && env.CREEM_PRODUCT_ID && env.CREEM_WEBHOOK_SECRET);
}

export function creemApiBase(env = process.env): string {
  return env.CREEM_API_BASE || (creemEnv(env) === "live" ? "https://api.creem.io" : "https://test-api.creem.io");
}

const TOLERANCE_SEC = 300;

function safeEq(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * 알림 서명 확인. Creem은 두 가지 방식 중 하나로 서명해요 (공식 SDK와 같은 규칙).
 *  1) Standard Webhooks: webhook-id, webhook-timestamp, webhook-signature("v1,<base64>") 헤더.
 *     서명 = HMAC-SHA256(비밀 값(whsec_ 뒤를 base64 풀기), "id.timestamp.본문"). 5분보다 오래된 알림은 받지 않아요.
 *  2) 예전 방식: creem-signature 헤더 = HMAC-SHA256(비밀 값 그대로, 본문)의 hex.
 */
export function verifyCreemSignature(raw: string, headers: Headers, secret: string, nowSec = Math.floor(Date.now() / 1000)): boolean {
  if (!secret) return false;
  const id = headers.get("webhook-id");
  const ts = headers.get("webhook-timestamp");
  const sig = headers.get("webhook-signature");
  if (id && ts && sig) {
    const t = Number.parseInt(ts, 10);
    if (!Number.isFinite(t) || Math.abs(nowSec - t) > TOLERANCE_SEC) return false;
    const key = Buffer.from(secret.startsWith("whsec_") ? secret.slice(6) : secret, "base64");
    const expected = createHmac("sha256", key).update(`${id}.${ts}.${raw}`).digest("base64");
    return sig.split(" ").some((v) => {
      const [ver, s] = v.split(",");
      return ver === "v1" && !!s && safeEq(s, expected);
    });
  }
  const legacy = headers.get("creem-signature") ?? headers.get("x-creem-signature");
  if (!legacy) return false;
  const got = legacy.trim().replace(/^sha256=/, "").toLowerCase();
  return safeEq(got, createHmac("sha256", secret).update(raw).digest("hex"));
}

/**
 * 결제 창에 실어 보내는 회원 표시(metadata). 회원 번호에 서명을 붙여서, 알림이 왔을 때 우리가 연 결제 창인지 확인해요.
 * (서명 키는 알림 서명 키와 같은 값을 써요. 새 비밀 값을 따로 만들지 않으려고요.)
 */
export function readerTag(readerId: string, secret: string): { readerId: string; sig: string } {
  return { readerId, sig: createHmac("sha256", secret).update(`reader:${readerId}`).digest("hex").slice(0, 32) };
}

export function readerFromTag(meta: unknown, secret: string): string | null {
  const c = meta as { readerId?: unknown; sig?: unknown } | null | undefined;
  if (!c || typeof c.readerId !== "string" || typeof c.sig !== "string") return null;
  return safeEq(readerTag(c.readerId, secret).sig, c.sig) ? c.readerId : null;
}

/** Creem 구독 (알림의 object 또는 결제 완료 알림 안의 subscription). 필드 이름은 Creem API 그대로 */
export type CreemSubscription = {
  id?: string;
  status?: string;
  customer?: string | { id?: string; email?: string } | null;
  metadata?: Record<string, unknown> | null;
  current_period_end_date?: string | null;
  canceled_at?: string | null;
  updated_at?: string;
  last_transaction_id?: string;
  last_transaction?: CreemTransaction | null;
};

export type CreemTransaction = {
  id?: string;
  amount?: number;
  amount_paid?: number | null;
  currency?: string;
  status?: string;
  subscription?: string | null;
};

export type PassChange = {
  readerId: string;
  externalId: string;
  customerId: string | null;
  status: "active" | "canceled";
  expiresAt: Date;
  renews: boolean;
  /** Creem 쪽에서 구독이 바뀐 시각. 알림이 순서 없이 와도 오래된 알림이 새 상태를 덮지 않게 해요 */
  at: Date;
};

export function subscriptionReader(sub: CreemSubscription, secret: string): string | null {
  return readerFromTag(sub.metadata, secret);
}

/**
 * Creem 구독을 우리 패스 상태로 바꿔요. readerId는 구독의 회원 표시나 저장해 둔 구독 번호로 찾은 값이에요.
 *  - active / trialing / past_due(결제 재시도 중): 이번 결제 기간 끝까지 볼 수 있어요
 *  - scheduled_cancel(해지 예약): 기간 끝까지 보고 갱신은 안 해요
 *  - canceled / expired / unpaid / paused: 바로 끝나요
 */
export function passChangeFrom(sub: CreemSubscription, readerId: string, now = new Date()): PassChange | null {
  if (!sub.id) return null;
  const at = sub.updated_at && !Number.isNaN(Date.parse(sub.updated_at)) ? new Date(sub.updated_at) : now;
  const customerId = typeof sub.customer === "string" ? sub.customer : (sub.customer?.id ?? null);
  const base = { readerId, externalId: sub.id, customerId, at };
  const ends = sub.current_period_end_date && !Number.isNaN(Date.parse(sub.current_period_end_date)) ? new Date(sub.current_period_end_date) : null;
  if (sub.status === "active" || sub.status === "trialing" || sub.status === "past_due") {
    return { ...base, status: "active", expiresAt: ends ?? now, renews: true };
  }
  if (sub.status === "scheduled_cancel") {
    return { ...base, status: "active", expiresAt: ends ?? now, renews: false };
  }
  return { ...base, status: "canceled", expiresAt: now, renews: false };
}

/**
 * 결제(subscription.paid의 마지막 거래)를 결제 기록으로. 금액은 최소 단위(달러는 센트, 원화는 원)예요.
 * 0원(무료 체험 시작)은 적지 않아요.
 */
export function paymentFrom(sub: CreemSubscription): { transactionId: string; currency: string; amountMinor: number; amountKrw: number } | null {
  const tx = sub.last_transaction;
  const transactionId = tx?.id ?? sub.last_transaction_id;
  if (!tx || !transactionId) return null;
  const amountMinor = Number(tx.amount_paid ?? tx.amount ?? 0) || 0;
  if (amountMinor <= 0) return null;
  const currency = (tx.currency || "USD").toUpperCase();
  return { transactionId, currency, amountMinor, amountKrw: currency === "KRW" ? amountMinor : 0 };
}

/**
 * 환불 알림(refund.created) → 결제 기록 상태. 끝난(succeeded) 환불만 반영해요. 전액이면 refunded, 일부면 partial_refunded.
 * keys: 결제 기록을 찾을 번호들 (거래 번호가 먼저, 등불 결제는 주문 번호로 적힌 경우도 있어서 함께 봐요).
 */
export function refundFrom(r: {
  status?: string;
  refund_amount?: number;
  transaction?: (CreemTransaction & { order?: string | null }) | string | null;
  order?: { id?: string } | string | null;
}): { transactionId: string; keys: string[]; status: "refunded" | "partial_refunded" } | null {
  if (r.status !== "succeeded" || !r.transaction) return null;
  const tx = typeof r.transaction === "string" ? { id: r.transaction } : r.transaction;
  if (!tx.id) return null;
  const paid = Number(tx.amount_paid ?? tx.amount ?? 0);
  const partial = paid > 0 && Number(r.refund_amount ?? 0) < paid;
  const orderId = typeof r.order === "string" ? r.order : (r.order?.id ?? ("order" in tx && typeof tx.order === "string" ? tx.order : ""));
  const keys = [...new Set([tx.id, orderId].filter((k): k is string => Boolean(k)))];
  return { transactionId: tx.id, keys, status: partial ? "partial_refunded" : "refunded" };
}

/** 결제 완료 알림(checkout.completed)의 주문. 등불 같은 일회성 상품이면 order.type이 onetime이에요 */
export type CreemOrder = {
  id?: string;
  transaction?: string | null;
  product?: string | { id?: string } | null;
  amount?: number;
  amount_paid?: number | null;
  currency?: string;
  status?: string;
  type?: string;
};

export type CoinOrder = { readerId: string; creemProductId: string; transactionId: string; orderId: string; currency: string; amountMinor: number };

/**
 * 결제 완료 알림 → 등불 결제. 구독이 붙은 결제(패스)나 결제가 끝나지 않은 주문은 null이에요.
 * 회원은 우리가 결제 창에 실어 보낸 서명된 회원 표시로만 찾아요. 결제 기록 번호는 거래 번호(환불 알림과 같은 번호), 없으면 주문 번호예요.
 */
export function coinOrderFrom(obj: { subscription?: unknown; order?: CreemOrder | null; product?: string | { id?: string } | null; metadata?: unknown }, secret: string): CoinOrder | null {
  if (obj.subscription) return null;
  const o = obj.order;
  if (!o || !o.id || o.type === "recurring") return null;
  if (o.status && o.status !== "paid" && o.status !== "completed") return null;
  const readerId = readerFromTag(obj.metadata, secret);
  if (!readerId) return null;
  const pid = (x: string | { id?: string } | null | undefined) => (typeof x === "string" ? x : (x?.id ?? ""));
  const creemProductId = pid(o.product) || pid(obj.product);
  if (!creemProductId) return null;
  return {
    readerId,
    creemProductId,
    transactionId: o.transaction || o.id,
    orderId: o.id,
    currency: (o.currency || "USD").toUpperCase(),
    amountMinor: Number(o.amount_paid ?? o.amount ?? 0) || 0,
  };
}

async function call(path: string, body: unknown, env = process.env): Promise<Record<string, unknown>> {
  const res = await fetch(`${creemApiBase(env)}${path}`, {
    method: "POST",
    headers: { "x-api-key": env.CREEM_API_KEY ?? "", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`creem ${path} ${res.status}`);
  return (await res.json()) as Record<string, unknown>;
}

/**
 * 결제 창 만들기 → Creem 결제 페이지 주소.
 * productId를 주지 않으면 패스(CREEM_PRODUCT_ID)예요. 등불 묶음은 상품마다의 Creem 상품 ID와 결제마다 새 requestId를 줘요.
 */
export async function createCheckout(
  o: { readerId: string; email?: string | null; successUrl: string; productId?: string; requestId?: string },
  env = process.env,
): Promise<string> {
  const secret = env.CREEM_WEBHOOK_SECRET ?? "";
  const out = await call(
    "/v1/checkouts",
    {
      product_id: o.productId || env.CREEM_PRODUCT_ID,
      request_id: o.requestId || o.readerId,
      units: 1,
      success_url: o.successUrl,
      metadata: readerTag(o.readerId, secret),
      ...(o.email ? { customer: { email: o.email } } : {}),
    },
    env,
  );
  const url = out.checkout_url;
  if (typeof url !== "string" || !url.startsWith("https://")) throw new Error("creem checkout_url missing");
  return url;
}

/** 이번 기간 끝에 해지 (그때까지는 그대로 볼 수 있어요) */
export async function cancelAtPeriodEnd(subscriptionId: string, env = process.env): Promise<void> {
  await call(`/v1/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`, { mode: "scheduled", onExecute: "cancel" }, env);
}

/** 웹 패스 가격과 무료 체험 (화면에 보여 줄 값) */
export type PassOffer = { usd: string; trialDays: number };

/**
 * Creem 상품(GET /v1/products) → 패스 가격·체험 일수. 달러가 아니거나 가격을 모르면 null이에요.
 * 체험 기간은 Creem이 쓰는 이름이 바뀌어도 읽히도록 trial이 들어간 숫자 필드(일 단위)나 { 길이, 단위 } 꼴을 찾아요. 못 찾으면 trialDays는 null.
 */
export function offerFromProduct(p: Record<string, unknown> | null | undefined): { usd: string | null; trialDays: number | null } {
  if (!p || typeof p !== "object") return { usd: null, trialDays: null };
  const price = Number(p.price);
  const currency = String(p.currency ?? "USD").toUpperCase();
  const usd = Number.isFinite(price) && price > 0 && currency === "USD" ? (price / 100).toFixed(2) : null;
  const days = (v: unknown, unit?: unknown): number | null => {
    const n = typeof v === "string" ? Number.parseInt(v, 10) : Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 365) return null;
    const u = String(unit ?? "day").toLowerCase();
    return u.startsWith("week") ? n * 7 : u.startsWith("month") ? n * 30 : u.startsWith("day") ? n : null;
  };
  let trialDays: number | null = null;
  for (const [k, v] of Object.entries(p)) {
    if (!/trial/i.test(k) || trialDays !== null) continue;
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      trialDays = days(o.days ?? o.length ?? o.interval_count ?? o.duration ?? o.value, o.unit ?? o.interval ?? o.period);
    } else if (typeof v === "number" || (typeof v === "string" && /^\d+$/.test(v))) {
      trialDays = days(v, /week/i.test(k) ? "week" : /month/i.test(k) ? "month" : "day");
    }
  }
  return { usd, trialDays };
}

/** Creem에 등록된 상품 읽기 (가격·체험 확인용). 실패하면 null */
export async function fetchCreemProduct(productId: string, env = process.env): Promise<Record<string, unknown> | null> {
  if (!env.CREEM_API_KEY || !productId) return null;
  try {
    const res = await fetch(`${creemApiBase(env)}/v1/products?product_id=${encodeURIComponent(productId)}`, {
      headers: { "x-api-key": env.CREEM_API_KEY },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}
