import { redirectBase } from "@/lib/site-url";
import { NextResponse, type NextRequest } from "next/server";
import { currentReader } from "@/lib/reader-auth";
import { failWebOrder } from "@/lib/web-pay";

/** 결제창에서 취소하거나 실패하면 오는 곳: ?code&message&orderId */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const code = (q.get("code") ?? "UNKNOWN").replace(/[^A-Z0-9_]/gi, "").slice(0, 60);
  const orderId = q.get("orderId") ?? "";
  const reader = await currentReader();
  if (reader && /^[0-9a-f-]{36}$/.test(orderId)) await failWebOrder(reader.id, orderId, code);
  const err = code === "PAY_PROCESS_CANCELED" || code === "USER_CANCEL" ? "pay_canceled" : "pay_failed";
  return NextResponse.redirect(new URL(`/coins?error=${err}`, redirectBase(req.url)), 303);
}
