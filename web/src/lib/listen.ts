// 웹소설 듣기 (안경·이어폰으로 듣기). DB를 읽지 않는 순수 함수예요.
// 소리는 기기 목소리(휴대폰·브라우저의 읽어 주기)로 내서 돈이 들지 않아요. AI 성우 목소리는 아직 쓰지 않아요.
import type { Access } from "./access-rules";
import type { Locale } from "./i18n";
import { SCENE_BREAK } from "./novel-text";

/** 읽어 줄 한 덩어리. para는 뷰어 문단 번호(data-panel, 1부터)이고, 0은 회차 제목 안내예요 */
export type ListenItem = { text: string; para: number };

/** 한 번에 읽는 최대 글자 수. 길면 멈춤·넘기기가 둔해지고, 짧으면 문장 사이가 자주 끊겨요 */
export const MAX_CHUNK = 220;

const SENTENCE = /(?<=[.!?…。]["'”’」』)]*)\s+/;

/** 문단을 문장 단위로 나누고, 짧은 문장은 MAX_CHUNK까지 붙여요. 아주 긴 문장은 쉼표·띄어쓰기에서 잘라요 */
export function splitForSpeech(paragraph: string, max = MAX_CHUNK): string[] {
  const text = paragraph.replace(/\s+/g, " ").trim();
  if (!text) return [];
  const pieces: string[] = [];
  for (const s of text.split(SENTENCE)) {
    if (s.length <= max) pieces.push(s);
    else pieces.push(...hardSplit(s, max));
  }
  const out: string[] = [];
  for (const p of pieces) {
    const last = out[out.length - 1];
    if (last !== undefined && last.length + 1 + p.length <= max) out[out.length - 1] = `${last} ${p}`;
    else out.push(p);
  }
  return out;
}

function hardSplit(s: string, max: number): string[] {
  const out: string[] = [];
  let rest = s;
  while (rest.length > max) {
    const window = rest.slice(0, max);
    let cut = Math.max(window.lastIndexOf(", "), window.lastIndexOf("，"));
    if (cut < max / 3) cut = window.lastIndexOf(" ");
    if (cut < max / 3) cut = max - 1;
    out.push(rest.slice(0, cut + 1).trim());
    rest = rest.slice(cut + 1).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/** 회차 글을 읽어 줄 순서대로 나눠요. 맨 앞에 "12화. 제목." 안내를 넣고, 장면 바꿈 표시는 읽지 않아요 */
export function listenItems(paragraphs: string[], heading: string): ListenItem[] {
  const items: ListenItem[] = [];
  if (heading.trim()) items.push({ text: heading.trim(), para: 0 });
  paragraphs.forEach((p, i) => {
    if (p === SCENE_BREAK || !p.trim()) return; // 장면 바꿈과 빈 줄은 읽지 않아요
    for (const text of splitForSpeech(p)) items.push({ text, para: i + 1 });
  });
  return items;
}

/** 이 문단부터 듣기: 그 문단의 첫 덩어리 위치. 없으면 처음(0) */
export function itemIndexForPara(items: ListenItem[], para: number): number {
  if (para <= 1) return 0;
  const i = items.findIndex((it) => it.para >= para);
  return i < 0 ? 0 : i;
}

/** 회차를 다 들은 뒤 할 일 */
export type ListenNext = { kind: "continue"; ep: number } | { kind: "locked"; ep: number; price: number } | { kind: "end" };

/** 다음 회차를 이어 들을 수 있는지: 무료·소장·패스면 이어 듣고, 잠겨 있으면 값을 알려 줘요 */
export function listenNextFrom(next: number | null, access: Access | null): ListenNext {
  if (next === null) return { kind: "end" };
  if (access && access.kind !== "locked") return { kind: "continue", ep: next };
  return { kind: "locked", ep: next, price: access?.kind === "locked" && !access.rental ? access.price : 0 };
}

/** 회차 안내 말 ("12화. 상여 소리.") */
export function episodeHeading(locale: Locale, number: number, title: string): string {
  const no = locale === "ko" ? `${number}화` : `Episode ${number}`;
  return title.trim() ? `${no}. ${title.trim()}.` : `${no}.`;
}

/**
 * 회차가 끝났을 때 소리로 알려 줄 말. 이어 듣기면 말없이 다음 화로 넘어가요.
 * 등불이 필요한 회차는 소리나 안경으로 열지 않고 휴대폰 화면에서 열게 해요 (결제는 화면에서만).
 */
export function endNotice(next: ListenNext, locale: Locale): string | null {
  if (next.kind === "continue") return null;
  if (next.kind === "end") return locale === "ko" ? "마지막 회차까지 들었어요. 새 회차가 나오면 알려 드릴게요." : "You're all caught up. We'll let you know when a new episode is out.";
  if (locale === "ko") return next.price > 0 ? `다음 ${next.ep}화는 등불 ${next.price}개가 있어야 열려요. 휴대폰 화면에서 열어 주세요.` : `다음 ${next.ep}화는 휴대폰 화면에서 열어 주세요.`;
  return next.price > 0
    ? `Episode ${next.ep} needs ${next.price} lantern${next.price === 1 ? "" : "s"}. Please open it on your phone screen.`
    : `Please open episode ${next.ep} on your phone screen.`;
}

/** 읽는 속도 고르기 (누를 때마다 다음 값) */
export const RATES = [0.8, 1, 1.2, 1.5, 2] as const;
export function nextRate(rate: number): number {
  const i = RATES.findIndex((r) => r >= rate - 0.001);
  return RATES[(i + 1) % RATES.length] ?? 1;
}
export function clampRate(rate: unknown): number {
  const n = typeof rate === "number" && Number.isFinite(rate) ? rate : 1;
  return Math.min(2, Math.max(0.5, n));
}

/** 이 기기의 듣기 설정 (localStorage) */
export type ListenPrefs = { rate: number; autoNext: boolean };
export const LISTEN_PREFS_KEY = "noriva_listen";
export function parseListenPrefs(raw: string | null | undefined): ListenPrefs {
  try {
    const j = raw ? (JSON.parse(raw) as Partial<ListenPrefs>) : {};
    return { rate: clampRate(j.rate), autoNext: j.autoNext !== false };
  } catch {
    return { rate: 1, autoNext: true };
  }
}

/** 기기 목소리에 넘길 언어 표기 */
export const speechLang = (locale: Locale) => (locale === "ko" ? "ko-KR" : "en-US");
