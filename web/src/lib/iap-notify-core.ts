import { decodeJwt } from "jose";

/**
 * 스토어 알림 읽기. 알림 내용은 그대로 믿지 않고 거래 번호·구매 토큰만 꺼내요.
 * 실제 상태(환불됐는지, 누가 샀는지)는 우리 인증으로 스토어 서버에 다시 물어서 정해요 (lib/iap-notify.ts).
 */
export type AppleNote = { type: string; transactionId: string };

/**
 * 애플 거래를 물어볼 서버 순서. 애플 안내대로 실제 서버에 먼저 묻고, 없는 거래(404)면 테스트(샌드박스) 서버에 다시 물어요.
 * 심사관은 출시용 앱으로 테스트 결제를 하고, TestFlight도 테스트 결제라서 한 서버만 보면 둘 중 하나가 실패해요.
 * APPLE_IAP_SANDBOX=1이면 테스트 서버를 먼저 물어요 (출시 전에는 거의 테스트 결제뿐이라 한 번 덜 물어요).
 */
export const APPLE_PROD_HOST = "api.storekit.itunes.apple.com";
export const APPLE_SANDBOX_HOST = "api.storekit-sandbox.itunes.apple.com";
export function appleHostOrder(sandboxFirst: string | undefined): string[] {
  return sandboxFirst === "1" ? [APPLE_SANDBOX_HOST, APPLE_PROD_HOST] : [APPLE_PROD_HOST, APPLE_SANDBOX_HOST];
}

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

/** 구글 환불 때 결제 기록을 찾을 열쇠: 주문 번호, 없으면 구매 토큰 (verifyGoogle이 주문 번호 없을 때 토큰으로 적어요) */
export function googleRefundKeys(orderId: string, purchaseToken: string): string[] {
  return [...new Set([orderId, purchaseToken].filter(Boolean))];
}
