import { NextResponse } from "next/server";
import { applyPassChange, markPaddleRefund, recordPaddlePayment } from "@/lib/commerce";
import { passChangeFrom, paymentFrom, refundFrom, verifyPaddleSignature } from "@/lib/paddle";

/**
 * Paddle 알림 받는 주소 (Paddle → Developer tools → Notifications → 이 주소, 구독·거래·환불(adjustment) 알림 선택).
 * 서명을 확인한 알림만 받아요. 일시적 오류면 500을 돌려줘서 Paddle이 다시 보내게 해요.
 */
export async function POST(req: Request) {
  const secret = process.env.PADDLE_WEBHOOK_SECRET ?? "";
  const raw = await req.text();
  if (!verifyPaddleSignature(raw, req.headers.get("paddle-signature"), secret)) {
    return NextResponse.json({ error: "bad signature" }, { status: 401 });
  }
  let event: { event_type?: string; data?: Record<string, unknown> };
  try {
    event = JSON.parse(raw);
  } catch {
    return NextResponse.json({ result: "ignored" });
  }
  const type = event.event_type ?? "";
  const data = event.data ?? {};
  try {
    if (type.startsWith("subscription.")) {
      const change = passChangeFrom(data, secret);
      if (!change) return NextResponse.json({ result: "ignored" });
      await applyPassChange(change);
      return NextResponse.json({ result: "ok" });
    }
    if (type === "transaction.completed") {
      const p = paymentFrom(data, secret);
      if (!p) return NextResponse.json({ result: "ignored" });
      await recordPaddlePayment({ ...p, raw: data });
      return NextResponse.json({ result: "ok" });
    }
    if (type === "adjustment.created" || type === "adjustment.updated") {
      const r = refundFrom(data);
      if (!r) return NextResponse.json({ result: "ignored" });
      await markPaddleRefund(r);
      return NextResponse.json({ result: "ok" });
    }
    return NextResponse.json({ result: "ignored" });
  } catch (e) {
    console.error("paddle notify failed", type, e);
    return NextResponse.json({ error: "retry" }, { status: 500 });
  }
}
