import { redirectBase } from "@/lib/site-url";
import { NextResponse, type NextRequest } from "next/server";
import { consumeHandoff } from "@/lib/app-login";
import { acceptHandoff, afterSignIn, LoginError, RestrictedError } from "@/lib/reader-auth";

/** 앱 화면이 부르는 주소: /auth/app?code=...&verifier=... → 로그인 쿠키를 만들고 원래 가려던 곳으로 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const go = (path: string) => NextResponse.redirect(new URL(path, redirectBase(req.url)), 303);
  const h = await consumeHandoff(sp.get("code") ?? "", sp.get("verifier") ?? "");
  if (!h) return go("/login?error=expired");
  try {
    return go(afterSignIn(await acceptHandoff(h.payload), h.next));
  } catch (e) {
    if (!(e instanceof LoginError)) console.error("reader login failed", "app", e);
    return go(`/login?error=${e instanceof RestrictedError ? "restricted" : "expired"}`);
  }
}
