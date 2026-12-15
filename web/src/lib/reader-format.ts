/**
 * 독자 화면의 웹툰 | 웹소설 탭.
 * 지금은 웹소설을 먼저 보여요(2026-12-01 대표 결정: 웹툰 엔진을 더 다듬는 동안 웹소설을 먼저 많이 발행).
 * 웹툰을 앞으로 되돌리려면 DEFAULT_FORMAT만 "webtoon"으로 바꾸면 돼요.
 */
export type ReaderFormat = "webtoon" | "novel";

export const DEFAULT_FORMAT: ReaderFormat = "novel";

/** 탭에 보이는 순서: 기본 형식이 먼저 */
export const FORMAT_ORDER: readonly ReaderFormat[] = DEFAULT_FORMAT === "novel" ? ["novel", "webtoon"] : ["webtoon", "novel"];

/**
 * 독자 화면에 보일 형식. 웹툰은 대표가 스튜디오 > 판매 관리 > '독자 화면에 웹툰 보이기'를 켰을 때만 보여요
 * (2026-12-15 대표 결정: 웹소설을 먼저 늘려 출시하고, 웹툰은 작화를 다듬고 작품을 모아 따로 열어요).
 */
export function readerFormats(webtoonOn: boolean): readonly ReaderFormat[] {
  return webtoonOn ? FORMAT_ORDER : FORMAT_ORDER.filter((f) => f !== "webtoon");
}

/**
 * 주소의 ?f= 값을 형식으로. 없거나 모르는 값이면 기본 형식이에요 (예전 링크 ?f=novel도 그대로 돼요).
 * 보이는 형식(formats)에 없는 값이면 보이는 첫 형식으로 바꿔요 (웹툰을 숨기면 ?f=webtoon도 웹소설로).
 */
export function parseFormat(f: string | undefined, formats: readonly ReaderFormat[] = FORMAT_ORDER): ReaderFormat {
  const want: ReaderFormat = f === "novel" || f === "webtoon" ? f : DEFAULT_FORMAT;
  return formats.includes(want) ? want : (formats[0] ?? DEFAULT_FORMAT);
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
