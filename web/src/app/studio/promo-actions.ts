"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { PromoState } from "@/db/schema";
import { requireOwner } from "@/lib/auth";
import { StudioError } from "@/lib/studio";
import { enqueueJob } from "@/lib/queue";
import { PROMO_BUDGET_USD, PROMO_LANGS, PROMO_VOICES, moodOf, estimateRender, isMood, pickedShots } from "@/lib/promo";
import { activePromoJob, latestPromo } from "@/lib/promo-store";

const pathOf = (seriesId: string) => `/studio/series/${seriesId}/promo`;

function back(path: string, error?: unknown): never {
  if (error) {
    const msg = error instanceof StudioError ? error.message : "처리하지 못했어요";
    if (!(error instanceof StudioError)) console.error(error);
    redirect(`${path}?error=${encodeURIComponent(msg)}`);
  }
  redirect(path);
}

/** 작업기가 상태를 통째로 저장하므로, 작업이 도는 동안에는 화면에서 고치지 않아요 */
async function editable(seriesId: string, promoId: string) {
  const p = await latestPromo(seriesId);
  if (!p || p.id !== promoId) throw new StudioError("최신 홍보 영상에서만 고칠 수 있어요. 새로고침해 주세요");
  if (await activePromoJob(seriesId)) throw new StudioError("작업기가 이 영상을 만드는 중이에요. 끝난 뒤에 고쳐 주세요");
  return p;
}

/** 홍보 영상 시작 또는 콘티부터 새로: 콘티 → (웹소설) 인물 카드 → 컷 정지 그림. 컷 그리기는 약 $1~1.3 */
export async function startPromo(formData: FormData) {
  await requireOwner();
  const seriesId = String(formData.get("seriesId"));
  const path = pathOf(seriesId);
  try {
    const [s] = await db.select({ coverUrl: schema.series.coverUrl }).from(schema.series).where(eq(schema.series.id, seriesId));
    if (!s) throw new StudioError("작품을 찾을 수 없어요");
    if (!s.coverUrl) throw new StudioError("표지를 먼저 정해 주세요. 홍보 영상은 표지 그림에서 출발해요");
    if (await activePromoJob(seriesId)) throw new StudioError("이미 만드는 중이에요");
    const direction = String(formData.get("direction") ?? "").trim().slice(0, 500);
    let p = await latestPromo(seriesId);
    const replan = !!p;
    if (!p) {
      [p] = await db.insert(schema.promoVideos).values({ seriesId, coverKey: s.coverUrl, status: "drafting" }).returning();
    } else {
      // 콘티부터 새로 만들 때는 지금 표지로 바꿔요. 지금까지 쓴 돈(spent)과 승인본(published)은 그대로 둬요
      await db
        .update(schema.promoVideos)
        .set({ coverKey: s.coverUrl, status: "drafting", error: null, updatedAt: new Date() })
        .where(eq(schema.promoVideos.id, p.id));
    }
    await enqueueJob({ type: "promo_shots", seriesId, payload: { promoId: p.id, direction, replan } });
  } catch (e) {
    back(path, e);
  }
  revalidatePath(path);
  redirect(`${path}?started=1`);
}

/** 고른 컷이나 인물 카드만 다시 그려요 (한 장에 약 $0.15). 다시 그린 컷의 예전 영상은 버려요 */
export async function redoPromoShots(formData: FormData) {
  await requireOwner();
  const seriesId = String(formData.get("seriesId"));
  const promoId = String(formData.get("promoId"));
  const path = pathOf(seriesId);
  try {
    const p = await editable(seriesId, promoId);
    const ids = new Set((p.state.shots ?? []).map((s) => s.id));
    const names = new Set((p.state.cast ?? []).map((c) => c.name));
    const redoShots = formData.getAll("redoShot").map(String).filter((x) => ids.has(x));
    const redoCast = formData.getAll("redoCast").map(String).filter((x) => names.has(x));
    if (!redoShots.length && !redoCast.length) throw new StudioError("다시 그릴 컷이나 인물을 골라 주세요");
    await db.update(schema.promoVideos).set({ status: "drafting", error: null, updatedAt: new Date() }).where(eq(schema.promoVideos.id, promoId));
    await enqueueJob({ type: "promo_shots", seriesId, payload: { promoId, redoShots, redoCast } });
  } catch (e) {
    back(path, e);
  }
  revalidatePath(path);
  redirect(`${path}?started=1`);
}

function applyEdits(state: PromoState, formData: FormData): PromoState {
  const picks = new Set(formData.getAll("pick").map(String));
  const shots = (state.shots ?? []).map((s) => {
    const narration = { ...s.narration };
    for (const lang of PROMO_LANGS) {
      const v = formData.get(`n_${lang}_${s.id}`);
      if (v !== null) narration[lang] = String(v).trim().slice(0, lang === "en" ? 140 : 60);
    }
    return { ...s, picked: !!s.still && picks.has(s.id), narration };
  });
  if (!formData.has("mood")) return { ...state, shots };
  // 분위기·목소리: 비우면 AI가 고른 분위기를 따라요. 목소리 id는 ElevenLabs 목소리 id (영문·숫자 20자 안팎)
  const mood = String(formData.get("mood") ?? "");
  const voiceChoice: NonNullable<PromoState["voiceChoice"]> = {};
  if (isMood(mood)) voiceChoice.mood = mood;
  const nextMood = moodOf({ ...state, voiceChoice });
  for (const lang of PROMO_LANGS) {
    // 직접 넣은 ID가 먼저, 없으면 목록에서 고른 목소리. 분위기를 바꿨는데 고른 목소리가 새 분위기 목록에 없으면 자동으로
    const typed = String(formData.get(`voice_${lang}`) ?? "").trim();
    const listed = String(formData.get(`voicePick_${lang}`) ?? "").trim();
    if (typed) {
      if (!/^[A-Za-z0-9]{16,32}$/.test(typed)) throw new StudioError("목소리 id가 맞지 않아요. ElevenLabs 목소리 페이지의 ID(영문·숫자)를 넣어 주세요");
      voiceChoice[lang] = typed;
    } else if (listed && PROMO_VOICES[nextMood][lang].some((v) => v.id === listed)) {
      voiceChoice[lang] = listed;
    }
  }
  return { ...state, shots, voiceChoice };
}

/** 컷 고르기와 내레이션 고치기를 저장해요 (돈 안 듦). 바뀐 줄만 영상 만들기 때 목소리를 다시 만들어요 */
export async function savePromo(formData: FormData) {
  await requireOwner();
  const seriesId = String(formData.get("seriesId"));
  const promoId = String(formData.get("promoId"));
  const path = pathOf(seriesId);
  const render = formData.get("render") === "1";
  try {
    const p = await editable(seriesId, promoId);
    const state = applyEdits(p.state, formData);
    if (render) {
      if (!pickedShots(state).length) throw new StudioError("영상으로 만들 컷을 하나 이상 골라 주세요");
      const est = estimateRender(state);
      const spent = state.spent ?? 0;
      if (spent + est.usd > PROMO_BUDGET_USD) {
        throw new StudioError(`한도 $${PROMO_BUDGET_USD}를 넘어요 (지금까지 $${spent.toFixed(2)} + 이번 약 $${est.usd.toFixed(2)}). 컷 수를 줄여 주세요`);
      }
    }
    await db
      .update(schema.promoVideos)
      .set({ state, ...(render ? { status: "rendering" as const, error: null } : {}), updatedAt: new Date() })
      .where(and(eq(schema.promoVideos.id, promoId)));
    if (render) await enqueueJob({ type: "promo_render", seriesId, payload: { promoId } });
  } catch (e) {
    back(path, e);
  }
  revalidatePath(path);
  redirect(`${path}?${render ? "started" : "saved"}=1`);
}

/** 대표가 영상을 보고 승인하면 작품 상세 페이지에 붙어요. 승인 기록은 제작 이력에 남아요 */
export async function decidePromo(formData: FormData) {
  const owner = await requireOwner();
  const seriesId = String(formData.get("seriesId"));
  const promoId = String(formData.get("promoId"));
  const decision = String(formData.get("decision"));
  const path = pathOf(seriesId);
  try {
    const p = await editable(seriesId, promoId);
    if (decision === "approve") {
      if (p.status !== "review" || !p.state.outputs?.en) throw new StudioError("확인할 영상이 없어요");
      const state: PromoState = { ...p.state, published: p.state.outputs };
      await db.update(schema.promoVideos).set({ state, status: "approved", approvedAt: new Date(), updatedAt: new Date() }).where(eq(schema.promoVideos.id, promoId));
      await db.insert(schema.decisionLedger).values({
        seriesId,
        actor: owner.email,
        action: "promo_approve",
        before: { published: p.state.published ?? null },
        after: { published: p.state.outputs },
        note: "홍보 영상을 승인해 작품 상세 페이지에 붙였어요",
      });
    } else if (decision === "reject") {
      await db.update(schema.promoVideos).set({ status: "rejected", updatedAt: new Date() }).where(eq(schema.promoVideos.id, promoId));
    } else if (decision === "unpublish") {
      const { published, ...rest } = p.state;
      await db.update(schema.promoVideos).set({ state: rest, status: p.state.outputs ? "review" : "picking", updatedAt: new Date() }).where(eq(schema.promoVideos.id, promoId));
      await db.insert(schema.decisionLedger).values({
        seriesId,
        actor: owner.email,
        action: "promo_unpublish",
        before: { published: published ?? null },
        after: { published: null },
        note: "홍보 영상을 작품 상세 페이지에서 내렸어요",
      });
    } else {
      throw new StudioError("알 수 없는 선택이에요");
    }
  } catch (e) {
    back(path, e);
  }
  revalidatePath(path);
  revalidatePath("/series", "layout");
  redirect(`${path}?saved=1`);
}
