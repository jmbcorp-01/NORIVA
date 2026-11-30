import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { appLogins } from "@/db/schema";
import type { PendingSignup } from "./reader-session";
import { challengeOk, isChallenge } from "./app-login-core";

export { challengeOk, isChallenge };

/** 앱 로그인 넘겨주기 코드는 2분 동안 한 번만 쓸 수 있어요. */
const TTL_MS = 2 * 60 * 1000;
const hash = (code: string) => createHash("sha256").update(code).digest("base64url");

export type HandoffPayload = { readerId: string } | { pending: PendingSignup };

/** 시스템 브라우저에서 로그인이 끝났을 때: 앱에 넘길 코드를 만들어요. */
export async function createHandoff(challenge: string, payload: HandoffPayload, next: string): Promise<string> {
  const code = randomBytes(32).toString("base64url");
  await db.delete(appLogins).where(lt(appLogins.expiresAt, new Date()));
  await db.insert(appLogins).values({ codeHash: hash(code), challenge, payload, next, expiresAt: new Date(Date.now() + TTL_MS) });
  return code;
}

/** 앱 화면에서: 코드와 앱이 가진 확인값이 맞으면 한 번만 내줘요. 지우면서 읽어서 두 번 쓸 수 없어요. */
export async function consumeHandoff(code: string, verifier: string): Promise<{ payload: HandoffPayload; next: string } | null> {
  if (!code || code.length > 100 || !verifier || verifier.length > 200) return null;
  const [row] = await db
    .delete(appLogins)
    .where(and(eq(appLogins.codeHash, hash(code)), gt(appLogins.expiresAt, sql`now()`)))
    .returning();
  if (!row || !challengeOk(verifier, row.challenge)) return null;
  return { payload: row.payload as HandoffPayload, next: row.next };
}
