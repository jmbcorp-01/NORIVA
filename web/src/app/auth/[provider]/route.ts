import { redirectBase } from "@/lib/site-url";
import { NextResponse, type NextRequest } from "next/server";
import { isChallenge } from "@/lib/app-login-core";
import { afterSignIn, appHandoff, beginLogin, devLoginEnabled, enabledProviders, PROVIDERS, resolveSignIn, RestrictedError, safeNext, signIn } from "@/lib/reader-auth";

/**
 * /auth/kakao?next=/library → 제공자 로그인 화면으로
 * 앱은 시스템 브라우저에서 /auth/google?app=<확인값 해시>&next=... 로 열어요 (끝나면 앱으로 넘겨줘요).
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  const next = req.nextUrl.searchParams.get("next");
  const app = req.nextUrl.searchParams.get("app");
  if (provider === "dev" && devLoginEnabled()) {
    let r;
    try {
      const profile = { id: "local-dev", email: null, name: "시험 독자" };
      if (isChallenge(app)) return NextResponse.redirect(new URL(await appHandoff(app, await resolveSignIn("dev", profile), safeNext(next)), redirectBase(req.url)));
      r = await signIn("dev", profile);
    } catch (e) {
      if (e instanceof RestrictedError) return NextResponse.redirect(new URL("/login?error=restricted", redirectBase(req.url)));
      throw e;
    }
    return NextResponse.redirect(new URL(afterSignIn(r, safeNext(next)), redirectBase(req.url)));
  }
  const p = PROVIDERS.find((x) => x === provider);
  if (!p || !enabledProviders().includes(p)) return NextResponse.redirect(new URL("/login?error=unavailable", redirectBase(req.url)));
  return NextResponse.redirect(await beginLogin(p, next, app));
}
