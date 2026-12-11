import { NextResponse } from "next/server";
import { applyPassChange, creditWebCoins, markWebRefund, readerByWebSubscription, recordWebPayment } from "@/lib/commerce";
import { coinOrderFrom, passChangeFrom, paymentFrom, readerFromTag, refundFrom, subscriptionReader, verifyCreemSignature, type CreemSubscription } from "@/lib/creem";

/**
 * Creem 알림 받는 주소 (Creem → Developers → Webhooks → 이 주소).
 * 서명을 확인한 알림만 받아요. 일시적 오류면 500을 돌려줘서 Creem이 다시 보내게 해요.
 *  - checkout.completed: 패스면 결제 창의 회원 표시로 구독과 회원을 잇고, 등불 묶음(일회성)이면 등불을 넣어요
 *  - subscription.*: 패스 켜기·끄기 (회원은 구독의 회원 표시, 없으면 저장해 둔 구독 번호로 찾아요)
 *  - subscription.paid: 결제 기록도 남겨요
 *  - refund.created: 결제 기록을 환불로 (등불 결제 전액 환불이면 등불도 거둬요)
 */
export async function POST(req: Request) {
  const secret = process.env.CREEM_WEBHOOK_SECRET ?? "";
  const raw = await req.text();
  if (!verifyCreemSignature(raw, req.headers, secret)) {
    return NextResponse.json({ error: "bad signature" }, { status: 401 });
  }
  let event: { eventType?: string; type?: string; object?: Record<string, unknown>; data?: Record<string, unknown> };
  try {
    event = JSON.parse(raw);
  } catch {
    return NextResponse.json({ result: "ignored" });
  }
  const type = event.eventType ?? event.type ?? "";
  const obj = (event.object ?? event.data ?? {}) as Record<string, unknown>;
  try {
    if (type === "checkout.completed") {
      if (!obj.subscription) {
        const order = coinOrderFrom(obj, secret);
        if (!order) return NextResponse.json({ result: "ignored" });
        const r = await creditWebCoins({ ...order, raw: obj });
        // 판매 관리에 없는 Creem 상품: 돈은 받았는데 넣을 등불을 모르는 상태라 로그로 크게 남겨요 (운영자가 상품 ID를 맞추고 Creem에서 다시 보내기)
        if (r.result === "unknown_product") {
          console.error("creem coin product not mapped", order.creemProductId, order.transactionId);
          return NextResponse.json({ error: "unknown product" }, { status: 500 });
        }
        return NextResponse.json({ result: r.result });
      }
      const readerId = readerFromTag(obj.metadata, secret);
      const sub = obj.subscription;
      if (!readerId || !sub || typeof sub !== "object") return NextResponse.json({ result: "ignored" });
      const change = passChangeFrom(sub as CreemSubscription, readerId);
      if (!change) return NextResponse.json({ result: "ignored" });
      await applyPassChange(change);
      return NextResponse.json({ result: "ok" });
    }
    if (type.startsWith("subscription.")) {
      const sub = obj as CreemSubscription;
      const readerId = subscriptionReader(sub, secret) ?? (sub.id ? await readerByWebSubscription(sub.id) : null);
      if (!readerId) {
        // 결제 완료 알림보다 먼저 온 경우: 500으로 돌려보내 Creem이 조금 뒤 다시 보내게 해요
        return type === "subscription.active" || type === "subscription.trialing" || type === "subscription.paid"
          ? NextResponse.json({ error: "retry" }, { status: 500 })
          : NextResponse.json({ result: "ignored" });
      }
      const change = passChangeFrom(sub, readerId);
      if (!change) return NextResponse.json({ result: "ignored" });
      await applyPassChange(change);
      if (type === "subscription.paid") {
        const p = paymentFrom(sub);
        if (p) await recordWebPayment({ ...p, readerId, raw: obj });
      }
      return NextResponse.json({ result: "ok" });
    }
    if (type === "refund.created") {
      const r = refundFrom(obj);
      if (!r) return NextResponse.json({ result: "ignored" });
      await markWebRefund(r);
      return NextResponse.json({ result: "ok" });
    }
    return NextResponse.json({ result: "ignored" });
  } catch (e) {
    console.error("creem notify failed", type, e);
    return NextResponse.json({ error: "retry" }, { status: 500 });
  }
}
