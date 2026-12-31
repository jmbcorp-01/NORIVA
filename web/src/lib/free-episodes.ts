/**
 * 무료 회차 (처음 N화 무료). 값은 작품마다 '판매 관리'에서 정하고(series.free_episodes),
 * 새 작품의 기본값은 같은 화면의 '새 작품 기본값'에서 정해요 (lib/sale-defaults.ts).
 * 회차 잠금(access-rules), 상세 페이지 안내, 예고편 끝 화면이 모두 이 값 하나를 읽어요.
 * DB를 읽지 않는 순수 함수라 작업기(worker promo.free_cta)와 똑같이 맞춰 둬요.
 */
import type { PromoText } from "@/db/schema";

export type FreeSale = { paid: boolean; freeEpisodes: number; isDummy?: boolean };

/** 예고편 끝 화면 글씨(cta)와 끝에 읽을 말(ctaVoice). worker/noriva_worker/promo.py free_cta와 같아요 */
export function freeCta(s: FreeSale): { cta: PromoText; ctaVoice: PromoText } {
  const n = Math.max(0, Math.floor(s.freeEpisodes || 0));
  if (s.isDummy || !s.paid) return { cta: { en: "Read it FREE", ko: "무료로 보기" }, ctaVoice: { en: "Read it free on NORIVA.", ko: "노리바에서 무료로 만나요." } };
  if (n === 0) return { cta: { en: "Now on NORIVA", ko: "지금 노리바에서" }, ctaVoice: { en: "Read it now on NORIVA.", ko: "지금 노리바에서 만나요." } };
  if (n === 1) return { cta: { en: "Episode 1 FREE", ko: "1화 무료" }, ctaVoice: { en: "Read episode one free.", ko: "1화는 무료로 읽어요." } };
  return { cta: { en: `Episodes 1–${n} FREE`, ko: `1~${n}화 무료` }, ctaVoice: { en: `The first ${n} episodes are free.`, ko: `${n}화까지 무료로 읽어요.` } };
}

/** 독자 상세 페이지에 보일 무료 회차 수. 유료 작품에서 1화 이상일 때만 (오픈 베타·샘플은 다른 안내가 있어요) */
export function freeEpisodesShown(s: FreeSale, episodeCount: number): number {
  if (s.isDummy || !s.paid) return 0;
  return Math.max(0, Math.min(Math.floor(s.freeEpisodes || 0), episodeCount));
}

/** 무료 회차를 next로 바꾸면 새로 잠기는 공개 회차 번호 (무료 작품이면 잠기는 게 없어요) */
export function newlyLocked(s: { paid: boolean; free: number; isDummy?: boolean }, next: number, published: number[]): number[] {
  if (!s.paid || s.isDummy) return [];
  return published.filter((n) => n > next && n <= s.free).sort((a, b) => a - b);
}
