/**
 * 독자 화면의 웹툰 | 웹소설 탭.
 * 지금은 웹소설을 먼저 보여요(2026-12-01 대표 결정: 웹툰 엔진을 더 다듬는 동안 웹소설을 먼저 많이 발행).
 * 웹툰을 앞으로 되돌리려면 DEFAULT_FORMAT만 "webtoon"으로 바꾸면 돼요.
 */
export type ReaderFormat = "webtoon" | "novel";

export const DEFAULT_FORMAT: ReaderFormat = "novel";

/** 탭에 보이는 순서: 기본 형식이 먼저 */
export const FORMAT_ORDER: readonly ReaderFormat[] = DEFAULT_FORMAT === "novel" ? ["novel", "webtoon"] : ["webtoon", "novel"];

/** 주소의 ?f= 값을 형식으로. 없거나 모르는 값이면 기본 형식이에요 (예전 링크 ?f=novel도 그대로 돼요). */
export function parseFormat(f: string | undefined): ReaderFormat {
  return f === "novel" || f === "webtoon" ? f : DEFAULT_FORMAT;
}

/** 주소에 넣을 ?f= 값. 기본 형식이면 넣지 않아요. */
export function formatParam(format: ReaderFormat): string | undefined {
  return format === DEFAULT_FORMAT ? undefined : format;
}

/** 탐색 주소에 형식을 붙여요 (기본 형식이면 그대로) */
export function withFormat(href: string, format: ReaderFormat): string {
  const fp = formatParam(format);
  return fp ? `${href}${href.includes("?") ? "&" : "?"}f=${fp}` : href;
}
