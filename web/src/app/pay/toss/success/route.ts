import { redirectBase } from "@/lib/site-url";
import { NextResponse, type NextRequest } from "next/server";
import { currentReader, safeNext } from "@/lib/reader-auth";
import { PayError, confirmWebOrder } from "@/lib/web-pay";

/** 토스 결제창이 성공하면 오는 곳: ?paymentKey&orderId&amount. 서버가 금액을 확인하고 승인해요. */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const next = safeNext(q.get("next"));
  const go = (path: string) => NextResponse.redirect(new URL(path, redirectBase(req.url)), 303);
  const reader = await currentReader();
  if (!reader) return go("/login?next=/me/payments");
  const paymentKey = q.get("paymentKey") ?? "";
  const orderId = q.get("orderId") ?? "";
  const amount = Number(q.get("amount"));
  if (!paymentKey || paymentKey.length > 200 || !orderId || !Number.isInteger(amount)) return go("/coins?error=pay_failed");
  try {
    const r = await confirmWebOrder(reader.id, orderId, paymentKey, amount);
    if (next !== "/" && next !== "/coins") return go(next);
    return go(`/coins?charged=${r.credited}`);
  } catch (e) {
    if (e instanceof PayError) {
      console.error("toss confirm", e.code, e.message);
      return go(`/coins?error=${e.code === "amount" ? "pay_amount" : e.code === "state" ? "pay_check" : "pay_failed"}`);
    }
    console.error("toss confirm crashed", e);
    return go("/coins?error=pay_check");
  }
}
