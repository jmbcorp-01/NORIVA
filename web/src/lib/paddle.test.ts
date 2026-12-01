import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { paddleApiBase, paddleConfigured, paddleEnv, passChangeFrom, paymentFrom, readerFromTag, readerTag, refundFrom, verifyPaddleSignature } from "./paddle";

const SECRET = "pdl_ntfset_test_secret";
const READER = "11111111-2222-3333-4444-555555555555";

function sign(raw: string, ts: number, secret = SECRET) {
  return `ts=${ts};h1=${createHmac("sha256", secret).update(`${ts}:${raw}`).digest("hex")}`;
}

describe("Paddle 알림 서명", () => {
  const raw = JSON.stringify({ event_type: "subscription.created", data: { id: "sub_1" } });
  const now = 1_800_000_000;

  it("맞는 서명은 받아요", () => {
    expect(verifyPaddleSignature(raw, sign(raw, now), SECRET, now)).toBe(true);
  });

  it("본문이 바뀌었거나 다른 키로 서명했으면 거절해요", () => {
    expect(verifyPaddleSignature(raw + " ", sign(raw, now), SECRET, now)).toBe(false);
    expect(verifyPaddleSignature(raw, sign(raw, now, "other"), SECRET, now)).toBe(false);
  });

  it("5분보다 오래된 알림(재전송 공격)은 거절해요", () => {
    expect(verifyPaddleSignature(raw, sign(raw, now - 301), SECRET, now)).toBe(false);
    expect(verifyPaddleSignature(raw, sign(raw, now - 299), SECRET, now)).toBe(true);
  });

  it("헤더가 없거나 모양이 틀리거나 비밀 값이 비었으면 거절해요", () => {
    expect(verifyPaddleSignature(raw, null, SECRET, now)).toBe(false);
    expect(verifyPaddleSignature(raw, "garbage", SECRET, now)).toBe(false);
    expect(verifyPaddleSignature(raw, `ts=${now};h1=zz`, SECRET, now)).toBe(false);
    expect(verifyPaddleSignature(raw, sign(raw, now, ""), "", now)).toBe(false);
  });
});

describe("결제 창의 회원 표시", () => {
  it("우리가 서명한 표시만 회원 번호로 돌려줘요", () => {
    const tag = readerTag(READER, SECRET);
    expect(readerFromTag(tag, SECRET)).toBe(READER);
  });

  it("남의 회원 번호로 바꾸거나 서명이 없으면 무시해요", () => {
    const tag = readerTag(READER, SECRET);
    expect(readerFromTag({ ...tag, readerId: "99999999-2222-3333-4444-555555555555" }, SECRET)).toBeNull();
    expect(readerFromTag({ readerId: READER }, SECRET)).toBeNull();
    expect(readerFromTag(null, SECRET)).toBeNull();
    expect(readerFromTag(tag, "other")).toBeNull();
  });
});

describe("구독 알림 → 패스 상태", () => {
  const now = new Date("2026-12-01T00:00:00Z");
  const base = {
    id: "sub_1",
    customer_id: "ctm_1",
    custom_data: readerTag(READER, SECRET),
    current_billing_period: { starts_at: "2026-12-01T00:00:00Z", ends_at: "2027-01-01T00:00:00Z" },
    updated_at: "2026-12-01T00:00:05Z",
  };

  it("이용 중·체험 중·결제 재시도 중이면 이번 기간 끝까지 보고 갱신돼요", () => {
    for (const status of ["active", "trialing", "past_due"]) {
      const c = passChangeFrom({ ...base, status }, SECRET, now);
      expect(c).toMatchObject({ readerId: READER, externalId: "sub_1", customerId: "ctm_1", status: "active", renews: true });
      expect(c?.expiresAt.toISOString()).toBe("2027-01-01T00:00:00.000Z");
      expect(c?.at.toISOString()).toBe("2026-12-01T00:00:05.000Z");
    }
  });

  it("해지 예약이면 기간 끝까지 보고 갱신은 안 돼요", () => {
    const c = passChangeFrom({ ...base, status: "active", scheduled_change: { action: "cancel", effective_at: "2027-01-01T00:00:00Z" } }, SECRET, now);
    expect(c).toMatchObject({ status: "active", renews: false });
    expect(c?.expiresAt.toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });

  it("해지·일시정지면 바로 끝나요", () => {
    for (const status of ["canceled", "paused"]) {
      const c = passChangeFrom({ ...base, status, current_billing_period: null }, SECRET, now);
      expect(c).toMatchObject({ status: "canceled", renews: false });
      expect(c?.expiresAt).toEqual(now);
    }
  });

  it("우리 결제 창이 아니면(서명된 회원 표시 없음) 무시해요", () => {
    expect(passChangeFrom({ ...base, status: "active", custom_data: { readerId: READER } }, SECRET, now)).toBeNull();
    expect(passChangeFrom({ ...base, status: "active", id: undefined }, SECRET, now)).toBeNull();
  });
});

describe("결제 완료 알림 → 결제 기록", () => {
  it("원화는 원 단위 그대로, 달러는 센트로 적고 원화 금액은 0이에요", () => {
    const tag = readerTag(READER, SECRET);
    expect(paymentFrom({ id: "txn_1", subscription_id: "sub_1", currency_code: "KRW", custom_data: tag, details: { totals: { grand_total: "6900" } } }, SECRET)).toEqual({
      readerId: READER,
      transactionId: "txn_1",
      subscriptionId: "sub_1",
      currency: "KRW",
      amountMinor: 6900,
      amountKrw: 6900,
    });
    expect(paymentFrom({ id: "txn_2", currency_code: "usd", custom_data: tag, details: { totals: { total: "499" } } }, SECRET)).toMatchObject({ currency: "USD", amountMinor: 499, amountKrw: 0, subscriptionId: null });
  });

  it("회원 표시가 없으면 무시해요", () => {
    expect(paymentFrom({ id: "txn_1", custom_data: null }, SECRET)).toBeNull();
  });
});

describe("환불 알림", () => {
  it("승인된 환불·지불 거절만 반영해요", () => {
    expect(refundFrom({ action: "refund", status: "approved", type: "full", transaction_id: "txn_1" })).toEqual({ transactionId: "txn_1", status: "refunded" });
    expect(refundFrom({ action: "refund", status: "approved", type: "partial", transaction_id: "txn_1" })).toEqual({ transactionId: "txn_1", status: "partial_refunded" });
    expect(refundFrom({ action: "chargeback", status: "approved", type: "full", transaction_id: "txn_1" })?.status).toBe("refunded");
    expect(refundFrom({ action: "refund", status: "pending_approval", transaction_id: "txn_1" })).toBeNull();
    expect(refundFrom({ action: "credit", status: "approved", transaction_id: "txn_1" })).toBeNull();
    expect(refundFrom({ action: "refund", status: "approved" })).toBeNull();
  });
});

describe("설정", () => {
  it("키 네 개가 다 있어야 켜져요", () => {
    const all = { PADDLE_CLIENT_TOKEN: "a", PADDLE_PASS_PRICE_ID: "b", PADDLE_WEBHOOK_SECRET: "c", PADDLE_API_KEY: "d" } as unknown as NodeJS.ProcessEnv;
    expect(paddleConfigured(all)).toBe(true);
    expect(paddleConfigured({ ...all, PADDLE_API_KEY: "" })).toBe(false);
  });

  it("PADDLE_ENV=production일 때만 실제 결제 주소를 써요", () => {
    expect(paddleEnv({} as unknown as NodeJS.ProcessEnv)).toBe("sandbox");
    expect(paddleApiBase({} as unknown as NodeJS.ProcessEnv)).toBe("https://sandbox-api.paddle.com");
    expect(paddleApiBase({ PADDLE_ENV: "production" } as unknown as NodeJS.ProcessEnv)).toBe("https://api.paddle.com");
  });
});
