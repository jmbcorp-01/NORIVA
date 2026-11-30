import { describe, expect, it } from "vitest";
import { parseAppleNotification, parseGoogleRtdn } from "./iap-notify-core";

// 서명 검사는 하지 않으므로 (스토어에 다시 물어봐요) 아무 서명이나 붙인 JWS 모양이면 돼요
const jws = (o: object) => `${Buffer.from('{"alg":"ES256"}').toString("base64url")}.${Buffer.from(JSON.stringify(o)).toString("base64url")}.sig`;
const rtdn = (o: object) => ({ message: { data: Buffer.from(JSON.stringify(o)).toString("base64") } });

describe("애플 서버 알림 읽기", () => {
  it("환불 알림에서 거래 번호를 꺼냄", () => {
    const body = jws({ notificationType: "REFUND", data: { signedTransactionInfo: jws({ transactionId: "2000000123456789" }) } });
    expect(parseAppleNotification(body)).toEqual({ type: "REFUND", transactionId: "2000000123456789" });
  });
  it("거래 정보가 없거나 형식이 다르면 무시", () => {
    expect(parseAppleNotification(jws({ notificationType: "TEST", data: {} }))).toBeNull();
    expect(parseAppleNotification(jws({ notificationType: "REFUND", data: { signedTransactionInfo: jws({ transactionId: "../x" }) } }))).toBeNull();
    expect(parseAppleNotification("not a jwt")).toBeNull();
    expect(parseAppleNotification(42)).toBeNull();
  });
});

describe("구글 실시간 알림 읽기", () => {
  const pkg = "kr.noriva.app";
  it("결제 알림", () => {
    expect(parseGoogleRtdn(rtdn({ packageName: pkg, oneTimeProductNotification: { notificationType: 1, purchaseToken: "tok", sku: "coins_10" } }), pkg)).toEqual({ kind: "purchased", productId: "coins_10", purchaseToken: "tok" });
  });
  it("환불(취소) 알림", () => {
    expect(parseGoogleRtdn(rtdn({ packageName: pkg, voidedPurchaseNotification: { purchaseToken: "tok", productType: 2 } }), pkg)).toEqual({ kind: "voided", purchaseToken: "tok" });
  });
  it("다른 앱 알림이나 깨진 본문은 무시, 시험 알림은 other", () => {
    expect(parseGoogleRtdn(rtdn({ packageName: "other.app", voidedPurchaseNotification: { purchaseToken: "tok" } }), pkg)).toBeNull();
    expect(parseGoogleRtdn({ message: { data: "%%%" } }, pkg)).toBeNull();
    expect(parseGoogleRtdn(rtdn({ packageName: pkg, testNotification: { version: "1.0" } }), pkg)).toEqual({ kind: "other" });
  });
});
