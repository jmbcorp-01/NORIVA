import "server-only";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { enqueueJob } from "./queue";
import { PROMO_JOB_TYPES, publishedVideo } from "./promo";

export type PromoRow = typeof schema.promoVideos.$inferSelect;

export async function latestPromo(seriesId: string): Promise<PromoRow | null> {
  const [p] = await db
    .select()
    .from(schema.promoVideos)
    .where(eq(schema.promoVideos.seriesId, seriesId))
    .orderBy(desc(schema.promoVideos.createdAt))
    .limit(1);
  return p ?? null;
}

/** 이 작품의 홍보 영상 작업 중 대기·실행 중인 것 */
export async function activePromoJob(seriesId: string) {
  const [j] = await db
    .select()
    .from(schema.jobs)
    .where(
      and(
        eq(schema.jobs.seriesId, seriesId),
        inArray(schema.jobs.type, [...PROMO_JOB_TYPES]),
        inArray(schema.jobs.status, ["queued", "running"]),
      ),
    )
    .orderBy(desc(schema.jobs.createdAt))
    .limit(1);
  return j ?? null;
}

export async function lastPromoJob(seriesId: string) {
  const [j] = await db
    .select()
    .from(schema.jobs)
    .where(and(eq(schema.jobs.seriesId, seriesId), inArray(schema.jobs.type, [...PROMO_JOB_TYPES])))
    .orderBy(desc(schema.jobs.createdAt))
    .limit(1);
  return j ?? null;
}

/**
 * 표지가 처음 정해지면 홍보 영상 컷 그리기를 자동으로 한 번 시작해요 (작품마다 한 번).
 * 컷(정지 그림)까지만 자동이에요. 비싼 영상은 대표가 컷을 고르고 예상 비용을 본 뒤 눌러야 만들어요.
 * PROMO_AUTO=off이면 자동으로 시작하지 않아요. 실패해도 표지 저장은 그대로 끝나요.
 */
export async function maybeStartPromo(seriesId: string): Promise<boolean> {
  if (process.env.PROMO_AUTO === "off") return false;
  try {
    const [s] = await db.select({ coverUrl: schema.series.coverUrl }).from(schema.series).where(eq(schema.series.id, seriesId));
    if (!s?.coverUrl) return false;
    if (await latestPromo(seriesId)) return false;
    const [concept] = await db
      .select({ id: schema.artifacts.id })
      .from(schema.artifacts)
      .where(
        and(
          eq(schema.artifacts.seriesId, seriesId),
          eq(schema.artifacts.stage, "concept"),
          inArray(schema.artifacts.status, ["approved", "edited"]),
        ),
      )
      .limit(1);
    if (!concept) return false;
    const [p] = await db
      .insert(schema.promoVideos)
      .values({ seriesId, coverKey: s.coverUrl, status: "drafting" })
      .returning({ id: schema.promoVideos.id });
    await enqueueJob({ type: "promo_shots", seriesId, payload: { promoId: p.id } });
    return true;
  } catch (e) {
    console.error("홍보 영상 자동 시작 실패", e);
    return false;
  }
}

/** 독자 화면: 대표가 승인한 예고편 (독자 언어, 없으면 영어판). 없으면 null */
export async function publishedPromo(seriesId: string, locale: string) {
  const rows = await db
    .select({ state: schema.promoVideos.state })
    .from(schema.promoVideos)
    .where(eq(schema.promoVideos.seriesId, seriesId))
    .orderBy(desc(schema.promoVideos.createdAt))
    .limit(3);
  for (const r of rows) {
    const v = publishedVideo(r.state, locale);
    if (v) return v;
  }
  return null;
}
