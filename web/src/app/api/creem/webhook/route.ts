import { NextResponse } from "next/server";
import { applyPassChange, markWebRefund, readerByWebSubscription, recordWebPayment } from "@/lib/commerce";
import { passChangeFrom, paymentFrom, readerFromTag, refundFrom, subscriptionReader, verifyCreemSignature, type CreemSubscription } from "@/lib/creem";

/**
 * Creem 알림 받는 주소 (Creem → Developers → Webhooks → 이 주소).
 * 서명을 확인한 알림만 받아요. 일시적 오류면 500을 돌려줘서 Creem이 다시 보내게 해요.
 *  - checkout.completed: 결제 창의 회원 표시로 구독과 회원을 이어요
 *  - subscription.*: 패스 켜기·끄기 (회원은 구독의 회원 표시, 없으면 저장해 둔 구독 번호로 찾아요)
 *  - subscription.paid: 결제 기록도 남겨요
 *  - refund.created: 결제 기록을 환불로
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
