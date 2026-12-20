import type { PublishedPanel } from "@/db/schema";
import { diffParagraphLists, type ParaDiff } from "./text-diff";

export const LOCALES = ["ko", "en"] as const;
export type Locale = (typeof LOCALES)[number];

type LetteredBubble = {
  shape: PublishedPanel["bubbles"][number]["shape"];
  text: { ko: string; en: string };
  box: { x: number; y: number; w: number; h: number };
  tail: { x: number; y: number } | null;
};
type LetteredPanel = {
  index: number;
  image: string;
  gap_before?: string;
  join?: { overlap?: number; margin?: number };
  effect?: string;
  bubbles: LetteredBubble[];
  sfx: { text: { ko: string; en: string }; x: number; y: number; size: number; angle: number } | null;
  /** 화면낭독기용 장면 설명. ⑦ 작화 준비에서 한국어로, 말풍선 단계에서 영어로 써요 (예전 결과에는 없어요) */
  alt?: { ko?: string; en?: string };
};

export class PublishError extends Error {}

/** 이어지는 컷 정보가 말이 되는 값일 때만 써요 (겹침이 너무 크면 앞 컷을 가려요). */
export function toJoin(j: LetteredPanel["join"]): PublishedPanel["join"] | undefined {
  const overlap = Number(j?.overlap);
  const margin = Number(j?.margin);
  if (!(overlap > 0 && overlap <= 0.5 && margin > 0 && margin <= 100)) return undefined;
  return { overlap, margin };
}

/** 이어지는 컷을 앞 컷 아래 끝에 겹쳐 놓는 스타일: 위로 당기고, 겹치는 띠는 위에서부터 서서히 보이게 섞어요. */
export function joinStyles(join: PublishedPanel["join"] | undefined) {
  if (!join) return { figure: undefined, img: undefined };
  const fade = `linear-gradient(to bottom, transparent 0%, #000 ${Math.round(join.overlap * 1000) / 10}%)`;
  return {
    figure: { marginTop: `-${join.margin}%` },
    img: { WebkitMaskImage: fade, maskImage: fade },
  };
}

/**
 * 컷 그림의 대체텍스트: 장면 설명 + 효과음. 말풍선 글은 그림 위 글자로 따로 읽히니 넣지 않아요.
 * 둘 다 없으면 빈 문자열(꾸밈 그림 취급)이에요.
 */
export function panelAlt(p: Pick<PublishedPanel, "alt" | "sfx">, locale: Locale): string {
  const parts = [(p.alt ?? "").trim()];
  const sfx = p.sfx?.text.trim();
  if (sfx) parts.push(locale === "en" ? `Sound effect: ${sfx}` : `효과음: ${sfx}`);
  return parts.filter(Boolean).join(" ");
}

const GAPS = ["none", "normal", "long"] as const;

/** 검수를 통과한 말풍선 결과를 언어 하나의 독자용 공개본으로 바꿔요. 빈 번역이 있으면 공개하지 않아요. */
export function toPublishedPanels(body: Record<string, unknown>, locale: Locale): PublishedPanel[] {
  if (body.kind !== "lettered" || !Array.isArray(body.panels)) throw new PublishError("말풍선 결과가 아니에요");
  const panels = body.panels as LetteredPanel[];
  if (panels.length === 0) throw new PublishError("컷이 없어요");
  return panels.map((p) => {
    if (!p.image) throw new PublishError(`${p.index}컷에 그림이 없어요`);
    const bubbles = p.bubbles.map((b) => {
      const text = (b.text[locale] ?? "").trim();
      if (!text) throw new PublishError(`${p.index}컷에 ${locale === "en" ? "영어" : "한국어"} 대사가 비어 있어요`);
      return { shape: b.shape, text, box: b.box, tail: b.tail };
    });
    const sfxText = p.sfx ? (p.sfx.text[locale] || p.sfx.text.ko).trim() : "";
    const join = toJoin(p.join);
    // 영어판에 영어 설명이 없으면 한국어를 쓰지 않고 비워 둬요 (영어 화면에서 한국어를 읽으면 안 돼요)
    const alt = (p.alt?.[locale] ?? "").trim();
    return {
      index: p.index,
      image: p.image,
      gapBefore: join ? "none" : (GAPS as readonly string[]).includes(p.gap_before ?? "") ? (p.gap_before as PublishedPanel["gapBefore"]) : "normal",
      ...(join ? { join } : {}),
      ...(p.effect === "focus" || p.effect === "speed" || p.effect === "flash" ? { effect: p.effect } : {}),
      bubbles,
      sfx: p.sfx && sfxText ? { text: sfxText, x: p.sfx.x, y: p.sfx.y, size: p.sfx.size, angle: p.sfx.angle } : null,
      ...(alt ? { alt } : {}),
    };
  });
}

/**
 * 공개 시각 정하기. 이미 공개(또는 예약)한 회차의 공개본을 다시 만들 때(오타·어려운 말 고친 뒤)는
 * 원래 공개 시각을 그대로 둬요. 지금으로 바꾸면 회차 날짜가 오늘이 되고 작품이 '최근 업데이트' 맨 위로 올라가요.
 * 시각을 직접 적으면 그 시각을 써요.
 */
export function publishTime(
  current: { status: string; publishAt: Date | null },
  requested: Date | undefined,
  now: Date,
): { when: Date; republish: boolean } {
  if (requested) return { when: requested, republish: false };
  const live = current.status === "published" || current.status === "scheduled";
  if (live && current.publishAt) return { when: current.publishAt, republish: true };
  return { when: now, republish: false };
}

/* ─── 공개본 수정 이력: 독자가 보는 글이 무엇이 바뀌었는지 ─── */

/** 독자가 보는 글을 줄 목록으로 (웹소설: 문단, 웹툰: 컷마다 말풍선·효과음). 고치기 전후를 비교하려고 제작 원장에 남겨요. */
export type PublicSnapshot = { ko: string[]; en?: string[] };

const oneLine = (s: string) => s.replace(/\s*\n\s*/g, " ").trim();

export function panelLines(panels: PublishedPanel[]): string[] {
  const out: string[] = [];
  for (const p of panels) {
    for (const b of p.bubbles) if (oneLine(b.text)) out.push(`${p.index}컷: ${oneLine(b.text)}`);
    if (p.sfx && oneLine(p.sfx.text)) out.push(`${p.index}컷 효과음: ${oneLine(p.sfx.text)}`);
  }
  return out;
}

export function isPublicSnapshot(v: unknown): v is PublicSnapshot {
  const o = v as PublicSnapshot | null;
  return !!o && Array.isArray(o.ko) && (o.en === undefined || Array.isArray(o.en));
}

export type SnapshotChange = { locale: Locale; diff: ParaDiff[]; changed: number };

/** 전후 공개본에서 바뀐 줄만 골라요. 바뀐 것이 없는 언어는 빼요. */
export function snapshotChanges(before: PublicSnapshot, after: PublicSnapshot): SnapshotChange[] {
  const out: SnapshotChange[] = [];
  for (const locale of LOCALES) {
    const a = (before[locale] ?? []).map(oneLine);
    const b = (after[locale] ?? []).map(oneLine);
    if (a.join("\n") === b.join("\n")) continue;
    const diff = diffParagraphLists(a, b).filter((d) => d.kind !== "same");
    if (diff.length) out.push({ locale, diff, changed: diff.length });
  }
  return out;
}
