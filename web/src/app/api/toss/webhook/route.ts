import { NextResponse } from "next/server";
import { tossConfigured } from "@/lib/toss";
import { reconcileWebPayment } from "@/lib/web-pay";

/**
 * 토스페이먼츠 웹훅 (개발자센터에서 '결제 상태 변경' 이벤트로 https://k-noriva.com/api/toss/webhook 등록).
 * 본문은 서명이 없어서 믿지 않고, paymentKey로 토스에 직접 다시 조회해서 처리해요.
 * 처리하다 실패하면 500을 돌려서 토스가 다시 보내게 해요.
 */
export async function POST(req: Request) {
  if (!tossConfigured()) return NextResponse.json({ ok: false }, { status: 404 });
  const body = (await req.json().catch(() => null)) as { eventType?: string; data?: { paymentKey?: string } } | null;
  const key = body?.data?.paymentKey;
  if (body?.eventType !== "PAYMENT_STATUS_CHANGED" || typeof key !== "string" || key.length > 200) return NextResponse.json({ ok: true, ignored: true });
  try {
    const result = await reconcileWebPayment(key);
    return NextResponse.json({ ok: true, result });
  } catch (e) {
    console.error("toss webhook", e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
