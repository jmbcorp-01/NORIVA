import type { PromoLang, PromoShot, PromoState, PromoText } from "@/db/schema";
import { freeCta, type FreeSale } from "./free-episodes";
import VOICE_LIST from "./promo-voices.json";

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

/**
 * 작품 분위기별 내레이터와 기본 말투 (worker/noriva_worker/promo.py의 MOODS와 같게).
 * 분위기마다 고를 수 있는 목소리 목록은 PROMO_VOICES (promo-voices.json, 맨 앞이 기본).
 */
export const PROMO_MOODS = {
  dark: { label: "음산·공포", en: "BQOei2tk6QCBMHQWPhbj", ko: "ZJCNdZEjYwkOElxugmW2", tag: "ominous, low", end: "slow, dramatic" },
  bright: { label: "밝음·따뜻함", en: "FzV1qDk1i6MbsuwXpJ46", ko: "xi3rF0t7dg7uN2M0WUhr", tag: "warm, cheerful", end: "bright, inviting" },
  comedy: { label: "유쾌·코미디", en: "R9EZoy8pXSL8Yh4yxiew", ko: "1W00IGEmNmwmsDeYy7ag", tag: "playful", end: "excited" },
  romance: { label: "로맨스·설렘", en: "Xu3wSNsJpZX7XVk3w9yS", ko: "uyVNoMrnUku1dZyVEXwD", tag: "warm, smiling", end: "warm, inviting" },
  action: { label: "액션·긴장", en: "JJCR1UICgHnHljtvu5uF", ko: "jB1Cifc2UQbq1gR3wnb0", tag: "intense", end: "dramatic, powerful" },
  mystic: { label: "신비·몽환", en: "jv41DhCf464zw0TI7I1w", ko: "1BZBO072RKJTzZcDjRox", tag: "calm, mysterious", end: "slow, dramatic" },
} as const;
export type PromoMood = keyof typeof PROMO_MOODS;
export const DEFAULT_MOOD: PromoMood = "mystic";
export const isMood = (m: unknown): m is PromoMood => typeof m === "string" && m in PROMO_MOODS;
/** 분위기마다 고를 수 있는 목소리 (맨 앞이 기본). 작업기 assets/promo_voices.json과 같은 파일이에요 */
export type PromoVoice = { id: string; name: string };
export const PROMO_VOICES = VOICE_LIST as Record<PromoMood, Record<PromoLang, PromoVoice[]>>;
/** 목소리마다 미리 듣기 파일 (public/promo-voices/v/{목소리 id}.mp3) */
export const voiceSample = (id: string) => `/promo-voices/v/${id}.mp3`;
export const moodSample = (mood: PromoMood, lang: PromoLang) => voiceSample(PROMO_MOODS[mood][lang]);
export function voiceName(id: string | null | undefined): string | null {
  if (!id) return null;
  for (const m of Object.values(PROMO_VOICES)) for (const l of Object.values(m)) for (const v of l) if (v.id === id) return v.name;
  return null;
}

/** 장르가 예고편 분위기를 정해요 (작업기 GENRE_MOODS와 같게). 맨 앞이 기본, AI가 후보 밖을 고르면 맨 앞으로 */
export const GENRE_MOODS: Record<string, PromoMood[]> = {
  "오컬트·호러": ["dark", "mystic"],
  "사극 로맨스": ["romance"],
  "회귀·빙의 사극": ["mystic", "action", "romance", "bright"],
  "무협·액션": ["action", "mystic"],
  "현대 판타지": ["mystic", "action", "bright", "comedy", "romance"],
  "미스터리·스릴러": ["dark", "mystic", "action"],
  코믹: ["comedy", "bright"],
  로맨스: ["romance", "bright"],
  "로맨틱 코미디": ["comedy", "romance", "bright"],
  "로맨스 판타지": ["romance", "bright"],
  "판타지·신화": ["mystic", "action", "bright"],
  "헌터·성장 판타지": ["action", "mystic"],
  대체역사: ["action", "mystic"],
  드라마: ["mystic", "romance", "bright"],
  "일상·힐링": ["bright", "comedy", "romance"],
};
const GENRE_WORDS: [string[], PromoMood[]][] = [
  [["로맨스", "로맨틱", "연애", "romance", "romantic", "love"], ["romance"]],
  [["코믹", "코미디", "개그", "comedy", "comic"], ["comedy", "bright"]],
  [["일상", "힐링", "slice", "healing"], ["bright", "romance", "comedy"]],
  [["무협", "액션", "전투", "action", "martial"], ["action", "mystic"]],
  [["호러", "공포", "오컬트", "horror", "occult"], ["dark", "mystic"]],
  [["스릴러", "미스터리", "추리", "thriller", "mystery"], ["dark", "mystic", "action"]],
  [["판타지", "설화", "fantasy"], ["mystic", "action", "bright", "comedy", "romance"]],
];
const DARK_WORDS =
  /\b(ominous|sinister|eerie|creepy|menacing|chilling|haunt\w*|dread\w*|foreboding|horror|whisper\w*|hushed|drones?|scary|spooky|grim|macabre|unsettling|dark\w*|fear\w*|terrif\w*|suspense\w*|heartbeat|tense)\b/i;
export const isDarkTag = (t: string | null | undefined) => DARK_WORDS.test(t ?? "");

export function genreMoods(genre: string | null | undefined): PromoMood[] {
  const g = (genre ?? "").trim();
  if (GENRE_MOODS[g]) return [...GENRE_MOODS[g]];
  const low = g.toLowerCase();
  for (const [words, moods] of GENRE_WORDS) if (words.some((w) => low.includes(w))) return [...moods];
  return Object.keys(PROMO_MOODS) as PromoMood[];
}

export function moodForGenre(genre: string | null | undefined, picked: unknown): PromoMood {
  const allowed = genreMoods(genre);
  return isMood(picked) && allowed.includes(picked) ? picked : allowed[0] ?? DEFAULT_MOOD;
}

/** 예전 콘티의 분위기가 장르와 다르면, 다음 영상 만들기 때 작업기가 장르 분위기로 고쳐요. 화면도 미리 같게 보여 줘요 */
export function withGenreMood(state: PromoState, genre: string | null | undefined): PromoState {
  if (!state.plan || state.voiceChoice?.mood) return state;
  const mood = moodForGenre(genre, state.plan.mood);
  return mood === state.plan.mood ? state : { ...state, plan: { ...state.plan, mood } };
}

/**
 * 예고편 끝 화면은 무료 회차 설정을 따라요. 설정이 바뀌면 다음 영상 만들기 때 작업기가 끝 화면과 내레이션만 다시 만들어요 (align_cta).
 * 화면도 미리 같게 보여 주고, 예상 비용에 다시 읽을 내레이션이 들어가요.
 */
export function withFreeCta(state: PromoState, sale: FreeSale): PromoState {
  if (!state.plan) return state;
  const want = freeCta(sale);
  const same = (a?: PromoText, b?: PromoText) => a?.en === b?.en && a?.ko === b?.ko;
  if (same(state.plan.cta, want.cta) && same(state.plan.ctaVoice, want.ctaVoice)) return state;
  return { ...state, plan: { ...state.plan, ...want } };
}

/** 이미 만든 영상의 끝 화면이 지금 무료 회차 설정과 다른가요? */
export function ctaStale(state: PromoState, sale: FreeSale): boolean {
  const want = freeCta(sale).cta;
  return !!state.plan && !!state.outputs?.en && (state.plan.cta?.ko !== want.ko || state.plan.cta?.en !== want.en);
}

/** 대표가 고른 분위기 > AI가 고른 분위기 > 기본 */
export function moodOf(state: PromoState): PromoMood {
  const m = state.voiceChoice?.mood || state.plan?.mood;
  return isMood(m) ? m : DEFAULT_MOOD;
}

/** 대표가 넣은 목소리 > 분위기 목소리. 분위기가 없는 예전 영상은 null (작업기 환경 값을 따라요) */
/**
 * 대표가 고른 목소리 > 작품마다 작업기가 고른 목소리(voicePick, 분위기가 같을 때). 아직 안 골랐으면 null
 * (작업기가 영상 만들 때 그 분위기 목록에서 골라요. 이미 만든 목소리가 목록에 있으면 그대로 써요)
 */
export function voiceOf(state: PromoState, lang: PromoLang): string | null {
  const c = state.voiceChoice?.[lang];
  if (c) return c;
  const pick = state.voicePick;
  if (pick && pick.mood === moodOf(state) && pick[lang]) return pick[lang]!;
  return null;
}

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

/** 한 번에 이어 읽을 대본: 줄마다 [말투]를 붙여요 (작업기 voice_script와 같게) */
export function voiceScript(state: PromoState, lang: PromoLang): string {
  const mood = PROMO_MOODS[moodOf(state)];
  const override = !!state.voiceChoice?.mood;
  const delivery = new Map((state.shots ?? []).map((s) => [s.id, s.delivery]));
  return voiceLines(state, lang)
    .map(([id, text]) => {
      if (id === "title" || id === "cta") return `[pause] [${mood.end}] ${text}`;
      let tag = override ? null : delivery.get(id);
      if (tag && moodOf(state) !== "dark" && isDarkTag(tag)) tag = null; // 로맨스·코미디를 음산하게 읽지 않게
      return `[${tag || mood.tag}] ${text}`;
    })
    .join(" ");
}

/** 이 언어의 내레이션을 다시 만들어야 하나요? 글, 분위기, 목소리 중 하나라도 바뀌면 그 언어 전체를 한 번에 다시 읽어요 */
export function voiceStale(state: PromoState, lang: PromoLang): boolean {
  const have = state.voice?.[lang] ?? {};
  const take = have._take;
  if (!take) return true;
  if (take.text !== voiceScript(state, lang)) return true;
  if (voiceLines(state, lang).some(([id, text]) => have[id]?.text !== text)) return true;
  const v = voiceOf(state, lang);
  return !!v && take.voice !== v;
}

/** 영상 만들기 예상 비용: 아직 없는 영상 컷과 바뀐 언어의 내레이션만 (이미 만든 건 다시 만들지 않아요) */
export function estimateRender(state: PromoState): { clips: number; chars: number; usd: number } {
  const clips = pickedShots(state).filter((s) => !s.clip).length;
  let chars = 0;
  for (const lang of PROMO_LANGS) {
    if (voiceStale(state, lang)) chars += voiceScript(state, lang).length;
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
