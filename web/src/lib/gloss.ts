import type { SeriesBrief } from "@/db/schema";
import { GLOSSARY_MAX, glossaryFor, LEXICON, voiceOf, type GlossEntry, type Vocab } from "./voice";

/**
 * 작품 단어 풀이 편집 규칙 (DB를 읽지 않는 순수 함수).
 * - 추가·수정한 풀이는 작품 용어 풀이에 들어가고 기본 사전보다 먼저 쓰여요.
 * - 지운 풀이는 숨김 목록에 남아요. 기본 사전 말도 이 작품에서는 안 보이고, 되돌릴 수 있어요.
 */
type Term = { term: string; meaning: string };

const clean = (v: unknown, max: number) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);
const terms = (raw: unknown): Term[] =>
  (Array.isArray(raw) ? raw : [])
    .filter((g): g is Term => !!g && typeof g === "object")
    .map((g) => ({ term: clean(g.term, 30), meaning: clean(g.meaning, 160) }))
    .filter((g) => g.term);

/** 독자 화면이 쓰는 작품 풀이와 숨긴 말 */
export function seriesGloss(brief: SeriesBrief | null | undefined): { glossary: Term[]; glossHidden: string[] } {
  return { glossary: terms(voiceOf(brief)?.glossary ?? brief?.glossary), glossHidden: terms(brief?.glossHidden).map((h) => h.term) };
}

export type GlossEdit = { op: "save"; term: string; meaning: string } | { op: "hide"; term: string } | { op: "restore"; term: string };
export class GlossError extends Error {}

/** 편집 한 번을 반영한 새 brief. 다른 설정은 건드리지 않아요 */
export function applyGlossEdit(brief: SeriesBrief, e: GlossEdit): SeriesBrief {
  const term = clean(e.term, 30);
  const list = seriesGloss(brief).glossary;
  const hidden = terms(brief.glossHidden);
  const mine = list.find((g) => g.term === term);
  const inLexicon = LEXICON.some((w) => w.word === term);
  let nextList = list;
  let nextHidden = hidden;
  if (!term) throw new GlossError("단어를 적어 주세요");
  if (e.op === "save") {
    const meaning = clean(e.meaning, 160);
    if (!meaning) throw new GlossError("뜻을 적어 주세요. 풀이를 없애려면 '지우기'를 눌러 주세요");
    if (term.length < 2) throw new GlossError("한 글자 단어는 다른 말과 헷갈려서 넣을 수 없어요");
    if (!mine && list.length >= GLOSSARY_MAX) throw new GlossError(`작품 하나에 풀이는 ${GLOSSARY_MAX}개까지 넣을 수 있어요`);
    nextList = mine ? list.map((g) => (g.term === term ? { term, meaning } : g)) : [...list, { term, meaning }];
    nextHidden = hidden.filter((h) => h.term !== term);
  } else if (e.op === "hide") {
    if (!mine && !inLexicon) return brief;
    nextList = list.filter((g) => g.term !== term);
    nextHidden = [...hidden.filter((h) => h.term !== term), { term, meaning: mine?.meaning ?? "" }];
  } else {
    const h = hidden.find((x) => x.term === term);
    if (!h) return brief;
    nextHidden = hidden.filter((x) => x.term !== term);
    if (h.meaning && !mine) nextList = [...list, h];
  }
  return {
    ...brief,
    glossHidden: nextHidden,
    ...(brief.voice && typeof brief.voice === "object" ? { voice: { ...brief.voice, glossary: nextList } } : { glossary: nextList }),
  };
}

export type GlossRow = GlossEntry & { source: "series" | "lexicon"; around: string };

/** 회차 화면 목록: 이 글에서 독자에게 뜨는 풀이와, 그 말이 처음 나오는 자리 */
export function glossRows(text: string, brief: SeriesBrief, vocab: Vocab | null): GlossRow[] {
  const { glossary, glossHidden } = seriesGloss(brief);
  const mine = new Set(glossary.map((g) => g.term));
  return glossaryFor(text, glossary, vocab, glossHidden)
    .map((g) => {
      const at = text.search(new RegExp(`(?<![가-힣])${g.key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
      const i = at < 0 ? text.indexOf(g.key) : at;
      const around = text.slice(Math.max(0, i - 14), i + g.key.length + 14).replace(/\s+/g, " ").trim();
      return { ...g, source: mine.has(g.term) ? ("series" as const) : ("lexicon" as const), around, i };
    })
    .sort((a, b) => a.i - b.i)
    .map(({ i: _i, ...g }) => g);
}
