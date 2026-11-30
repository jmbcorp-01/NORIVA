import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * 작은 비밀 값(예: 탈퇴 때 Apple 로그인을 끊는 데 필요한 토큰)을 DB에 암호화해서 둬요.
 * 키는 SESSION_SECRET에서 만들어요. AES-256-GCM, 형식: v1.<iv>.<tag>.<본문> (base64url)
 */
function key(): Buffer {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("SESSION_SECRET 환경 변수가 32자 이상이어야 해요");
  return createHash("sha256").update(`noriva-box:${s}`).digest();
}

export function seal(text: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
}

export function unseal(box: string): string | null {
  const [v, iv, tag, body] = box.split(".");
  if (v !== "v1" || !iv || !tag || !body) return null;
  try {
    const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(body, "base64url")), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}
