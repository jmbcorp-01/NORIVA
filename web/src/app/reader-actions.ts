"use server";

import { redirect, RedirectType } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, isNull } from "drizzle-orm";
import { db, schema } from "@/db";
import { headers } from "next/headers";
import { parseConsent } from "@/lib/consent";
import { createReport, REPORT_KINDS } from "@/lib/notices";
import { completeSignup, currentReader, deleteReader, safeNext, signOut, updateMarketingConsent } from "@/lib/reader-auth";
import { CommerceError, unlockEpisode } from "@/lib/commerce";
import { rateLimit } from "@/lib/rate-limit";
import { buyTickets, rentEpisode } from "@/lib/rental";
import { RENTAL_SIZES } from "@/lib/rental-packs";

function backPath(v: FormDataEntryValue | null) {
  const s = String(v ?? "/");
  return s.startsWith("/") && !s.startsWith("//") ? s : "/";
}

export async function toggleBookmark(formData: FormData) {
  const back = backPath(formData.get("back"));
  const r = await currentReader();
  if (!r) redirect(`/login?next=${encodeURIComponent(back)}`);
  const seriesId = String(formData.get("seriesId"));
  const where = and(eq(schema.bookmarks.readerId, r.id), eq(schema.bookmarks.seriesId, seriesId));
  const [existing] = await db.select().from(schema.bookmarks).where(where);
  if (existing) await db.delete(schema.bookmarks).where(where);
  else await db.insert(schema.bookmarks).values({ readerId: r.id, seriesId }).onConflictDoNothing();
  revalidatePath(back);
  redirect(back, RedirectType.replace);
}

export async function logoutAction(formData: FormData) {
  await signOut(formData.get("everywhere") === "1");
  redirect("/");
}

export async function saveNickname(formData: FormData) {
  const r = await currentReader();
  if (!r) redirect("/login?next=/me/account");
  const nickname = String(formData.get("nickname") ?? "").trim().replace(/\s+/g, " ").slice(0, 20);
  if (nickname.length >= 2) await db.update(schema.readers).set({ nickname, updatedAt: new Date() }).where(eq(schema.readers.id, r.id));
  redirect("/me/account");
}

export async function deleteAccountAction(formData: FormData) {
  const r = await currentReader();
  if (!r) redirect("/login?next=/me/account");
  const typed = String(formData.get("confirm") ?? "").trim().toLowerCase();
  if (typed !== "탈퇴" && typed !== "delete") redirect("/me/account?error=confirm");
  await deleteReader(r.id);
  redirect("/");
}

function intIn(v: FormDataEntryValue | null, max = 9999) {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= max ? n : null;
}

function slugOf(v: FormDataEntryValue | null) {
  const s = String(v ?? "");
  return /^[a-z0-9-]{1,120}$/.test(s) ? s : null;
}

/** 회차 열기 (등불 또는 기다무). 성공하면 바로 뷰어로 가요. */
export async function unlockAction(formData: FormData) {
  const slug = slugOf(formData.get("slug"));
  const ep = intIn(formData.get("ep"));
  if (!slug || !ep) redirect("/");
  const back = `/series/${slug}?open=${ep}`;
  const r = await currentReader();
  if (!r) redirect(`/login?next=${encodeURIComponent(back)}`);
  if (!(await rateLimit(`unlock:${r.id}`, 30, 60))) redirect(`${back}&error=too_many`, RedirectType.replace);
  const method = formData.get("method") === "wait_free" ? "wait_free" : "coin";
  if (formData.get("auto") === "1" && !r.autoUnlock) await db.update(schema.readers).set({ autoUnlock: true }).where(eq(schema.readers.id, r.id));
  try {
    await unlockEpisode(r.id, slug, ep, method);
  } catch (e) {
    if (e instanceof CommerceError) redirect(`${back}&error=${e.code}`, RedirectType.replace);
    throw e;
  }
  revalidatePath(`/series/${slug}`);
  redirect(`/series/${slug}/${ep}`, RedirectType.replace);
}

/** 대여권 한 장으로 회차를 24시간 열어요. 성공하면 바로 뷰어로 가요. */
export async function rentAction(formData: FormData) {
  const slug = slugOf(formData.get("slug"));
  const ep = intIn(formData.get("ep"));
  if (!slug || !ep) redirect("/");
  const back = `/series/${slug}?open=${ep}`;
  const r = await currentReader();
  if (!r) redirect(`/login?next=${encodeURIComponent(back)}`);
  if (!(await rateLimit(`unlock:${r.id}`, 30, 60))) redirect(`${back}&error=too_many`, RedirectType.replace);
  try {
    await rentEpisode(r.id, slug, ep);
  } catch (e) {
    if (e instanceof CommerceError) redirect(`${back}&error=${e.code}`, RedirectType.replace);
    throw e;
  }
  revalidatePath(`/series/${slug}`);
  redirect(`/series/${slug}/${ep}`, RedirectType.replace);
}

/** 대여권 사기 (등불로). 회차 열기 시트에서 샀으면 그 시트로 돌아가요 */
export async function buyTicketsAction(formData: FormData) {
  const raw = String(formData.get("back") ?? "");
  const back = /^\/series\/[a-z0-9-]{1,120}\?open=\d{1,4}$/.test(raw) ? raw : "/coins";
  const to = (q: string) => `${back}${back.includes("?") ? "&" : "?"}${q}`;
  const r = await currentReader();
  if (!r) redirect(`/login?next=${encodeURIComponent(back)}`);
  if (!(await rateLimit(`rental:${r.id}`, 20, 60))) redirect(to("error=too_many"), RedirectType.replace);
  const size = RENTAL_SIZES.find((n) => String(n) === formData.get("size"));
  const request = String(formData.get("request") ?? "");
  if (!size || !/^[0-9a-f-]{36}$/.test(request)) redirect(back);
  let bought = 0;
  try {
    bought = (await buyTickets(r.id, size, Number(formData.get("price")), request)).bought;
  } catch (e) {
    if (e instanceof CommerceError) redirect(to(`error=${e.code}`), RedirectType.replace);
    throw e;
  }
  revalidatePath("/coins");
  redirect(bought ? to(`rented=${bought}`) : back, RedirectType.replace);
}

/** 회차 반응: 재미있어 / 아쉬워. 같은 것을 다시 누르면 취소돼요. */
export async function reactAction(formData: FormData) {
  const slug = slugOf(formData.get("slug"));
  const ep = intIn(formData.get("ep"));
  const kind = formData.get("kind") === "meh" ? "meh" : "fun";
  if (!slug || !ep) redirect("/");
  const back = `/series/${slug}/${ep}#react`;
  const r = await currentReader();
  if (!r) redirect(`/login?next=${encodeURIComponent(`/series/${slug}/${ep}`)}`);
  const [row] = await db
    .select({ id: schema.episodes.id })
    .from(schema.episodes)
    .innerJoin(schema.series, eq(schema.series.id, schema.episodes.seriesId))
    .where(and(eq(schema.series.slug, slug), eq(schema.episodes.number, ep)));
  if (!row) redirect("/");
  const where = and(eq(schema.episodeReactions.readerId, r.id), eq(schema.episodeReactions.episodeId, row.id));
  const [cur] = await db.select().from(schema.episodeReactions).where(where);
  if (cur?.kind === kind) await db.delete(schema.episodeReactions).where(where);
  else
    await db
      .insert(schema.episodeReactions)
      .values({ readerId: r.id, episodeId: row.id, kind })
      .onConflictDoUpdate({ target: [schema.episodeReactions.readerId, schema.episodeReactions.episodeId], set: { kind, createdAt: new Date() } });
  redirect(back, RedirectType.replace);
}

/** 알림 설정 저장 */
export async function saveNotifPrefs(formData: FormData) {
  const r = await currentReader();
  if (!r) redirect("/login?next=/me/notifications");
  const v = { newEpisode: formData.get("newEpisode") === "on", waitFree: formData.get("waitFree") === "on", events: formData.get("events") === "on" };
  const night = v.events && formData.get("nightPush") === "on";
  await db
    .insert(schema.notificationPrefs)
    .values({ readerId: r.id, ...v })
    .onConflictDoUpdate({ target: schema.notificationPrefs.readerId, set: { ...v, updatedAt: new Date() } });
  // 이벤트·혜택 알림 = 광고성 정보 수신 동의. 바뀌면 동의 기록을 남기고, 화면에서 날짜와 함께 알려요 (정보통신망법 제50조)
  await updateMarketingConsent(r.id, v.events, night);
  const changed = [Boolean(r.marketingAgreedAt) !== v.events ? `m${v.events ? 1 : 0}` : "", Boolean(r.nightPushAgreedAt) !== night ? `n${night ? 1 : 0}` : ""].filter(Boolean).join(",");
  redirect(`/me/notifications?saved=1${changed ? `&changed=${changed}` : ""}`);
}

/** 신고 보내기. 로그인하지 않아도 되고, 같은 곳에서 너무 자주 보내면 막아요. */
export async function reportAction(formData: FormData) {
  const r = await currentReader();
  const ip = ((await headers()).get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  const kind = String(formData.get("kind") ?? "other");
  const body = String(formData.get("body") ?? "").trim().slice(0, 2000);
  const target = String(formData.get("target") ?? "").trim().slice(0, 300);
  const contact = String(formData.get("contact") ?? "").trim().slice(0, 200);
  if (body.length < 10) redirect(`/report?error=1&kind=${encodeURIComponent(kind)}&target=${encodeURIComponent(target)}`);
  if (!(await rateLimit(`report:${r?.id ?? ip}`, 5, 600))) redirect("/report?error=1");
  await createReport({ readerId: r?.id ?? null, kind: (REPORT_KINDS as readonly string[]).includes(kind) ? kind : "other", target, body, contact: /^[^\s@]+@[^\s@]+$/.test(contact) ? contact : "" });
  redirect("/report?done=1");
}

/** 가입 동의 화면의 '동의하고 시작하기' */
export async function signupAction(formData: FormData) {
  const next = safeNext(String(formData.get("next") ?? "/"));
  const parsed = parseConsent((n) => formData.get(n));
  if (!parsed.ok) redirect(`/signup?next=${encodeURIComponent(next)}&error=required`);
  if (!(await completeSignup(parsed.choice))) redirect(`/login?error=expired&next=${encodeURIComponent(next)}`);
  revalidatePath("/", "layout");
  redirect(next);
}

/** 알림함을 열면 모두 읽음으로 */
export async function markAllRead() {
  const r = await currentReader();
  if (!r) redirect("/login?next=/notifications");
  await db
    .update(schema.notifications)
    .set({ readAt: new Date() })
    .where(and(eq(schema.notifications.readerId, r.id), isNull(schema.notifications.readAt)));
  revalidatePath("/", "layout");
  redirect("/notifications");
}
