import "server-only";
import { inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { fetchCreemProduct, offerFromProduct, type PassOffer } from "@/lib/creem";

/**
 * 웹 패스 가격·무료 체험 일수. Creem 대시보드의 패스 상품에서 직접 읽어서, Creem에서 바꾸면 사이트도 따라 바뀌어요 (10분마다 다시 읽어요).
 * Creem에서 못 읽은 값은 판매 관리 > 웹 결제의 예비 값(studio_settings)을 써요.
 */
export const PASS_OFFER_KEYS = { usd: "web_pass_usd", trialDays: "web_pass_trial_days" } as const;
const DEFAULT: PassOffer = { usd: "9.99", trialDays: 3 };
const TTL_MS = 10 * 60 * 1000;

let cache: { at: number; productId: string; live: { usd: string | null; trialDays: number | null } } | null = null;

export async function savedPassOffer(): Promise<PassOffer> {
  const rows = await db
    .select({ k: schema.studioSettings.key, v: schema.studioSettings.value })
    .from(schema.studioSettings)
    .where(inArray(schema.studioSettings.key, Object.values(PASS_OFFER_KEYS)));
  const got = new Map(rows.map((r) => [r.k, r.v]));
  const usd = got.get(PASS_OFFER_KEYS.usd);
  const days = Number.parseInt(got.get(PASS_OFFER_KEYS.trialDays) ?? "", 10);
  return { usd: usd && /^\d{1,4}\.\d{2}$/.test(usd) ? usd : DEFAULT.usd, trialDays: Number.isFinite(days) && days >= 0 ? days : DEFAULT.trialDays };
}

/** Creem에서 읽은 값 (못 읽으면 각 항목 null) */
export async function livePassOffer(): Promise<{ usd: string | null; trialDays: number | null }> {
  const productId = process.env.CREEM_PRODUCT_ID ?? "";
  if (cache && cache.productId === productId && Date.now() - cache.at < TTL_MS) return cache.live;
  const live = offerFromProduct(await fetchCreemProduct(productId));
  // 못 읽었으면 1분 뒤 다시 시도해요
  cache = { at: live.usd ? Date.now() : Date.now() - TTL_MS + 60_000, productId, live };
  return live;
}

export async function webPassOffer(): Promise<PassOffer & { fromCreem: { usd: boolean; trialDays: boolean } }> {
  const [saved, live] = await Promise.all([savedPassOffer(), livePassOffer()]);
  return {
    usd: live.usd ?? saved.usd,
    trialDays: live.trialDays ?? saved.trialDays,
    fromCreem: { usd: live.usd !== null, trialDays: live.trialDays !== null },
  };
}
