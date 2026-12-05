import "server-only";
import { inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { saleDefaults } from "@/lib/novel-text";

/**
 * 새 작품의 기본 무료 회차 수. 대표가 '판매 관리 > 새 작품 기본값'에서 정하고(studio_settings), 값이 없으면 정책표 기본값
 * (웹툰 3화, 웹소설 10화, lib/novel-text.ts)을 써요. 새 작품을 만들 때 이 값이 그 작품의 무료 회차(series.free_episodes)로 들어가요.
 */
export type SaleFormat = "webtoon" | "novel";
const KEY: Record<SaleFormat, string> = { webtoon: "sale_free_webtoon", novel: "sale_free_novel" };

export const parseFree = (v: string | null | undefined, fallback: number) => {
  const n = Number(v);
  return v != null && v !== "" && Number.isInteger(n) && n >= 0 && n <= 999 ? n : fallback;
};

export async function defaultFreeEpisodes(): Promise<Record<SaleFormat, number>> {
  const rows = await db
    .select({ k: schema.studioSettings.key, v: schema.studioSettings.value })
    .from(schema.studioSettings)
    .where(inArray(schema.studioSettings.key, Object.values(KEY)));
  const got = new Map(rows.map((r) => [r.k, r.v]));
  return {
    webtoon: parseFree(got.get(KEY.webtoon), saleDefaults("webtoon").freeEpisodes),
    novel: parseFree(got.get(KEY.novel), saleDefaults("novel").freeEpisodes),
  };
}

export async function setDefaultFreeEpisodes(v: Record<SaleFormat, number>): Promise<void> {
  for (const f of ["webtoon", "novel"] as const) {
    const value = String(v[f]);
    await db
      .insert(schema.studioSettings)
      .values({ key: KEY[f], value })
      .onConflictDoUpdate({ target: schema.studioSettings.key, set: { value, updatedAt: new Date() } });
  }
}
