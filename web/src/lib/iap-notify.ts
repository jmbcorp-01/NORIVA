import "server-only";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { creditPurchase, refundPayment } from "./commerce";
import { appleTransaction, consumeGoogle, googleVoidedOrder, purchaseOwner, StoreVerifyError, verifyGoogle, type VerifiedPurchase } from "./store-verify";
import { googleRefundKeys, type AppleNote, type GoogleNote } from "./iap-notify-core";

type Store = "app_store" | "play";

/** 스토어에서 확인된 구매를 등불로. 결제할 때 넣은 회원 표시가 있으면 그 회원과 같아야 해요. 같은 거래는 한 번만 들어가요. */
export async function creditStorePurchase(readerId: string, store: Store, v: VerifiedPurchase) {
  const owner = purchaseOwner(v.raw);
  if (owner && owner !== readerId.toLowerCase()) throw new StoreVerifyError("다른 계정의 구매예요");
  const col = store === "app_store" ? schema.coinProducts.appleProductId : schema.coinProducts.googleProductId;
  const [product] = await db.select({ id: schema.coinProducts.id }).from(schema.coinProducts).where(eq(col, v.productId));
  if (!product) throw new StoreVerifyError("unknown_product");
  return creditPurchase({ readerId, productId: product.id, store, storeTransactionId: v.transactionId, raw: v.raw });
}

async function readerExists(id: string | null): Promise<string | null> {
  if (!id || !/^[0-9a-f-]{36}$/.test(id)) return null;
  const [r] = await db.select({ id: schema.readers.id }).from(schema.readers).where(eq(schema.readers.id, id));
  return r?.id ?? null;
}

export type NotifyResult = "refunded" | "credited" | "nothing";

/**
 * 애플 서버 알림: 거래를 애플에 다시 물어봐요.
 * 환불됐으면 등불을 거두고, 앱이 결제 확인 전에 꺼져 등불이 안 들어간 결제면(회원 표시가 있을 때) 등불을 넣어요.
 */
export async function handleApple(note: AppleNote): Promise<NotifyResult> {
  const info = await appleTransaction(note.transactionId);
  const transactionId = String(info.transactionId);
  if (info.revocationDate) return (await refundPayment("app_store", transactionId)) ? "refunded" : "nothing";
  if (note.type !== "ONE_TIME_CHARGE") return "nothing";
  const readerId = await readerExists(purchaseOwner(info));
  if (!readerId) return "nothing";
  const r = await creditStorePurchase(readerId, "app_store", { productId: String(info.productId), transactionId, raw: info });
  return r.duplicate ? "nothing" : "credited";
}

/** 구글 실시간 알림: 마찬가지로 구글에 다시 물어봐요. */
export async function handleGoogle(note: GoogleNote): Promise<NotifyResult> {
  if (note.kind === "voided") {
    const orderId = await googleVoidedOrder(note.purchaseToken);
    if (orderId === null) return "nothing"; // 구글 목록에 없는 취소: 믿지 않아요
    // 결제 기록은 주문 번호로 적지만, 주문 번호가 없던 구매(일부 테스트 결제)는 구매 토큰으로 적혀 있어요
    for (const id of googleRefundKeys(orderId, note.purchaseToken)) if (await refundPayment("play", id)) return "refunded";
    return "nothing";
  }
  if (note.kind !== "purchased") return "nothing";
  let v: VerifiedPurchase;
  try {
    v = await verifyGoogle(note.productId, note.purchaseToken);
  } catch (e) {
    if (e instanceof StoreVerifyError) return "nothing"; // 결제 대기·취소된 구매
    throw e;
  }
  const readerId = await readerExists(purchaseOwner(v.raw));
  if (!readerId) return "nothing";
  const r = await creditStorePurchase(readerId, "play", v);
  await consumeGoogle(note.productId, note.purchaseToken).catch(() => {});
  return r.duplicate ? "nothing" : "credited";
}
