/**
 * 문체·난이도 설정 (작품 문체 프로필). 스튜디오 화면, 집필 게이지, 독자 배지·어휘 풀이가 같이 써요.
 * 기준표와 어휘 사전은 voice-data.json (작업기 worker/noriva_worker/voice_data.json과 같은 파일).
 * analyzeText는 작업기 voice.analyze와 같은 계산이에요. 한쪽을 고치면 다른 쪽도 고쳐 주세요.
 */
import data from "./voice-data.json";
import type { SeriesBrief, SpeechCard, VocabMode, VocabSettings, VoiceProfile, VoiceStyle } from "@/db/schema";

export type { SpeechCard, VocabMode, VocabSettings, VoiceProfile, VoiceStyle };
export type LexEntry = { word: string; level: number; easy: string; meaning: string; kind: string };
export type LevelInfo = {
  label: string;
  reader: string;
  age: string;
  avgSentence: number;
  maxSentence: number;
  bubble: number;
  narration: number;
  hanja: string;
  jargon: string;
};

export const VOICE_STYLES = data.styles as Record<VoiceStyle, { label: string; desc: string }>;
export const STYLE_KEYS = Object.keys(VOICE_STYLES) as VoiceStyle[];
export const LEVELS = data.levels as unknown as Record<"1" | "2" | "3" | "4" | "5", LevelInfo>;
export const LEVEL_KEYS = [1, 2, 3, 4, 5] as const;
export const MOODS = data.moods as Record<string, string>;
export const TONES = data.tones as Record<string, { label: string; prompt: string }>;
export const MOOD_TONE = data.moodTone as Record<string, string>;
export const LEXICON = data.lexicon as LexEntry[];
export const POLITENESS: Record<SpeechCard["politeness"], string> = { formal: "존댓말", casual: "반말", mixed: "상대에 따라", "": "정하지 않음" };

/** 독자 화면에 쓰는 짧은 이름 (영어 화면 포함) */
export const LEVEL_SHORT: Record<"ko" | "en", Record<number, string>> = {
  ko: { 1: "아주 쉬움", 2: "쉬움", 3: "보통", 4: "문학적", 5: "어려움" },
  en: { 1: "Very easy", 2: "Easy", 3: "Standard", 4: "Literary", 5: "Advanced" },
};

export function clampLevel(v: unknown, fallback = 3): number {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) && n >= 1 ? Math.min(5, n) : fallback;
}

export function levelInfo(level: number): LevelInfo {
  return LEVELS[String(clampLevel(level)) as "3"];
}

/** 연령 등급에 맞는 추천 난이도 (전체·12세 → 2단계, 15세 → 3단계) */
export function recommendLevel(ageRating: SeriesBrief["ageRating"] | string): number {
  return (data.ageLevel as Record<string, number>)[ageRating] ?? 3;
}

/** 연령 등급에 비해 너무 어려우면 알려 줘요 */
export function levelWarning(ageRating: string, level: number): string | null {
  const rec = recommendLevel(ageRating);
  if (level >= rec + 2) return `연령 등급에 비해 어려워요. ${rec}단계를 권해요. 어린 독자가 어휘에서 막힐 수 있어요.`;
  return null;
}

export function voiceOf(brief: SeriesBrief | null | undefined): VoiceProfile | null {
  const v = brief?.voice;
  if (!v || typeof v !== "object") return null;
  return { ...v, level: clampLevel(v.level), style: STYLE_KEYS.includes(v.style as VoiceStyle) ? v.style : "" };
}

export function partOf(v: VoiceProfile, part: "dialogue" | "narration" | "sfx"): { style: VoiceStyle | ""; level: number } {
  const p = v.parts?.[part] ?? {};
  return { style: p.style && STYLE_KEYS.includes(p.style) ? p.style : v.style, level: clampLevel(p.level, v.level) };
}

export function bubbleCap(v: VoiceProfile, part: "dialogue" | "narration" = "dialogue"): number {
  const info = levelInfo(partOf(v, part).level);
  return part === "narration" ? info.narration : info.bubble;
}

/* ─── 어휘 세부 조정 (작업기 voice.vocab_of와 같은 규칙) ─── */

/** 말의 종류: 사전의 kind를 대표가 고르는 세 묶음으로 */
export const VOCAB_KINDS: Record<"hanja" | "jargon" | "occult", { label: string; kinds: string[]; hint: string }> = {
  hanja: { label: "한자어", kinds: ["hanja"], hint: "상념, 일별, 적막 같은 말" },
  jargon: { label: "전문용어·고어", kinds: ["archaic", "jargon"], hint: "포도청, 삼경, 부검 같은 말" },
  occult: { label: "무속·민속 말", kinds: ["occult"], hint: "무녀, 공수, 서낭당 같은 말" },
};
export const VOCAB_KIND_KEYS = Object.keys(VOCAB_KINDS) as (keyof typeof VOCAB_KINDS)[];
export const VOCAB_MODES: Record<VocabMode, string> = { easy: "더 쉽게", level: "단계대로", keep: "그대로" };

export type Vocab = {
  level: number;
  modes: Record<keyof typeof VOCAB_KINDS, VocabMode>;
  caps: Record<string, number>;
  simplify: { word: string; easy: string }[];
  keep: string[];
};

/** '상념→생각' 한 줄을 짝으로 */
export function parsePair(x: unknown): { word: string; easy: string } | null {
  let word = "";
  let easy = "";
  if (x && typeof x === "object") {
    word = String((x as { word?: unknown }).word ?? "").trim();
    easy = String((x as { easy?: unknown }).easy ?? "").trim();
  } else {
    const [w, ...rest] = String(x ?? "").split("→");
    word = w.trim();
    easy = rest.join("→").trim();
  }
  return word ? { word, easy } : null;
}

/** 어휘 설정 정리: 어휘 단계, 종류별 방식, 종류별로 그대로 쓰는 최고 단계 */
export function vocabOf(v: Pick<VoiceProfile, "level" | "vocab"> | null | undefined): Vocab | null {
  if (!v) return null;
  const raw = (v.vocab && typeof v.vocab === "object" ? v.vocab : {}) as VocabSettings;
  const level = raw.level === undefined || raw.level === null || (raw.level as unknown) === "" ? clampLevel(v.level) : clampLevel(raw.level, clampLevel(v.level));
  const modes = {} as Vocab["modes"];
  const caps: Record<string, number> = {};
  for (const k of VOCAB_KIND_KEYS) {
    const m = (raw[k] && raw[k] in VOCAB_MODES ? raw[k] : "level") as VocabMode;
    modes[k] = m;
    const cap = m === "easy" ? Math.max(1, level - 1) : m === "keep" ? 5 : level;
    for (const kind of VOCAB_KINDS[k].kinds) caps[kind] = cap;
  }
  const simplify = (Array.isArray(raw.simplify) ? raw.simplify : []).map(parsePair).filter((p): p is { word: string; easy: string } => !!p).slice(0, 60);
  const keep = (Array.isArray(raw.keep) ? raw.keep : []).map((w) => String(w ?? "").trim()).filter(Boolean).slice(0, 60);
  return { level, modes, caps, simplify, keep };
}

/** 어휘를 문장 단계와 다르게 정했는지 */
export function vocabCustom(v: Pick<VoiceProfile, "level" | "vocab"> | null | undefined): boolean {
  const x = vocabOf(v);
  if (!v || !x) return false;
  return x.level !== clampLevel(v.level) || VOCAB_KIND_KEYS.some((k) => x.modes[k] !== "level") || x.simplify.length > 0 || x.keep.length > 0;
}

/** 난이도 어림에 넘길 어휘 설정 (따로 정하지 않았으면 null이라 결과가 예전과 같아요) */
export function analysisVocab(v: Pick<VoiceProfile, "level" | "vocab"> | null | undefined): Vocab | null {
  return vocabCustom(v) ? vocabOf(v) : null;
}

export function wordCap(vocab: Vocab | null | undefined, kind: string, fallback: number): number {
  if (!vocab) return fallback;
  return vocab.caps[kind] ?? vocab.level;
}

/** 이 설정에서 피할 사전 말 (스튜디오 미리보기) */
export function avoidedWords(vocab: Vocab): LexEntry[] {
  const keep = new Set(vocab.keep);
  const hits = LEXICON.filter((w) => !keep.has(w.word) && w.level > wordCap(vocab, w.kind, vocab.level) && w.easy !== w.word);
  // 작업기 hard_words_for처럼: 종류마다 쉬운 단계부터, 종류를 번갈아 (글에 잘 나오는 말이 앞에 와요)
  const lists = [...new Set(hits.map((w) => w.kind))].map((k) => hits.filter((w) => w.kind === k).sort((a, b) => a.level - b.level));
  const out: LexEntry[] = [];
  for (let i = 0; out.length < hits.length; i++) for (const l of lists) if (i < l.length) out.push(l[i]);
  return out;
}

/** 스튜디오 한 줄 요약: "하드보일드 · 2단계 · 청소년" */
export function voiceSummary(v: VoiceProfile | null): string {
  if (!v) return "";
  const x = vocabOf(v);
  const vocab = x && x.level !== clampLevel(v.level) ? `어휘 ${x.level}단계` : null;
  return [v.style ? VOICE_STYLES[v.style].label : "작품 톤", levelInfo(v.level).label, vocab].filter(Boolean).join(" · ");
}

/* ─── 난이도 어림 (작업기 voice.analyze와 같은 계산) ─── */

const NOISE = /^\s*(#.*|\*\s*\*\s*\*|-{3,}|={3,})\s*$/;
const SENT = /(?<=[.!?…])["'”’」』)]*\s+/;
const QUOTES = /^["'“”‘’「」『』\s]+|["'“”‘’「」『』\s]+$/g;
const HANJA = /[一-鿿]/g;

/** '괴이하다'처럼 활용하는 말은 줄기('괴이')로 찾아요 */
export function matchKey(word: string): string {
  if (word.endsWith("스럽다")) return word.slice(0, -2);
  if (word.endsWith("하다") && word.length > 3) return word.slice(0, -2);
  return word;
}

const r1 = (x: number) => Math.floor(x * 10 + 0.5) / 10;

export function sentences(text: string): string[] {
  const out: string[] = [];
  for (const ln of (text ?? "").split("\n")) {
    if (!ln.trim() || NOISE.test(ln)) continue;
    for (const raw of ln.trim().split(SENT)) {
      const s = raw.trim().replace(QUOTES, "");
      if (s) out.push(s);
    }
  }
  return out;
}

export function lengthScore(avg: number): number {
  const t = LEVEL_KEYS.map((k) => LEVELS[String(k) as "1"].avgSentence);
  if (avg <= t[0]) return 1;
  for (let i = 1; i < 5; i++) if (avg <= t[i]) return i + (avg - t[i - 1]) / (t[i] - t[i - 1]);
  return 5;
}

const BY_LENGTH = [...LEXICON].sort((a, b) => matchKey(b.word).length - matchKey(a.word).length);

export type WordHit = LexEntry & { count: number };

/** 사전에 있는 말이 몇 번 나오는지 (긴 말부터 찾아 겹쳐 세지 않아요) */
export function findWords(text: string): WordHit[] {
  let rest = text ?? "";
  const hits: WordHit[] = [];
  for (const w of BY_LENGTH) {
    const key = matchKey(w.word);
    const n = rest.split(key).length - 1;
    if (n) {
      hits.push({ ...w, count: n });
      rest = rest.split(key).join(" ".repeat(key.length));
    }
  }
  return hits;
}

export type Analysis = {
  target: number;
  score: number;
  level: number;
  status: "easy" | "ok" | "hard";
  sentences: number;
  avg_sentence: number;
  long_sentences: number;
  long_examples: string[];
  hanja_chars: number;
  hard_words: { word: string; easy: string; level: number; count: number }[];
  /** 어휘를 따로 정한 작품만: 문장·어휘 목표의 가운데, 어휘 목표, 두 칸 점수 */
  goal?: number;
  vocab_target?: number;
  sentence_score?: number;
  vocab_score?: number;
  vocab_status?: "easy" | "ok" | "hard";
};

/** 글의 난이도 어림 (1.0~5.0). 글자 수와 사전만 보는 계산이라 돈이 들지 않아요. */
export function analyzeText(text: string, target = 3, vocab: Vocab | null = null): Analysis {
  target = clampLevel(target);
  const vlv = vocab ? vocab.level : target;
  const goal = (target + vlv) / 2;
  const sents = sentences(text);
  const chars = sents.reduce((n, s) => n + [...s].length, 0);
  const avg = sents.length ? chars / sents.length : 0;
  const maxLen = levelInfo(target).maxSentence;
  const long = sents.filter((s) => [...s].length > maxLen);
  const words = findWords(sents.join("\n"));
  const perK = chars ? 1000 / chars : 0;
  const density = words.reduce((n, w) => n + Math.max(0, w.level - 2) * w.count, 0) * perK;
  const wordScore = Math.min(5, 1 + density / 3);
  const hanja = (text ?? "").match(HANJA)?.length ?? 0;
  const bump = hanja * perK > 2 ? 0.5 : 0;
  const sentScore = lengthScore(avg);
  const score = Math.max(1, Math.min(5, 0.5 * sentScore + 0.5 * wordScore + bump));
  const status = score > goal + 0.75 ? "hard" : score < goal - 0.75 ? "easy" : "ok";
  const keep = new Set(vocab?.keep ?? []);
  const hard = words
    .filter((w) => w.level > wordCap(vocab, w.kind, target) && w.easy !== w.word && !keep.has(w.word))
    .sort((a, b) => b.level - a.level || b.count - a.count);
  const flat = sents.join("\n");
  const hardSet = new Set(hard.map((w) => w.word));
  const custom = (vocab?.simplify ?? [])
    .map((p) => ({ word: p.word, easy: p.easy, level: 0, count: flat.split(matchKey(p.word)).length - 1 }))
    .filter((p) => p.count > 0 && !hardSet.has(p.word));
  const vscore = Math.min(5, wordScore + bump);
  const out: Analysis = {
    target,
    score: r1(score),
    level: Math.floor(score + 0.5),
    status,
    sentences: sents.length,
    avg_sentence: r1(avg),
    long_sentences: long.length,
    long_examples: long.slice(0, 3).map((s) => s.slice(0, 80)),
    hanja_chars: hanja,
    hard_words: [...custom, ...hard.map((w) => ({ word: w.word, easy: w.easy, level: w.level, count: w.count }))].slice(0, 20),
  };
  if (vocab) {
    out.goal = r1(goal);
    out.vocab_target = vlv;
    out.sentence_score = r1(sentScore);
    out.vocab_score = r1(vscore);
    out.vocab_status = vscore > vlv + 0.75 || custom.length ? "hard" : vscore < vlv - 0.75 ? "easy" : "ok";
  }
  return out;
}

/* ─── 독자 어휘 풀이 ─── */

export type GlossEntry = { term: string; meaning: string; key: string };

const HANGUL = /[가-힣]/;
/** 다른 말 뒤에 붙어 쓰이는 게 원래 모습인 말 (어미). 낱말 중간이어도 풀이를 붙여요 */
const SUFFIX_TERMS = new Set(["하옵니다"]);

/** 낱말의 처음인지: '쎄빠지게'의 '지게', '전조등'의 '조등'처럼 다른 말 속에 숨은 글자에는 풀이를 붙이지 않아요 */
function startsWord(text: string, at: number, key: string): boolean {
  return at === 0 || !HANGUL.test(key[0]) || !HANGUL.test(text[at - 1]) || SUFFIX_TERMS.has(key);
}

/** 글에 이 말이 낱말로 한 번이라도 나오는지 */
export function hasTerm(text: string, key: string): boolean {
  for (let i = text.indexOf(key); i >= 0; i = text.indexOf(key, i + 1)) if (startsWord(text, i, key)) return true;
  return false;
}

/**
 * 독자가 길게 눌러 뜻을 볼 말: 작품 용어 + 사전의 어려운 말(3단계 이상).
 * 어휘를 쉽게 정한 작품(어휘 1단계, 또는 '더 쉽게'로 1단계가 된 종류)은 2단계 말에도 밑줄을 그어요.
 * 글에 실제로 나오는 말만, 긴 말부터 돌려줘요. hidden은 대표가 이 작품에서 지운 풀이예요.
 */
export function glossaryFor(text: string, series: { term: string; meaning: string }[] = [], vocab: Vocab | null = null, hidden: string[] = []): GlossEntry[] {
  const seen = new Set<string>();
  const hide = new Set(hidden);
  const out: GlossEntry[] = [];
  const add = (term: string, meaning: string, key: string) => {
    if (!key || hide.has(term) || seen.has(key) || !hasTerm(text, key)) return;
    seen.add(key);
    out.push({ term, meaning, key });
  };
  for (const g of series) if (g.term?.trim() && g.meaning?.trim()) add(g.term.trim(), g.meaning.trim(), g.term.trim());
  for (const w of LEXICON) if (w.level >= Math.min(3, wordCap(vocab, w.kind, 3) + 1)) add(w.word, w.meaning, matchKey(w.word));
  return out.sort((a, b) => b.key.length - a.key.length);
}

export type Piece = { t: string; g?: GlossEntry };

/**
 * 글을 뜻풀이가 있는 말과 아닌 부분으로 나눠요 (긴 말 먼저). 낱말의 처음에서만 찾아요.
 * anywhere: 낱말 중간도 찾아요 (집필 도우미가 난이도 계산과 같은 곳에 밑줄을 그을 때).
 */
export function splitGloss(text: string, gloss: GlossEntry[], anywhere = false): Piece[] {
  if (!gloss.length || !text) return [{ t: text }];
  const out: Piece[] = [];
  let i = 0;
  let plain = "";
  while (i < text.length) {
    const g = gloss.find((x) => text.startsWith(x.key, i) && (anywhere || startsWord(text, i, x.key)));
    if (g) {
      if (plain) out.push({ t: plain });
      plain = "";
      out.push({ t: g.key, g });
      i += g.key.length;
    } else {
      plain += text[i];
      i += 1;
    }
  }
  if (plain) out.push({ t: plain });
  return out;
}

/**
 * 웹소설 한 화의 문단들을 나누되, 같은 말은 그 화에서 처음 나올 때만 밑줄을 그어요.
 * (예전엔 '포도청'이 한 화에 다섯 번 나오면 다섯 번 다 밑줄이라 글이 어수선했어요)
 */
export function splitGlossOnce(texts: string[], gloss: GlossEntry[]): Piece[][] {
  const seen = new Set<string>();
  return texts.map((text) =>
    splitGloss(text, gloss).map((p) => {
      if (!p.g) return p;
      if (seen.has(p.g.key)) return { t: p.t };
      seen.add(p.g.key);
      return p;
    }),
  );
}

/* ─── 스튜디오 저장 ─── */

/** 작품 하나에 둘 수 있는 용어 풀이 수 */
export const GLOSSARY_MAX = 200;

const str = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

/** 어휘 세부 조정 저장값 정리. 아무것도 정하지 않았으면 undefined (예전과 같아요) */
export function cleanVocab(raw: unknown): VocabSettings | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const out: VocabSettings = {};
  if (r.level !== undefined && r.level !== null && r.level !== "") out.level = clampLevel(r.level);
  for (const k of VOCAB_KIND_KEYS) if (r[k] === "easy" || r[k] === "keep") out[k] = r[k] as VocabMode;
  const simplify = (Array.isArray(r.simplify) ? r.simplify : [])
    .map(parsePair)
    .filter((p): p is { word: string; easy: string } => !!p)
    .map((p) => ({ word: p.word.slice(0, 30), easy: p.easy.slice(0, 30) }));
  const seen = new Set<string>();
  const uniq = simplify.filter((p) => !seen.has(p.word) && !!seen.add(p.word)).slice(0, 60);
  if (uniq.length) out.simplify = uniq;
  const keep = [...new Set((Array.isArray(r.keep) ? r.keep : []).map((w) => str(w, 30)).filter(Boolean))].slice(0, 60);
  if (keep.length) out.keep = keep;
  return Object.keys(out).length ? out : undefined;
}

/** 화면 입력을 저장할 프로필로 정리해요 (모르는 값은 버려요) */
export function cleanVoice(raw: Partial<VoiceProfile> & Record<string, unknown>): VoiceProfile {
  const style = STYLE_KEYS.includes(raw.style as VoiceStyle) ? (raw.style as VoiceStyle) : "";
  const part = (p: unknown) => {
    const x = (p ?? {}) as { style?: string; level?: unknown };
    const out: { style?: VoiceStyle; level?: number } = {};
    if (STYLE_KEYS.includes(x.style as VoiceStyle)) out.style = x.style as VoiceStyle;
    if (x.level !== undefined && x.level !== "" && x.level !== null) out.level = clampLevel(x.level);
    return out;
  };
  const tones = Object.keys(TONES);
  const map: Record<string, string> = {};
  for (const [m, t] of Object.entries((raw.artTone?.map ?? {}) as Record<string, string>)) {
    if (m in MOODS && (tones.includes(t) || t === "none")) map[m] = t;
  }
  return {
    style,
    level: clampLevel(raw.level),
    sample: str(raw.sample, 2000),
    parts: { dialogue: part(raw.parts?.dialogue), narration: part(raw.parts?.narration), sfx: part(raw.parts?.sfx) },
    vocab: cleanVocab(raw.vocab),
    artTone: { on: !!raw.artTone?.on, map },
    speech: (raw.speech ?? [])
      .map((c) => ({
        name: str(c?.name, 40),
        politeness: (["formal", "casual", "mixed"].includes(c?.politeness) ? c.politeness : "") as SpeechCard["politeness"],
        dialect: str(c?.dialect, 40),
        archaic: !!c?.archaic,
        tics: str(c?.tics, 80),
        sample: str(c?.sample, 160),
      }))
      .filter((c) => c.name)
      .slice(0, 12),
    glossary: (raw.glossary ?? [])
      .map((g) => ({ term: str(g?.term, 30), meaning: str(g?.meaning, 160) }))
      .filter((g) => g.term && g.meaning)
      .slice(0, GLOSSARY_MAX),
    glossaryAutoSeen: (Array.isArray(raw.glossaryAutoSeen) ? raw.glossaryAutoSeen : [])
      .map((t) => str(t, 30))
      .filter(Boolean)
      .slice(-300),
  };
}
