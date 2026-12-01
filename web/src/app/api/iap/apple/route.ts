import { NextResponse } from "next/server";
import { handleApple } from "@/lib/iap-notify";
import { parseAppleNotification } from "@/lib/iap-notify-core";
import { StoreVerifyError } from "@/lib/store-verify";

/**
 * App Store Server Notifications V2 받는 주소 (App Store Connect → 앱 정보 → App Store 서버 알림 URL).
 * 알림 내용은 믿지 않고 거래 번호로 애플 서버에 다시 물어봐요. 일시적 오류면 500을 돌려줘 애플이 다시 보내게 해요.
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { signedPayload?: unknown } | null;
  const note = parseAppleNotification(body?.signedPayload);
  if (!note) return NextResponse.json({ result: "ignored" });
  try {
    return NextResponse.json({ result: await handleApple(note) });
  } catch (e) {
    if (e instanceof StoreVerifyError) return NextResponse.json({ result: "ignored", reason: e.message });
    console.error("apple notify failed", note.type, e);
    return NextResponse.json({ error: "retry" }, { status: 500 });
  }
}
