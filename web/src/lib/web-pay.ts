import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { CommerceError, creditPurchase } from "./commerce";
import { refundQuote, type RefundQuote } from "./refund-quote";
import { cancelPayment, confirmPayment, getPayment, slimPayment, TossError, type TossPayment } from "./toss";

const { webOrders, coinProducts, payments, coinWallets, coinTransactions } = schema;

export class PayError extends Error {
  constructor(public code: "not_found" | "amount" | "state" | "toss" | "refund", message?: string) {
    super(message ?? code);
  }
}

/** 결제창을 열기 전에 주문을 만들어요. 금액은 서버의 상품 가격으로 정해요 (브라우저가 보낸 값을 믿지 않아요). */
export async function startWebOrder(readerId: string, productId: string) {
  const [p] = await db.select().from(coinProducts).where(and(eq(coinProducts.id, productId), eq(coinProducts.active, true)));
  if (!p) throw new CommerceError("not_found");
  const orderName = `NORIVA 코인 ${p.coins}${p.bonusCoins ? ` (+보너스 ${p.bonusCoins})` : ""}`;
  const [o] = await db.insert(webOrders).values({ readerId, productId: p.id, orderName, amountKrw: p.priceKrw }).returning();
  return o;
}

export async function webOrder(readerId: string, orderId: string) {
  if (!/^[0-9a-f-]{36}$/.test(orderId)) return null;
  const [o] = await db.select().from(webOrders).where(and(eq(webOrders.id, orderId), eq(webOrders.readerId, readerId)));
  return o ?? null;
}

/** 승인된 토스 결제를 코인으로 바꾸고 주문을 끝내요. 같은 결제는 몇 번 불러도 한 번만 들어가요 (creditPurchase가 거래 번호로 막아요). */
async function settle(order: typeof webOrders.$inferSelect, pay: TossPayment) {
  if (pay.status !== "DONE" || pay.totalAmount !== order.amountKrw || pay.orderId !== order.id || !order.readerId) {
    await db.update(webOrders).set({ status: "failed", failCode: `mismatch:${pay.status}`, updatedAt: new Date() }).where(eq(webOrders.id, order.id));
    throw new PayError("amount", "결제 금액이나 상태가 주문과 달라요");
  }
  const r = await creditPurchase({ readerId: order.readerId, productId: order.productId, store: "web", storeTransactionId: pay.paymentKey, raw: slimPayment(pay) });
  const [row] = await db.select({ id: payments.id }).from(payments).where(and(eq(payments.store, "web"), eq(payments.storeTransactionId, pay.paymentKey)));
  await db.update(webOrders).set({ status: "paid", paymentKey: pay.paymentKey, paymentId: row?.id ?? null, updatedAt: new Date() }).where(eq(webOrders.id, order.id));
  return r;
}

/**
 * 결제창에서 돌아왔을 때: 내 주문인지, 금액이 맞는지 확인하고 토스에 승인을 요청해요.
 * 새로고침으로 두 번 와도 주문을 'confirming'으로 먼저 잡아서 승인은 한 번만 해요.
 */
export async function confirmWebOrder(readerId: string, orderId: string, paymentKey: string, amount: number) {
  const order = await webOrder(readerId, orderId);
  if (!order) throw new PayError("not_found");
  if (order.status === "paid") return { credited: 0, duplicate: true };
  if (order.amountKrw !== amount) {
    await db.update(webOrders).set({ status: "failed", failCode: "amount_mismatch", updatedAt: new Date() }).where(eq(webOrders.id, order.id));
    throw new PayError("amount", "결제 금액이 주문과 달라요");
  }
  const claimed = await db
    .update(webOrders)
    .set({ status: "confirming", paymentKey, updatedAt: new Date() })
    .where(and(eq(webOrders.id, order.id), eq(webOrders.status, "ready")))
    .returning();
  if (!claimed.length) {
    // 다른 요청이 승인 중이거나 끝냈어요. 토스에 직접 물어서 끝난 결제면 마무리해요.
    const pay = await getPayment(paymentKey).catch(() => null);
    if (pay?.status === "DONE" && pay.orderId === order.id) return settle(order, pay);
    throw new PayError("state", "이미 처리 중인 주문이에요");
  }
  let pay: TossPayment;
  try {
    pay = await confirmPayment(paymentKey, order.id, amount);
  } catch (e) {
    if (e instanceof TossError && e.code === "ALREADY_PROCESSED_PAYMENT") pay = await getPayment(paymentKey);
    else {
      const code = e instanceof TossError ? e.code : "network";
      // 네트워크 오류는 승인됐는지 모르니 'confirming'으로 두고 웹훅·다시 확인으로 마무리해요
      if (e instanceof TossError) await db.update(webOrders).set({ status: "failed", failCode: code, updatedAt: new Date() }).where(eq(webOrders.id, order.id));
      throw new PayError("toss", e instanceof Error ? e.message : String(e));
    }
  }
  return settle(order, pay);
}

/** 결제창에서 취소·실패로 돌아왔을 때 */
export async function failWebOrder(readerId: string, orderId: string, code: string) {
  await db
    .update(webOrders)
    .set({ status: "failed", failCode: code.slice(0, 60), updatedAt: new Date() })
    .where(and(eq(webOrders.id, orderId), eq(webOrders.readerId, readerId), eq(webOrders.status, "ready")));
}

/**
 * 토스 웹훅(결제 상태 변경)이나 관리자 '다시 확인'에서 불러요. 웹훅 본문은 믿지 않고 토스에 직접 조회해요.
 * - 승인됐는데 코인이 안 들어간 주문(서버가 중간에 꺼진 경우)은 코인을 넣어요
 * - 토스 화면에서 전액 취소된 결제는 코인을 회수해요
 */
export async function reconcileWebPayment(paymentKey: string): Promise<string> {
  const pay = await getPayment(paymentKey);
  if (!/^[0-9a-f-]{36}$/.test(pay.orderId)) return "unknown_order";
  const [order] = await db.select().from(webOrders).where(eq(webOrders.id, pay.orderId));
  if (!order) return "unknown_order";
  if (pay.status === "DONE" && order.status !== "paid") {
    await settle(order, pay);
    return "credited";
  }
  if (pay.status === "CANCELED") {
    const [p] = await db.select().from(payments).where(and(eq(payments.store, "web"), eq(payments.storeTransactionId, paymentKey)));
    if (p && p.status === "paid") {
      await takeBackCoins(p.id, null, slimPayment(pay));
      return "refunded";
    }
  }
  return "nothing";
}

/** 결제로 넣은 코인을 회수하고 결제를 환불됨으로 바꿔요. quote가 없으면 그 결제 묶음만큼(남은 만큼) 회수해요. */
async function takeBackCoins(paymentId: string, quote: Extract<RefundQuote, { ok: true }> | null, raw: Record<string, unknown>) {
  await db.transaction(async (tx) => {
    const [pay] = await tx.select().from(payments).where(eq(payments.id, paymentId));
    if (!pay?.readerId || pay.status === "refunded") return;
    const [prod] = await tx.select().from(coinProducts).where(eq(coinProducts.id, pay.productId));
    const [w] = await tx.execute<{ paid: number; free: number }>(sql`select paid, free from ${coinWallets} where reader_id = ${pay.readerId} for update`).then((r) => r.rows);
    const takePaid = Math.min(w?.paid ?? 0, quote?.takePaid ?? prod?.coins ?? 0);
    const takeFree = Math.min(w?.free ?? 0, quote?.takeFree ?? prod?.bonusCoins ?? 0);
    const status = !quote || quote.full ? "refunded" : "partial_refunded";
    await tx
      .update(payments)
      .set({ status, raw: { ...(pay.raw ?? {}), refund: { ...raw, amountKrw: quote?.amountKrw ?? pay.amountKrw, feeKrw: quote?.feeKrw ?? 0 } }, updatedAt: new Date() })
      .where(eq(payments.id, pay.id));
    if (!w) return;
    await tx.update(coinWallets).set({ paid: w.paid - takePaid, free: w.free - takeFree, updatedAt: new Date() }).where(eq(coinWallets.readerId, pay.readerId));
    await tx
      .insert(coinTransactions)
      .values({ readerId: pay.readerId, deltaPaid: -takePaid, deltaFree: -takeFree, reason: "refund", refId: pay.id, balanceAfter: w.paid - takePaid + w.free - takeFree, idempotencyKey: `refund:${pay.id}` })
      .onConflictDoNothing();
  });
}

/** 환불 미리 보기 (관리자 화면에서 금액을 확인하고 누르게) */
export async function quoteWebRefund(paymentId: string, ourFault = false): Promise<RefundQuote & { payment?: typeof payments.$inferSelect }> {
  const [pay] = await db.select().from(payments).where(eq(payments.id, paymentId));
  if (!pay || pay.status !== "paid" || !pay.readerId) return { ok: false, reason: "nothing_left" };
  const [prod] = await db.select().from(coinProducts).where(eq(coinProducts.id, pay.productId));
  const [w] = await db.select().from(coinWallets).where(eq(coinWallets.readerId, pay.readerId));
  const q = refundQuote({ priceKrw: pay.amountKrw, coins: prod?.coins ?? 0, bonusCoins: prod?.bonusCoins ?? 0, paidAt: pay.createdAt, now: new Date(), walletPaid: w?.paid ?? 0, walletFree: w?.free ?? 0, ourFault });
  return { ...q, payment: pay };
}

/**
 * 웹 결제 환불 (관리자). 환불 규정대로 금액을 계산해서 토스에 취소를 요청하고, 성공하면 코인을 회수해요.
 * 같은 결제에 같은 키로 요청해서, 두 번 눌러도 토스에서 한 번만 취소돼요.
 */
export async function refundWebPayment(paymentId: string, opts: { ourFault?: boolean; reason: string }) {
  const q = await quoteWebRefund(paymentId, opts.ourFault);
  if (!q.ok || !q.payment) throw new PayError("refund", q.ok ? "결제를 찾을 수 없어요" : q.reason === "below_fee" ? "남은 금액이 수수료보다 적어서 환불할 수 없어요" : "환불할 코인이 남아 있지 않아요");
  const pay = q.payment;
  if (pay.store === "test") {
    // 시험 결제는 돈이 오가지 않아서 코인만 회수해요
    await takeBackCoins(pay.id, q, { test: true, reason: opts.reason });
    return q;
  }
  if (pay.store !== "web") throw new PayError("refund", "앱스토어 결제는 각 스토어에서 환불해요");
  const res = await cancelPayment(pay.storeTransactionId, opts.reason, `refund:${pay.id}`, q.full ? undefined : q.amountKrw);
  await takeBackCoins(pay.id, q, { ...slimPayment(res), reason: opts.reason });
  return q;
}

/** 승인 중에 멈춘 웹 주문 (서버가 꺼졌거나 토스 응답이 끊긴 경우). 관리자 화면에서 '다시 확인'으로 정리해요. */
export async function stuckWebOrders() {
  return db
    .select()
    .from(webOrders)
    .where(and(eq(webOrders.status, "confirming"), sql`${webOrders.updatedAt} < now() - interval '5 minutes'`))
    .orderBy(desc(webOrders.updatedAt))
    .limit(50);
}

/** 내 결제 내역 (충전) */
export async function paymentHistory(readerId: string, limit = 100) {
  return db.select().from(payments).where(eq(payments.readerId, readerId)).orderBy(desc(payments.createdAt)).limit(limit);
}
