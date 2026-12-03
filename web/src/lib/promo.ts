import type { PromoLang, PromoShot, PromoState } from "@/db/schema";

/**
 * 홍보 영상 (docs/09-promo.md). 작업기(worker/noriva_worker/promo.py)와 같은 값으로 예상 비용을 셈해요.
 * 값이 바뀌면 두 곳을 같이 고쳐요.
 */
export const PROMO_LANGS: PromoLang[] = ["en", "ko"];
export const PROMO_JOB_TYPES = ["promo_shots", "promo_render"] as const;
export const CLIP_PRICE = 5 * 0.112; // Kling 3.0 Pro, 5초
export const STILL_PRICE = 0.15; // 그림 한 장
export const PLAN_PRICE = 0.05; // 콘티 쓰기 (Claude)
export const TTS_PRICE_PER_1K = 0.22;
export const PROMO_BUDGET_USD = 8;

export const PROMO_STATUS_LABEL = {
  drafting: "컷 그리는 중",
  picking: "컷 고르기",
  rendering: "영상 만드는 중",
  review: "확인 기다림",
  approved: "승인됨",
  rejected: "다시 만들기 필요",
  failed: "실패",
} as const;

export const isPromoJob = (t: string) => (PROMO_JOB_TYPES as readonly string[]).includes(t);

export function pickedShots(state: PromoState): PromoShot[] {
  return (state.shots ?? []).filter((s) => s.picked && s.still);
}

/** 언어별로 읽을 줄: 고른 컷의 내레이션 + 제목 + 끝 화면 */
export function voiceLines(state: PromoState, lang: PromoLang): [string, string][] {
  const plan = state.plan;
  const out: [string, string][] = pickedShots(state)
    .filter((s) => s.narration?.[lang])
    .map((s) => [s.id, s.narration[lang]]);
  if (plan?.title?.[lang]) out.push(["title", plan.title[lang]]);
  const cta = plan?.ctaVoice?.[lang] || plan?.cta?.[lang];
  if (cta) out.push(["cta", cta]);
  return out;
}

/** 영상 만들기 예상 비용: 아직 없는 영상 컷과 바뀐 목소리 줄만 (이미 만든 건 다시 만들지 않아요) */
export function estimateRender(state: PromoState): { clips: number; chars: number; usd: number } {
  const clips = pickedShots(state).filter((s) => !s.clip).length;
  let chars = 0;
  for (const lang of PROMO_LANGS) {
    const have = state.voice?.[lang] ?? {};
    for (const [id, text] of voiceLines(state, lang)) {
      if (have[id]?.text !== text) chars += text.length;
    }
  }
  const usd = Math.round((clips * CLIP_PRICE + (chars / 1000) * TTS_PRICE_PER_1K) * 100) / 100;
  return { clips, chars, usd };
}

/** 컷 그리기 예상 비용 (처음): 콘티 + 웹소설은 인물 카드 2~3장 + 표지 컷을 뺀 컷 4~5장 */
export function estimateShots(format: "webtoon" | "novel"): { low: number; high: number } {
  const cards = format === "novel" ? [2, 3] : [0, 0];
  return {
    low: Math.round((PLAN_PRICE + (cards[0] + 4) * STILL_PRICE) * 100) / 100,
    high: Math.round((PLAN_PRICE + (cards[1] + 5) * STILL_PRICE) * 100) / 100,
  };
}

/** 독자 화면에 보일 영상: 대표가 승인한 것만. 독자 언어가 없으면 영어판 */
export function publishedVideo(state: PromoState | null | undefined, lang: string) {
  const pub = state?.published;
  if (!pub) return null;
  return pub[lang as PromoLang] ?? pub.en ?? pub.ko ?? null;
}
