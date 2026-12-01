import { createHash, timingSafeEqual } from "node:crypto";

/** 앱이 보낸 확인값의 해시: base64url(sha256(verifier)), 43자 */
export function isChallenge(v: string | null | undefined): v is string {
  return typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v);
}

/** 앱이 가진 확인값(verifier)이 로그인 시작 때 보낸 해시와 같은지 */
export function challengeOk(verifier: string, challenge: string): boolean {
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(verifier) || !isChallenge(challenge)) return false;
  const a = Buffer.from(createHash("sha256").update(verifier).digest("base64url"));
  const b = Buffer.from(challenge);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** 앱 주소 체계 (app/capacitor.config.ts의 appId). 로그인이 끝나면 이 주소로 앱을 다시 열어요. */
export const APP_SCHEME = "kr.noriva.app";
