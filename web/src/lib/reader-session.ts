// 독자 로그인 토큰. 스튜디오 쿠키와 이름·대상(audience)이 달라서 서로 섞이지 않아요.
import { SignJWT, jwtVerify } from "jose";

export const READER_COOKIE = "noriva_reader";
export const READER_MAX_AGE = 60 * 60 * 24 * 60; // 60일

function key(): Uint8Array {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error("SESSION_SECRET 환경 변수가 32자 이상이어야 해요");
  return new TextEncoder().encode(secret);
}

export async function signReader(readerId: string, version: number): Promise<string> {
  return new SignJWT({ ver: version })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(readerId)
    .setAudience("reader")
    .setIssuedAt()
    .setExpirationTime(`${READER_MAX_AGE}s`)
    .sign(key());
}

export async function verifyReader(token: string | undefined): Promise<{ readerId: string; version: number } | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"], audience: "reader" });
    if (typeof payload.sub !== "string" || typeof payload.ver !== "number") return null;
    return { readerId: payload.sub, version: payload.ver };
  } catch {
    return null;
  }
}

/** 가입 대기: 소셜 로그인은 끝났지만 아직 동의하지 않은 사람. 동의하기 전에는 회원을 만들지 않아요. */
export const PENDING_COOKIE = "noriva_signup";
export const PENDING_MAX_AGE = 60 * 30; // 30분

export type PendingSignup = { provider: string; id: string; email: string | null; name: string | null; locale?: string; revokeToken?: string | null };

export async function signPending(p: PendingSignup): Promise<string> {
  return new SignJWT({ p })
    .setProtectedHeader({ alg: "HS256" })
    .setAudience("signup")
    .setIssuedAt()
    .setExpirationTime(`${PENDING_MAX_AGE}s`)
    .sign(key());
}

export async function verifyPending(token: string | undefined): Promise<PendingSignup | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"], audience: "signup" });
    const p = payload.p as PendingSignup | undefined;
    return p && typeof p.provider === "string" && typeof p.id === "string" ? p : null;
  } catch {
    return null;
  }
}
