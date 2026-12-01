import "server-only";
import { importPKCS8, SignJWT } from "jose";

/**
 * Apple 로그인 연결 끊기 (탈퇴 때). App Store 심사 지침 5.1.1(v): Apple로 가입한 계정을 지우면 토큰을 철회해야 해요.
 * https://developer.apple.com/documentation/sign_in_with_apple/revoke_tokens
 */
export async function revokeApple(refreshToken: string): Promise<boolean> {
  const e = process.env;
  if (!e.APPLE_CLIENT_ID || !e.APPLE_TEAM_ID || !e.APPLE_KEY_ID || !e.APPLE_PRIVATE_KEY) return false;
  const key = await importPKCS8(e.APPLE_PRIVATE_KEY.replace(/\\n/g, "\n"), "ES256");
  const clientSecret = await new SignJWT({})
    .setProtectedHeader({ alg: "ES256", kid: e.APPLE_KEY_ID })
    .setIssuer(e.APPLE_TEAM_ID)
    .setSubject(e.APPLE_CLIENT_ID)
    .setAudience("https://appleid.apple.com")
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(key);
  const res = await fetch("https://appleid.apple.com/auth/revoke", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: e.APPLE_CLIENT_ID, client_secret: clientSecret, token: refreshToken, token_type_hint: "refresh_token" }),
    signal: AbortSignal.timeout(15_000),
  });
  return res.ok;
}
