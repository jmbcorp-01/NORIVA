// 웹소설 작가 스타일 (docs/08 '작가 스타일'). 작업기 worker/noriva_worker/author.py와 같은 항목·범위를 써요.
import { GENRES, matchGenre } from "./labels";
import presetData from "./author-presets.json";
import type { AuthorMatch, AuthorMetrics, AuthorPov, AuthorStyle, AuthorTense, SeriesBrief } from "@/db/schema";

export const POV_LABEL: Record<AuthorPov, string> = {
  first: "1인칭",
  third: "3인칭 한 사람 시점",
  third_multi: "3인칭 여러 시점",
  omniscient: "3인칭 전지적",
};
/** 배지처럼 좁은 곳에 쓰는 짧은 이름 */
export const POV_SHORT: Record<AuthorPov, string> = { first: "1인칭", third: "3인칭", third_multi: "3인칭 여러 시점", omniscient: "전지적" };
export const POV_HINT: Record<AuthorPov, string> = {
  first: "주인공 '나'의 목소리로 서술해요",
  third: "주인공 곁에 붙어서 그 사람이 보고 느낀 것만 써요",
  third_multi: "장면마다 시점 인물이 바뀌어요",
  omniscient: "서술자가 모든 인물을 내려다봐요",
};
export const TENSE_LABEL: Record<AuthorTense, string> = { past: "과거형 (-었다)", present: "현재형 (-ㄴ다)" };

export const METRIC_DEFAULTS: AuthorMetrics = { avg_lo: 20, avg_hi: 32, short_max: 50, past_max: 70, dialogue_lo: 20, dialogue_hi: 40, para_lo: 1.5, para_hi: 3 };
const BOUNDS: Record<keyof AuthorMetrics, [number, number]> = {
  avg_lo: [8, 80],
  avg_hi: [10, 100],
  short_max: [5, 95],
  past_max: [5, 100],
  dialogue_lo: [0, 90],
  dialogue_hi: [5, 95],
  para_lo: [1, 8],
  para_hi: [1, 10],
};

/** 설계서 글 항목: 화면 순서, 이름, 도움말, 예시 */
export const AUTHOR_TEXT_FIELDS: { key: keyof AuthorStyle; label: string; hint: string; placeholder: string }[] = [
  { key: "narrator", label: "서술자 태도", hint: "거리, 감정 온도, 독자에게 말을 거는지", placeholder: "예: 주인공에게 바짝 붙어 투덜대듯 말한다. 무서운 장면도 한 발 비켜서 농담처럼" },
  { key: "endings", label: "끝맺음", hint: "많이 쓰는 어미와 피하는 어미", placeholder: "예: 현재형 '-ㄴ다'와 '-지', 명사로 끝내기를 섞는다. '-었다'는 회상에만" },
  { key: "paragraph", label: "문단 호흡", hint: "한 줄 문단, 긴 문단을 언제 쓰는지", placeholder: "예: 평소엔 두세 문장, 긴장이 오르면 한 줄 문단을 연달아" },
  { key: "dialogue", label: "대사", hint: "대사 비중과 붙이는 법", placeholder: "예: 대사가 많고 빠르다. '말했다'를 거의 쓰지 않고 행동으로 화자를 보인다" },
  { key: "senses", label: "묘사 감각과 비유", hint: "먼저 쓰는 감각, 비유의 양과 재료", placeholder: "예: 냄새와 소리부터. 비유는 적게, 부엌과 시장에서 가져온다" },
  { key: "inner", label: "속마음 쓰는 법", hint: "자유간접화법, 괄호 혼잣말 등", placeholder: "예: 서술 속에 속마음을 그대로 녹인다 (자유간접화법)" },
  { key: "vocabulary", label: "어휘 색", hint: "고유어·한자어·요즘 말·의성의태어", placeholder: "예: 고유어와 의성어·의태어를 즐겨 쓰고 한자어는 줄인다" },
  { key: "humor", label: "유머", hint: "없으면 '없음'", placeholder: "예: 장면마다 한 번 엇박자 농담" },
  { key: "structure", label: "장면·회차 구성 습관", hint: "회차 첫 문장, 장면 전환, 회상", placeholder: "예: 회차 첫 문장은 늘 사물 클로즈업. 회상은 짧게 끊어 넣는다" },
];

const one = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const list = (v: unknown, limit: number) => {
  const raw = Array.isArray(v) ? v.map(String) : String(v ?? "").split("\n");
  const out: string[] = [];
  for (const x of raw) {
    const s = x.replace(/\s+/g, " ").replace(/^[\s\-•]+/, "").trim().slice(0, 120);
    if (s && !out.includes(s)) out.push(s);
  }
  return out.slice(0, limit);
};

export function cleanMetrics(raw: Partial<Record<keyof AuthorMetrics, unknown>> | undefined): AuthorMetrics {
  const m = { ...METRIC_DEFAULTS };
  for (const k of Object.keys(BOUNDS) as (keyof AuthorMetrics)[]) {
    const x = Number(raw?.[k]);
    const [lo, hi] = BOUNDS[k];
    const v = Number.isFinite(x) && raw?.[k] !== "" && raw?.[k] != null ? Math.min(hi, Math.max(lo, x)) : METRIC_DEFAULTS[k];
    m[k] = k.startsWith("para") ? Math.round(v * 10) / 10 : Math.round(v);
  }
  for (const [a, b] of [
    ["avg_lo", "avg_hi"],
    ["dialogue_lo", "dialogue_hi"],
    ["para_lo", "para_hi"],
  ] as const) {
    if (m[a] > m[b]) [m[a], m[b]] = [m[b], m[a]];
  }
  return m;
}

/** 설계서 모양 맞추기. 이름이 없으면 null (작가 스타일 없음 = 예전처럼 만들어요) */
export function cleanAuthor(raw: Partial<Record<keyof AuthorStyle, unknown>> | null | undefined): AuthorStyle | null {
  if (!raw) return null;
  const name = one(raw.name, 40);
  if (!name) return null;
  const pov = (Object.keys(POV_LABEL) as AuthorPov[]).includes(raw.pov as AuthorPov) ? (raw.pov as AuthorPov) : "third";
  const tense = raw.tense === "present" ? "present" : "past";
  const text = (k: keyof AuthorStyle) => one(raw[k], 400);
  return {
    name,
    pitch: text("pitch"),
    pov,
    tense,
    narrator: text("narrator"),
    endings: text("endings"),
    paragraph: text("paragraph"),
    dialogue: text("dialogue"),
    senses: text("senses"),
    inner: text("inner"),
    vocabulary: text("vocabulary"),
    humor: text("humor"),
    structure: text("structure"),
    signatures: list(raw.signatures, 4),
    avoid: list(raw.avoid, 8),
    metrics: cleanMetrics(raw.metrics as Partial<Record<keyof AuthorMetrics, unknown>> | undefined),
    exemplar: String(raw.exemplar ?? "").trim().slice(0, 3000),
    source: raw.source === "ai" ? "ai" : "custom",
    at: typeof raw.at === "string" ? raw.at : undefined,
  };
}

export function authorOf(brief: SeriesBrief | null | undefined, format?: string | null): AuthorStyle | null {
  if (format && format !== "novel") return null;
  return cleanAuthor(brief?.authorStyle as Partial<Record<keyof AuthorStyle, unknown>> | undefined);
}

/** 한 줄 요약: '1인칭 · 현재형 · 문장 15~25자' */
export function authorSummary(a: AuthorStyle): string {
  return `${POV_LABEL[a.pov]} · ${a.tense === "present" ? "현재형" : "과거형"} · 문장 ${a.metrics.avg_lo}~${a.metrics.avg_hi}자 · 대사 ${a.metrics.dialogue_lo}~${a.metrics.dialogue_hi}%`;
}

/** 지금 NORIVA 작품들의 평균 문체 (2026-12-07 공개된 6작품 11개 회차를 잰 값). 후보 화면에서 비교 기준으로 보여 줘요 */
export const HOUSE_STYLE = { pov: "3인칭 한 사람 시점", tense: "과거형", avg: "14~29자", past: "78~99%", para: "1.5~2.5문장" };

export type MatchTone = "good" | "mid" | "low";
export function matchTone(total: number): MatchTone {
  return total >= 85 ? "good" : total >= 70 ? "mid" : "low";
}
export const MATCH_LABEL: Record<MatchTone, string> = { good: "잘 맞아요", mid: "대체로 맞아요", low: "설계서에서 벗어났어요" };

export function isAuthorMatch(x: unknown): x is AuthorMatch {
  const m = x as AuthorMatch | null;
  return !!m && typeof m.total === "number" && Array.isArray(m.items);
}

/** 장르별 개성 카드 (author-presets.json, 작업기 worker/noriva_worker/author_presets.json과 같은 파일) */
export type AuthorPreset = { key: string; name: string; pitch: string; hint: string };
const PRESETS = presetData as { genres: Record<string, AuthorPreset[]>; fallback: AuthorPreset[] };
/** 한 번에 만드는 후보 수 상한 (대표의 글 후보 포함), 쌓을 수 있는 후보 수 상한, 카드를 안 고르면 만드는 수. 작업기 author.py와 같아요 */
export const AUTHOR_MAX_PER_RUN = 5;
export const AUTHOR_MAX_DRAFT = 10;
export const AUTHOR_AUTO_COUNT = 3;

export function presetsFor(genre: string | null | undefined): AuthorPreset[] {
  const g = (genre ?? "").trim();
  const base = GENRES.includes(g) ? g : matchGenre(g);
  return (base && PRESETS.genres[base]) || PRESETS.fallback;
}

export function presetByKey(key: string): AuthorPreset | undefined {
  for (const cards of [...Object.values(PRESETS.genres), PRESETS.fallback]) {
    const c = cards.find((x) => x.key === key);
    if (c) return c;
  }
  return undefined;
}

/** 이번에 만들 후보 수: 고른 카드 + 대표의 글(있으면 1). 카드를 안 고르면 3개. 쌓인 후보가 있으면 남은 자리까지만 */
export function authorRunCount(picked: number, sample: boolean, existing = 0): number {
  const n = picked > 0 ? Math.min(AUTHOR_MAX_PER_RUN, picked + (sample ? 1 : 0)) : AUTHOR_AUTO_COUNT;
  return Math.max(0, Math.min(n, AUTHOR_MAX_DRAFT - existing));
}

/** 후보 만들기 예상 비용 (후보 설계 1번 약 $0.05~0.08 + 시험 문단 후보마다 약 $0.05~0.07, 어림값) */
export function authorJobCost(count: number): string {
  return `약 $${(0.05 + 0.05 * count).toFixed(2)}~${(0.08 + 0.07 * count).toFixed(2)}`;
}
export const AUTHOR_JOB_COST = authorJobCost(AUTHOR_AUTO_COUNT);
