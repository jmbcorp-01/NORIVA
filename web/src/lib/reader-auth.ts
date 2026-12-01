import "server-only";
import { cookies } from "next/headers";
import { and, eq, sql } from "drizzle-orm";
import { Apple, decodeIdToken, generateCodeVerifier, generateState, Google, Kakao, Naver, type OAuth2Tokens } from "arctic";
import { db, schema } from "@/db";
import { revokeApple } from "./apple-revoke";
import { seal, unseal } from "./secret-box";
import { PUSH_COOKIE } from "./push-policy";
import { createHandoff, isChallenge, type HandoffPayload } from "./app-login";
import { consentRows, needsConsent, TERMS_VERSION, type ConsentChoice } from "./consent";
import { PENDING_COOKIE, PENDING_MAX_AGE, READER_COOKIE, READER_MAX_AGE, signPending, signReader, verifyPending, verifyReader, type PendingSignup } from "./reader-session";

const { readers, readerIdentities, readerConsents, notificationPrefs } = schema;

export const PROVIDERS = ["kakao", "naver", "google", "apple"] as const;
export type Provider = (typeof PROVIDERS)[number] | "dev";

/** revokeToken: 탈퇴 때 연결을 끊는 토큰 (Apple만, 이미 암호화된 값) */
export type Profile = { id: string; email: string | null; name: string | null; revokeToken?: string | null };

function appUrl(): string {
  return (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
}
const redirectUri = (p: Provider) => `${appUrl()}/auth/${p}/callback`;

/** 키가 들어 있는 로그인 수단만 화면에 보여줘요. */
export function enabledProviders(): Provider[] {
  const e = process.env;
  const out: Provider[] = [];
  if (e.KAKAO_CLIENT_ID) out.push("kakao");
  if (e.NAVER_CLIENT_ID && e.NAVER_CLIENT_SECRET) out.push("naver");
  if (e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET) out.push("google");
  if (e.APPLE_CLIENT_ID && e.APPLE_TEAM_ID && e.APPLE_KEY_ID && e.APPLE_PRIVATE_KEY) out.push("apple");
  if (devLoginEnabled()) out.push("dev");
  return out;
}

/** 로컬 개발에서만: 외부 로그인 없이 시험 계정으로 들어가요 */
export function devLoginEnabled() {
  return process.env.NODE_ENV !== "production" && process.env.READER_DEV_LOGIN === "1";
}

function client(p: Exclude<Provider, "dev">) {
  const e = process.env;
  switch (p) {
    case "kakao":
      // 카카오는 client secret이 선택 사항이에요 (콘솔에서 켜면 넣어요)
      return new Kakao(e.KAKAO_CLIENT_ID!, e.KAKAO_CLIENT_SECRET ?? "", redirectUri(p));
    case "naver":
      return new Naver(e.NAVER_CLIENT_ID!, e.NAVER_CLIENT_SECRET!, redirectUri(p));
    case "google":
      return new Google(e.GOOGLE_CLIENT_ID!, e.GOOGLE_CLIENT_SECRET!, redirectUri(p));
    case "apple": {
      const pem = e.APPLE_PRIVATE_KEY!.replace(/\\n/g, "\n");
      const der = Buffer.from(pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, ""), "base64");
      return new Apple(e.APPLE_CLIENT_ID!, e.APPLE_TEAM_ID!, e.APPLE_KEY_ID!, new Uint8Array(der), redirectUri(p));
    }
  }
}

const STATE_COOKIE = "noriva_oauth";

function safeNext(next: string | null | undefined) {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/studio") ? next : "/";
}

/** 로그인 시작: 상태 값을 쿠키에 두고 제공자 로그인 화면 주소를 돌려줘요. */
/** app: 앱이 시스템 브라우저로 로그인할 때 보내는 확인값 해시. 있으면 끝난 뒤 쿠키 대신 앱으로 넘겨줘요. */
export async function beginLogin(p: Exclude<Provider, "dev">, next: string | null, app?: string | null): Promise<URL> {
  const state = generateState();
  const verifier = p === "google" ? generateCodeVerifier() : "";
  let url: URL;
  if (p === "google") url = (client(p) as Google).createAuthorizationURL(state, verifier, ["openid", "email", "profile"]);
  else if (p === "naver") {
    url = (client(p) as Naver).createAuthorizationURL();
    url.searchParams.set("state", state);
  } else if (p === "apple") {
    url = (client(p) as Apple).createAuthorizationURL(state, ["name", "email"]);
    url.searchParams.set("response_mode", "form_post"); // 이름·이메일을 받으려면 애플은 POST로 돌아와요
  } else url = (client(p) as Kakao).createAuthorizationURL(state, []); // 받을 항목은 카카오 콘솔의 동의항목 설정을 따라요

  (await cookies()).set(STATE_COOKIE, JSON.stringify({ p, state, verifier, next: safeNext(next), app: isChallenge(app) ? app : undefined }), {
    httpOnly: true,
    secure: p === "apple" || process.env.NODE_ENV === "production",
    // 애플은 다른 사이트에서 POST로 돌아오므로 SameSite=None이어야 쿠키가 따라와요
    sameSite: p === "apple" ? "none" : "lax",
    path: "/auth",
    maxAge: 600,
  });
  return url;
}

export class LoginError extends Error {}

/** 운영정책에 따라 이용이 제한된 계정 */
export class RestrictedError extends LoginError {
  constructor(public until: Date) {
    super("이용이 제한된 계정이에요");
  }
}

/** 로그인 마무리: 상태 확인 → 코드 교환 → 프로필 → 회원 연결 → 로그인 쿠키. 돌아갈 주소를 돌려줘요. */
export async function completeLogin(p: Exclude<Provider, "dev">, params: URLSearchParams): Promise<string> {
  const jar = await cookies();
  const raw = jar.get(STATE_COOKIE)?.value;
  jar.delete({ name: STATE_COOKIE, path: "/auth" });
  const saved = raw ? (JSON.parse(raw) as { p: string; state: string; verifier: string; next: string; app?: string }) : null;
  if (params.get("error")) throw new LoginError("로그인을 취소했어요");
  const code = params.get("code");
  if (!saved || saved.p !== p || !code || params.get("state") !== saved.state) throw new LoginError("로그인 요청이 만료됐어요. 다시 시도해 주세요");

  let profile: Profile;
  if (p === "google") {
    const tokens = await (client(p) as Google).validateAuthorizationCode(code, saved.verifier);
    profile = fromIdToken(tokens);
  } else if (p === "apple") {
    const tokens = await (client(p) as Apple).validateAuthorizationCode(code);
    profile = fromIdToken(tokens);
    if (tokens.hasRefreshToken()) profile.revokeToken = seal(tokens.refreshToken());
    // 애플은 첫 로그인 때만 이름을 form의 user 필드로 줘요
    const user = params.get("user");
    if (user && !profile.name) {
      try {
        const n = (JSON.parse(user) as { name?: { firstName?: string; lastName?: string } }).name;
        profile.name = [n?.firstName, n?.lastName].filter(Boolean).join(" ") || null;
      } catch {}
    }
  } else if (p === "kakao") {
    const tokens = await (client(p) as Kakao).validateAuthorizationCode(code);
    const me = await fetchJson("https://kapi.kakao.com/v2/user/me", tokens);
    const acc = (me.kakao_account ?? {}) as { email?: string; is_email_verified?: boolean; profile?: { nickname?: string } };
    profile = { id: String(me.id), email: acc.is_email_verified ? (acc.email ?? null) : null, name: acc.profile?.nickname ?? null };
  } else {
    const tokens = await (client(p) as Naver).validateAuthorizationCode(code);
    const me = await fetchJson("https://openapi.naver.com/v1/nid/me", tokens);
    const r = (me.response ?? {}) as { id?: string; email?: string; nickname?: string; name?: string };
    if (!r.id) throw new LoginError("네이버 프로필을 받지 못했어요");
    profile = { id: r.id, email: r.email ?? null, name: r.nickname ?? r.name ?? null };
  }
  if (saved.app) return appHandoff(saved.app, await resolveSignIn(p, profile), saved.next);
  return afterSignIn(await signIn(p, profile), saved.next);
}

/** 앱 로그인: 이 브라우저에는 로그인 쿠키를 두지 않고, 앱으로 넘길 한 번용 코드를 만들어 '앱으로 돌아가기' 화면으로 보내요. */
export async function appHandoff(challenge: string, r: Resolved, next: string): Promise<string> {
  const payload: HandoffPayload = r.kind === "pending" ? { pending: r.pending } : { readerId: r.readerId };
  const code = await createHandoff(challenge, payload, safeNext(next));
  return `/auth/app/return?code=${encodeURIComponent(code)}`;
}

/** 앱 화면에서 넘겨받은 로그인을 이 화면(앱)의 쿠키로 만들어요. */
export async function acceptHandoff(payload: HandoffPayload): Promise<SignInResult> {
  if ("pending" in payload) {
    await setPendingCookie(payload.pending);
    return "pending";
  }
  const [r] = await db
    .select({ termsVersion: readers.termsVersion, termsAgreedAt: readers.termsAgreedAt, restrictedUntil: readers.restrictedUntil })
    .from(readers)
    .where(eq(readers.id, payload.readerId));
  if (!r) throw new LoginError("회원을 찾지 못했어요");
  if (r.restrictedUntil && r.restrictedUntil > new Date()) throw new RestrictedError(r.restrictedUntil);
  await setReaderCookie(payload.readerId);
  return needsConsent(r) ? "needs_consent" : "signed_in";
}

/** 로그인 뒤 갈 곳: 가입 동의가 필요하면 동의 화면으로 */
export function afterSignIn(r: SignInResult, next: string): string {
  return r === "signed_in" ? next : `/signup?next=${encodeURIComponent(next)}`;
}

function fromIdToken(tokens: OAuth2Tokens): Profile {
  const c = decodeIdToken(tokens.idToken()) as { sub: string; email?: string; email_verified?: boolean | string; name?: string };
  const verified = c.email_verified === true || c.email_verified === "true";
  return { id: c.sub, email: verified ? (c.email ?? null) : null, name: c.name ?? null };
}

async function fetchJson(url: string, tokens: OAuth2Tokens): Promise<Record<string, unknown>> {
  const r = await fetch(url, { headers: { Authorization: `Bearer ${tokens.accessToken()}` } });
  if (!r.ok) throw new LoginError(`프로필을 받지 못했어요 (${r.status})`);
  return (await r.json()) as Record<string, unknown>;
}

export type SignInResult = "signed_in" | "needs_consent" | "pending";

/**
 * 같은 제공자 계정이면 같은 회원으로 로그인해요. 처음이면 회원을 바로 만들지 않고 '가입 대기'로 두었다가,
 * 동의 화면에서 필수 항목에 동의하면 그때 만들어요 (completeSignup). 이메일만으로 다른 계정을 합치지는 않아요(가로채기 방지).
 */
export async function signIn(provider: Provider, profile: Profile, locale?: string): Promise<SignInResult> {
  const r = await resolveSignIn(provider, profile, locale);
  if (r.kind === "pending") {
    await setPendingCookie(r.pending);
    return "pending";
  }
  await setReaderCookie(r.readerId);
  return r.needsConsent ? "needs_consent" : "signed_in";
}

export type Resolved = { kind: "pending"; pending: PendingSignup } | { kind: "reader"; readerId: string; needsConsent: boolean };

/** 로그인한 제공자 계정이 누구인지 정해요 (쿠키는 만들지 않아요). 제한된 계정이면 RestrictedError. */
export async function resolveSignIn(provider: Provider, profile: Profile, locale?: string): Promise<Resolved> {
  const [found] = await db
    .select({ readerId: readerIdentities.readerId, termsVersion: readers.termsVersion, termsAgreedAt: readers.termsAgreedAt, restrictedUntil: readers.restrictedUntil })
    .from(readerIdentities)
    .innerJoin(readers, eq(readers.id, readerIdentities.readerId))
    .where(and(eq(readerIdentities.provider, provider), eq(readerIdentities.providerUserId, profile.id)));
  if (found && found.restrictedUntil && found.restrictedUntil > new Date()) throw new RestrictedError(found.restrictedUntil);
  if (!found) return { kind: "pending", pending: { provider, id: profile.id, email: profile.email, name: profile.name, locale, revokeToken: profile.revokeToken ?? null } };
  await db.update(readers).set({ lastLoginAt: new Date(), updatedAt: new Date() }).where(eq(readers.id, found.readerId));
  if (profile.revokeToken)
    await db
      .update(readerIdentities)
      .set({ revokeToken: profile.revokeToken })
      .where(and(eq(readerIdentities.provider, provider), eq(readerIdentities.providerUserId, profile.id)));
  return { kind: "reader", readerId: found.readerId, needsConsent: needsConsent(found) };
}

async function setPendingCookie(p: PendingSignup) {
  (await cookies()).set(PENDING_COOKIE, await signPending(p), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: PENDING_MAX_AGE,
  });
}

async function setReaderCookie(id: string) {
  const [r] = await db.select({ v: readers.sessionVersion }).from(readers).where(eq(readers.id, id));
  (await cookies()).set(READER_COOKIE, await signReader(id, r.v), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: READER_MAX_AGE,
  });
}

/** 가입 대기 중인 사람 (동의 화면에서 이름을 보여줄 때) */
export async function pendingSignup() {
  return verifyPending((await cookies()).get(PENDING_COOKIE)?.value);
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function recordConsent(tx: Tx, readerId: string, choice: ConsentChoice, now: Date) {
  await tx
    .update(readers)
    .set({
      termsVersion: TERMS_VERSION,
      termsAgreedAt: now,
      marketingAgreedAt: choice.marketing ? now : null,
      nightPushAgreedAt: choice.nightPush ? now : null,
      updatedAt: now,
    })
    .where(eq(readers.id, readerId));
  await tx.insert(readerConsents).values(consentRows(choice).map((c) => ({ readerId, ...c, version: TERMS_VERSION, createdAt: now })));
  // 이벤트·혜택 알림은 광고성 정보 수신 동의와 같은 값이에요
  await tx
    .insert(notificationPrefs)
    .values({ readerId, events: choice.marketing })
    .onConflictDoUpdate({ target: notificationPrefs.readerId, set: { events: choice.marketing, updatedAt: now } });
}

/**
 * 동의 화면에서 '동의하고 시작하기'. 가입 대기 중이면 회원을 만들고, 이미 회원이면(약관이 바뀐 경우) 동의만 기록해요.
 * 돌려주는 값이 false면 가입 대기가 만료된 거예요.
 */
export async function completeSignup(choice: ConsentChoice): Promise<boolean> {
  const now = new Date();
  const existing = await signedInReader();
  if (existing) {
    await db.transaction((tx) => recordConsent(tx, existing.id, choice, now));
    return true;
  }
  const jar = await cookies();
  const p = await pendingSignup();
  if (!p) return false;
  const id = await db.transaction(async (tx) => {
    // 동의 화면을 두 번 눌렀거나 다른 탭에서 먼저 가입했으면 그 회원을 써요
    const [found] = await tx
      .select({ readerId: readerIdentities.readerId })
      .from(readerIdentities)
      .where(and(eq(readerIdentities.provider, p.provider), eq(readerIdentities.providerUserId, p.id)));
    if (found) return found.readerId;
    const nickname = (p.name ?? "").trim().slice(0, 20) || `독자${Math.floor(1000 + Math.random() * 9000)}`;
    const [r] = await tx.insert(readers).values({ nickname, email: p.email, locale: p.locale ?? "ko", lastLoginAt: now }).returning({ id: readers.id });
    await tx.insert(readerIdentities).values({ readerId: r.id, provider: p.provider, providerUserId: p.id, email: p.email, revokeToken: p.revokeToken ?? null });
    await recordConsent(tx, r.id, choice, now);
    return r.id;
  });
  jar.delete(PENDING_COOKIE);
  await setReaderCookie(id);
  return true;
}

/** 알림 설정에서 광고성 정보·야간 알림 동의를 바꿔요. 바뀐 항목만 기록에 남겨요. */
export async function updateMarketingConsent(readerId: string, marketing: boolean, nightPush: boolean) {
  const now = new Date();
  nightPush = marketing && nightPush;
  await db.transaction(async (tx) => {
    const [r] = await tx.select({ m: readers.marketingAgreedAt, n: readers.nightPushAgreedAt }).from(readers).where(eq(readers.id, readerId));
    if (!r) return;
    const rows: { kind: "marketing" | "night_push"; agreed: boolean }[] = [];
    if (Boolean(r.m) !== marketing) rows.push({ kind: "marketing", agreed: marketing });
    if (Boolean(r.n) !== nightPush) rows.push({ kind: "night_push", agreed: nightPush });
    if (!rows.length) return;
    await tx
      .update(readers)
      .set({ marketingAgreedAt: marketing ? (r.m ?? now) : null, nightPushAgreedAt: nightPush ? (r.n ?? now) : null, updatedAt: now })
      .where(eq(readers.id, readerId));
    await tx.insert(readerConsents).values(rows.map((x) => ({ readerId, ...x, version: TERMS_VERSION, createdAt: now })));
  });
}

export type Reader = typeof readers.$inferSelect;

/** 로그인 쿠키의 독자 (가입 동의 여부와 상관없이). 로그아웃·탈퇴로 세션 버전이 바뀌었으면 null. */
export async function signedInReader(): Promise<Reader | null> {
  const t = await verifyReader((await cookies()).get(READER_COOKIE)?.value);
  if (!t) return null;
  const [r] = await db.select().from(readers).where(eq(readers.id, t.readerId));
  if (!r || r.sessionVersion !== t.version) return null;
  if (r.restrictedUntil && r.restrictedUntil > new Date()) return null;
  return r;
}

/** 지금 로그인한 독자. 가입 동의(약관 버전)를 마치지 않았으면 로그인하지 않은 것으로 봐요. */
export async function currentReader(): Promise<Reader | null> {
  const r = await signedInReader();
  return r && !needsConsent(r) ? r : null;
}

export async function signOut(everywhere = false) {
  const jar = await cookies();
  if (everywhere) {
    const r = await signedInReader();
    if (r) await db.update(readers).set({ sessionVersion: sql`${readers.sessionVersion} + 1` }).where(eq(readers.id, r.id));
  }
  // 앱에서 로그아웃하면 이 기기로는 푸시를 보내지 않아요
  const push = jar.get(PUSH_COOKIE)?.value;
  if (push) {
    await db.delete(schema.pushDevices).where(eq(schema.pushDevices.token, push));
    jar.delete(PUSH_COOKIE);
  }
  jar.delete(READER_COOKIE);
}

export async function linkedProviders(readerId: string): Promise<string[]> {
  const rows = await db.select({ p: readerIdentities.provider }).from(readerIdentities).where(eq(readerIdentities.readerId, readerId));
  return rows.map((r) => r.p);
}

/**
 * 탈퇴: 회원과 연결 계정, 서재, 읽은 기록을 지워요 (앱스토어 계정 삭제 요건).
 * - 결제 기록은 법정 보관 기간(5년) 동안 남기고, 분쟁 때 누구 결제였는지 알 수 있게 탈퇴 시점의 회원 번호·이메일만 함께 적어 둬요
 * - Apple로 로그인한 계정은 Apple 쪽 연결도 끊어요 (실패해도 탈퇴는 진행하고 기록만 남겨요)
 */
export async function deleteReader(readerId: string) {
  const [r] = await db.select({ email: readers.email }).from(readers).where(eq(readers.id, readerId));
  const ids = await db.select({ provider: readerIdentities.provider, token: readerIdentities.revokeToken }).from(readerIdentities).where(eq(readerIdentities.readerId, readerId));
  for (const i of ids) {
    if (i.provider !== "apple" || !i.token) continue;
    const token = unseal(i.token);
    const ok = token ? await revokeApple(token).catch(() => false) : false;
    if (!ok) console.error("apple revoke failed on account deletion", readerId);
  }
  await db.transaction(async (tx) => {
    await tx
      .update(schema.payments)
      .set({ raw: sql`${schema.payments.raw} || ${JSON.stringify({ deletedMember: { readerId, email: r?.email ?? null, deletedAt: new Date().toISOString() } })}::jsonb` })
      .where(eq(schema.payments.readerId, readerId));
    await tx.delete(readers).where(eq(readers.id, readerId));
  });
  (await cookies()).delete(READER_COOKIE);
}

export { safeNext };
