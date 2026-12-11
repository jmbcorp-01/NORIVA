import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { coinOrderFrom, creemApiBase, offerFromProduct, creemConfigured, creemEnv, passChangeFrom, paymentFrom, readerFromTag, readerTag, refundFrom, subscriptionReader, verifyCreemSignature } from "./creem";

const SECRET = "whsec_" + Buffer.from("creem-test-secret-key").toString("base64");
const LEGACY = "creem_legacy_secret";
const READER = "11111111-2222-3333-4444-555555555555";

function std(raw: string, ts: number, id = "msg_1", secret = SECRET) {
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const sig = createHmac("sha256", key).update(`${id}.${ts}.${raw}`).digest("base64");
  return new Headers({ "webhook-id": id, "webhook-timestamp": String(ts), "webhook-signature": `v1,${sig}` });
}

describe("Creem 알림 서명", () => {
  const raw = JSON.stringify({ eventType: "subscription.active", object: { id: "sub_1" } });
  const now = 1_800_000_000;

  it("표준 방식(webhook-signature) 서명을 받아요", () => {
    expect(verifyCreemSignature(raw, std(raw, now), SECRET, now)).toBe(true);
  });

  it("본문이 바뀌었거나 다른 키, 5분 넘은 알림은 거절해요", () => {
    expect(verifyCreemSignature(raw + " ", std(raw, now), SECRET, now)).toBe(false);
    expect(verifyCreemSignature(raw, std(raw, now, "msg_1", "whsec_" + Buffer.from("other").toString("base64")), SECRET, now)).toBe(false);
    expect(verifyCreemSignature(raw, std(raw, now - 301), SECRET, now)).toBe(false);
    expect(verifyCreemSignature(raw, std(raw, now - 299), SECRET, now)).toBe(true);
  });

  it("예전 방식(creem-signature hex)도 받아요", () => {
    const h = new Headers({ "creem-signature": createHmac("sha256", LEGACY).update(raw).digest("hex") });
    expect(verifyCreemSignature(raw, h, LEGACY, now)).toBe(true);
    expect(verifyCreemSignature(raw + "x", h, LEGACY, now)).toBe(false);
  });

  it("서명이 없거나 비밀 값이 비었으면 거절해요", () => {
    expect(verifyCreemSignature(raw, new Headers(), SECRET, now)).toBe(false);
    expect(verifyCreemSignature(raw, std(raw, now), "", now)).toBe(false);
  });
});

describe("결제 창의 회원 표시", () => {
  it("우리가 서명한 표시만 회원 번호로 돌려줘요", () => {
    const tag = readerTag(READER, SECRET);
    expect(readerFromTag(tag, SECRET)).toBe(READER);
    expect(readerFromTag({ ...tag, readerId: "99999999-2222-3333-4444-555555555555" }, SECRET)).toBeNull();
    expect(readerFromTag({ readerId: READER }, SECRET)).toBeNull();
    expect(readerFromTag(null, SECRET)).toBeNull();
    expect(subscriptionReader({ id: "sub_1", metadata: tag }, SECRET)).toBe(READER);
  });
});

describe("구독 알림 → 패스 상태", () => {
  const now = new Date("2026-12-05T00:00:00Z");
  const base = { id: "sub_1", customer: { id: "cust_1" }, current_period_end_date: "2027-01-05T00:00:00.000Z", updated_at: "2026-12-05T00:00:05.000Z" };

  it("이용 중·체험 중·결제 재시도 중이면 이번 기간 끝까지 보고 갱신돼요", () => {
    for (const status of ["active", "trialing", "past_due"]) {
      const c = passChangeFrom({ ...base, status }, READER, now);
      expect(c).toMatchObject({ readerId: READER, externalId: "sub_1", customerId: "cust_1", status: "active", renews: true });
      expect(c?.expiresAt.toISOString()).toBe("2027-01-05T00:00:00.000Z");
      expect(c?.at.toISOString()).toBe("2026-12-05T00:00:05.000Z");
    }
  });

  it("해지 예약이면 기간 끝까지 보고 갱신은 안 돼요", () => {
    const c = passChangeFrom({ ...base, status: "scheduled_cancel" }, READER, now);
    expect(c).toMatchObject({ status: "active", renews: false });
    expect(c?.expiresAt.toISOString()).toBe("2027-01-05T00:00:00.000Z");
  });

  it("해지·만료·미납·일시정지면 바로 끝나요", () => {
    for (const status of ["canceled", "expired", "unpaid", "paused"]) {
      const c = passChangeFrom({ ...base, status, customer: "cust_1" }, READER, now);
      expect(c).toMatchObject({ status: "canceled", renews: false, customerId: "cust_1" });
      expect(c?.expiresAt).toEqual(now);
    }
  });

  it("구독 번호가 없으면 무시해요", () => {
    expect(passChangeFrom({ status: "active" }, READER, now)).toBeNull();
  });
});

describe("결제 기록", () => {
  it("달러는 센트로 적고 원화 금액은 0, 원화면 원 단위 그대로예요", () => {
    expect(paymentFrom({ id: "sub_1", last_transaction: { id: "tran_1", amount: 499, amount_paid: 499, currency: "usd" } })).toEqual({ transactionId: "tran_1", currency: "USD", amountMinor: 499, amountKrw: 0 });
    expect(paymentFrom({ id: "sub_1", last_transaction: { id: "tran_2", amount: 6900, currency: "KRW" } })).toMatchObject({ amountMinor: 6900, amountKrw: 6900 });
  });

  it("무료 체험 시작(0원)이나 거래가 없으면 적지 않아요", () => {
    expect(paymentFrom({ id: "sub_1", last_transaction: { id: "tran_0", amount: 0, currency: "USD" } })).toBeNull();
    expect(paymentFrom({ id: "sub_1" })).toBeNull();
  });
});

describe("환불 알림", () => {
  it("끝난 환불만 반영하고, 일부 환불을 구분해요", () => {
    expect(refundFrom({ status: "succeeded", refund_amount: 499, transaction: { id: "tran_1", amount_paid: 499 } })).toEqual({ transactionId: "tran_1", keys: ["tran_1"], status: "refunded" });
    expect(refundFrom({ status: "succeeded", refund_amount: 200, transaction: { id: "tran_1", amount_paid: 499 } })).toEqual({ transactionId: "tran_1", keys: ["tran_1"], status: "partial_refunded" });
    expect(refundFrom({ status: "pending", refund_amount: 499, transaction: { id: "tran_1", amount_paid: 499 } })).toBeNull();
    expect(refundFrom({ status: "succeeded", refund_amount: 499 })).toBeNull();
  });

  it("등불 결제는 주문 번호로도 찾을 수 있게 번호를 함께 넘겨요", () => {
    expect(refundFrom({ status: "succeeded", refund_amount: 399, transaction: { id: "tran_9", amount_paid: 399 }, order: { id: "ord_9" } })?.keys).toEqual(["tran_9", "ord_9"]);
    expect(refundFrom({ status: "succeeded", refund_amount: 399, transaction: { id: "tran_9", amount_paid: 399, order: "ord_8" } })?.keys).toEqual(["tran_9", "ord_8"]);
    expect(refundFrom({ status: "succeeded", refund_amount: 399, transaction: "tran_9", order: "tran_9" })?.keys).toEqual(["tran_9"]);
  });
});

describe("등불 결제 완료 알림", () => {
  const meta = readerTag(READER, SECRET);
  const order = { id: "ord_1", transaction: "tran_1", product: "prod_coins55", amount: 399, currency: "USD", status: "paid", type: "onetime" };

  it("일회성 주문이면 회원·상품·거래 번호·금액을 꺼내요", () => {
    expect(coinOrderFrom({ order, metadata: meta }, SECRET)).toEqual({ readerId: READER, creemProductId: "prod_coins55", transactionId: "tran_1", orderId: "ord_1", currency: "USD", amountMinor: 399 });
  });

  it("거래 번호가 없으면 주문 번호를, 주문에 상품이 없으면 알림의 상품을 써요", () => {
    const o = coinOrderFrom({ order: { ...order, transaction: null, product: null }, product: { id: "prod_x" }, metadata: meta }, SECRET);
    expect(o?.transactionId).toBe("ord_1");
    expect(o?.creemProductId).toBe("prod_x");
  });

  it("패스(구독), 결제 안 된 주문, 서명이 틀린 회원 표시는 넘기지 않아요", () => {
    expect(coinOrderFrom({ order, metadata: meta, subscription: { id: "sub_1" } }, SECRET)).toBeNull();
    expect(coinOrderFrom({ order: { ...order, type: "recurring" }, metadata: meta }, SECRET)).toBeNull();
    expect(coinOrderFrom({ order: { ...order, status: "pending" }, metadata: meta }, SECRET)).toBeNull();
    expect(coinOrderFrom({ order, metadata: { readerId: READER, sig: "x".repeat(32) } }, SECRET)).toBeNull();
    expect(coinOrderFrom({ order, metadata: meta }, "whsec_other")).toBeNull();
    expect(coinOrderFrom({ metadata: meta }, SECRET)).toBeNull();
  });
});

describe("설정", () => {
  it("키 세 개가 다 있어야 켜져요", () => {
    const all = { CREEM_API_KEY: "a", CREEM_PRODUCT_ID: "b", CREEM_WEBHOOK_SECRET: "c" } as unknown as NodeJS.ProcessEnv;
    expect(creemConfigured(all)).toBe(true);
    expect(creemConfigured({ ...all, CREEM_API_KEY: "" })).toBe(false);
  });

  it("CREEM_ENV=live일 때만 실제 결제 주소를 써요", () => {
    expect(creemEnv({} as unknown as NodeJS.ProcessEnv)).toBe("test");
    expect(creemApiBase({} as unknown as NodeJS.ProcessEnv)).toBe("https://test-api.creem.io");
    expect(creemApiBase({ CREEM_ENV: "live" } as unknown as NodeJS.ProcessEnv)).toBe("https://api.creem.io");
  });
});

describe("패스 가격·체험 읽기 (Creem 상품)", () => {
  it("달러 가격(센트)과 체험 일수를 읽어요", () => {
    expect(offerFromProduct({ id: "prod_1", price: 999, currency: "USD", trial_period_days: 3 })).toEqual({ usd: "9.99", trialDays: 3 });
    expect(offerFromProduct({ price: 499, currency: "usd", free_trial: { length: 1, unit: "week" } })).toEqual({ usd: "4.99", trialDays: 7 });
    expect(offerFromProduct({ price: 999, currency: "USD", trial: { interval_count: 3, interval: "days" } })).toEqual({ usd: "9.99", trialDays: 3 });
    expect(offerFromProduct({ price: 999, currency: "USD", trial_days: "0" })).toEqual({ usd: "9.99", trialDays: 0 });
  });
  it("못 읽은 값은 null (화면은 판매 관리 예비 값을 써요)", () => {
    expect(offerFromProduct({ price: 999, currency: "USD" })).toEqual({ usd: "9.99", trialDays: null });
    expect(offerFromProduct({ price: 9900, currency: "KRW", trial_period_days: 3 })).toEqual({ usd: null, trialDays: 3 });
    expect(offerFromProduct(null)).toEqual({ usd: null, trialDays: null });
    expect(offerFromProduct({ price: 999, trial_enabled: true })).toEqual({ usd: "9.99", trialDays: null });
  });
});
