import { describe, expect, it } from "vitest";
import { refundQuote } from "./refund-quote";

const day = 24 * 3600 * 1000;
const paidAt = new Date("2026-12-01T00:00:00Z");
const base = { priceKrw: 10000, coins: 100, bonusCoins: 15, paidAt };

describe("코인 환불 금액", () => {
  it("7일 안에 그대로 남아 있으면 전액, 보너스도 회수", () => {
    expect(refundQuote({ ...base, now: new Date(paidAt.getTime() + 6 * day), walletPaid: 120, walletFree: 15 })).toEqual({ ok: true, amountKrw: 10000, feeKrw: 0, takePaid: 100, takeFree: 15, full: true });
  });
  it("7일이 지나면 10% 수수료", () => {
    expect(refundQuote({ ...base, now: new Date(paidAt.getTime() + 8 * day), walletPaid: 100, walletFree: 0 })).toEqual({ ok: true, amountKrw: 9000, feeKrw: 1000, takePaid: 100, takeFree: 0, full: false });
  });
  it("일부 쓰면 남은 만큼에서 수수료 (최소 1,000원)", () => {
    expect(refundQuote({ ...base, now: paidAt, walletPaid: 40, walletFree: 3 })).toEqual({ ok: true, amountKrw: 3000, feeKrw: 1000, takePaid: 40, takeFree: 3, full: false });
  });
  it("남은 금액이 수수료 이하면 환불할 수 없어요", () => {
    expect(refundQuote({ ...base, now: paidAt, walletPaid: 10, walletFree: 0 })).toEqual({ ok: false, reason: "below_fee" });
    expect(refundQuote({ ...base, now: paidAt, walletPaid: 0, walletFree: 9 })).toEqual({ ok: false, reason: "nothing_left" });
  });
  it("회사 잘못이면 수수료 없이", () => {
    expect(refundQuote({ ...base, now: new Date(paidAt.getTime() + 30 * day), walletPaid: 100, walletFree: 0, ourFault: true })).toMatchObject({ ok: true, amountKrw: 10000, feeKrw: 0 });
    expect(refundQuote({ ...base, now: paidAt, walletPaid: 10, walletFree: 0, ourFault: true })).toMatchObject({ ok: true, amountKrw: 1000, feeKrw: 0 });
  });
});
