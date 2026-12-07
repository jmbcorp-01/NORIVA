import "server-only";
import { inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { creemConfigured } from "@/lib/creem";
import { cleanStoreUrl, resolveWebPayMode, WEB_PAY_KEYS, type WebPaySettings } from "@/lib/web-pay-mode-rules";

export * from "@/lib/web-pay-mode-rules";

/** 대표가 '판매 관리 > 웹 결제'에서 정한 값 (studio_settings). 값이 없으면 앱으로 안내해요 */
export async function webPaySettings(): Promise<WebPaySettings & { saved: string | null }> {
  const rows = await db
    .select({ k: schema.studioSettings.key, v: schema.studioSettings.value })
    .from(schema.studioSettings)
    .where(inArray(schema.studioSettings.key, Object.values(WEB_PAY_KEYS)));
  const got = new Map(rows.map((r) => [r.k, r.v]));
  const saved = got.get(WEB_PAY_KEYS.mode) ?? null;
  return {
    saved,
    mode: resolveWebPayMode(saved, creemConfigured()),
    iosUrl: cleanStoreUrl(got.get(WEB_PAY_KEYS.ios)),
    androidUrl: cleanStoreUrl(got.get(WEB_PAY_KEYS.android)),
  };
}

export async function setWebPaySettings(v: { mode: "creem" | "app"; iosUrl: string; androidUrl: string }): Promise<void> {
  const values: [string, string][] = [
    [WEB_PAY_KEYS.mode, v.mode],
    [WEB_PAY_KEYS.ios, cleanStoreUrl(v.iosUrl)],
    [WEB_PAY_KEYS.android, cleanStoreUrl(v.androidUrl)],
  ];
  for (const [key, value] of values) {
    await db
      .insert(schema.studioSettings)
      .values({ key, value })
      .onConflictDoUpdate({ target: schema.studioSettings.key, set: { value, updatedAt: new Date() } });
  }
}
