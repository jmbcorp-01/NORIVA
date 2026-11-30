import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { handleGoogle } from "@/lib/iap-notify";
import { parseGoogleRtdn } from "@/lib/iap-notify-core";
import { StoreVerifyError } from "@/lib/store-verify";

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * Google Play 실시간 개발자 알림 (Pub/Sub 푸시 구독의 주소: /api/iap/google?token=GOOGLE_RTDN_TOKEN).
 * 주소의 token으로 우리 구독인지 확인하고, 내용은 구글 서버에 다시 물어봐요.
 */
export async function POST(req: NextRequest) {
  const secret = process.env.GOOGLE_RTDN_TOKEN ?? "";
  const pkg = process.env.GOOGLE_PLAY_PACKAGE ?? "";
  if (!secret || !pkg || !same(req.nextUrl.searchParams.get("token") ?? "", secret)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const note = parseGoogleRtdn(await req.json().catch(() => null), pkg);
  if (!note) return NextResponse.json({ result: "ignored" });
  try {
    return NextResponse.json({ result: await handleGoogle(note) });
  } catch (e) {
    if (e instanceof StoreVerifyError) return NextResponse.json({ result: "ignored", reason: e.message });
    console.error("google notify failed", note.kind, e);
    return NextResponse.json({ error: "retry" }, { status: 500 });
  }
}
