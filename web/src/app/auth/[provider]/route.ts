import { NextResponse, type NextRequest } from "next/server";
import { afterSignIn, beginLogin, devLoginEnabled, enabledProviders, PROVIDERS, RestrictedError, safeNext, signIn } from "@/lib/reader-auth";

/** /auth/kakao?next=/library → 제공자 로그인 화면으로 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  const next = req.nextUrl.searchParams.get("next");
  if (provider === "dev" && devLoginEnabled()) {
    let r;
    try {
      r = await signIn("dev", { id: "local-dev", email: null, name: "시험 독자" });
    } catch (e) {
      if (e instanceof RestrictedError) return NextResponse.redirect(new URL("/login?error=restricted", req.url));
      throw e;
    }
    return NextResponse.redirect(new URL(afterSignIn(r, safeNext(next)), req.url));
  }
  const p = PROVIDERS.find((x) => x === provider);
  if (!p || !enabledProviders().includes(p)) return NextResponse.redirect(new URL("/login?error=unavailable", req.url));
  return NextResponse.redirect(await beginLogin(p, next));
}
