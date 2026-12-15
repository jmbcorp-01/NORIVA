import "server-only";
import { cache } from "react";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { readerFormats, type ReaderFormat } from "@/lib/reader-format";

/**
 * 독자 화면에 웹툰을 보일지 (studio_settings 'reader_webtoon'이 'on'일 때만).
 * 기본은 숨김이에요: 웹소설로 먼저 출시하고, 웹툰은 작화를 다듬고 작품을 모은 뒤 대표가 켜요.
 * 숨기면 웹툰 탭, 홈·탐색·검색·서재·사이트맵의 웹툰 작품, 웹툰 작품·회차 주소가 독자에게 보이지 않아요.
 * 스튜디오에서 웹툰을 만들고 발행하는 일은 그대로 돼요.
 */
export const READER_WEBTOON_KEY = "reader_webtoon";

/** 한 요청 안에서는 한 번만 읽어요 (listSeries·getSeries가 여러 번 불려도) */
export const webtoonOnReader = cache(async (): Promise<boolean> => {
  const [r] = await db.select({ v: schema.studioSettings.value }).from(schema.studioSettings).where(eq(schema.studioSettings.key, READER_WEBTOON_KEY));
  return r?.v === "on";
});

export async function visibleFormats(): Promise<readonly ReaderFormat[]> {
  return readerFormats(await webtoonOnReader());
}

export async function setWebtoonOnReader(on: boolean): Promise<void> {
  const value = on ? "on" : "off";
  await db
    .insert(schema.studioSettings)
    .values({ key: READER_WEBTOON_KEY, value })
    .onConflictDoUpdate({ target: schema.studioSettings.key, set: { value, updatedAt: new Date() } });
}
