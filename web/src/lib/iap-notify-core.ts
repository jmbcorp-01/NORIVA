import { decodeJwt } from "jose";

/**
 * 스토어 알림 읽기. 알림 내용은 그대로 믿지 않고 거래 번호·구매 토큰만 꺼내요.
 * 실제 상태(환불됐는지, 누가 샀는지)는 우리 인증으로 스토어 서버에 다시 물어서 정해요 (lib/iap-notify.ts).
 */
export type AppleNote = { type: string; transactionId: string };

export function parseAppleNotification(signedPayload: unknown): AppleNote | null {
  if (typeof signedPayload !== "string" || signedPayload.length > 100_000) return null;
  try {
    const p = decodeJwt(signedPayload) as { notificationType?: string; data?: { signedTransactionInfo?: string } };
    if (!p.notificationType || !p.data?.signedTransactionInfo) return null;
    const t = decodeJwt(p.data.signedTransactionInfo) as { transactionId?: string | number };
    const id = t.transactionId == null ? "" : String(t.transactionId);
    return /^\d{1,30}$/.test(id) ? { type: p.notificationType, transactionId: id } : null;
  } catch {
    return null;
  }
}

export type GoogleNote =
  | { kind: "purchased"; productId: string; purchaseToken: string }
  | { kind: "voided"; purchaseToken: string }
  | { kind: "other" };

/** 구글 실시간 개발자 알림(Pub/Sub 푸시) 본문 */
export function parseGoogleRtdn(body: unknown, packageName: string): GoogleNote | null {
  const data = (body as { message?: { data?: unknown } } | null)?.message?.data;
  if (typeof data !== "string") return null;
  let n: {
    packageName?: string;
    oneTimeProductNotification?: { notificationType?: number; purchaseToken?: string; sku?: string };
    voidedPurchaseNotification?: { purchaseToken?: string; productType?: number };
  };
  try {
    n = JSON.parse(Buffer.from(data, "base64").toString("utf8"));
  } catch {
    return null;
  }
  if (!n || n.packageName !== packageName) return null;
  const one = n.oneTimeProductNotification;
  // 1 = ONE_TIME_PRODUCT_PURCHASED
  if (one?.notificationType === 1 && one.purchaseToken && one.sku) return { kind: "purchased", productId: one.sku, purchaseToken: one.purchaseToken };
  // productType 2 = 일회성 상품 (1은 구독)
  const v = n.voidedPurchaseNotification;
  if (v?.purchaseToken && v.productType !== 1) return { kind: "voided", purchaseToken: v.purchaseToken };
  return { kind: "other" };
}
