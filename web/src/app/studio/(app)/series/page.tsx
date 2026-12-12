import { cookies } from "next/headers";
import { count, desc, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { mediaUrl } from "@/lib/media";
import { Empty, LinkButton, PageHeader } from "@/components/ui";
import { AGE_RATING, TAGS } from "@/lib/labels";
import { isSeriesStage, seriesStagesShown, OPTIONAL_STAGES, type SeriesFormat, type Stage } from "@/lib/pipeline";
import { parseQuery, VIEW_COOKIE, type ListStatus, type SeriesListItem } from "@/lib/series-list";
import { SeriesBrowser } from "./series-browser";

const TAG_KO: Record<string, string> = Object.fromEntries(TAGS.map((t) => [t.key, t.ko]));

/** 작품마다 단계별 가장 최근 결과물의 상태 (작품 단계 + 모든 회차 단계) */
async function latestStatuses() {
  const r = await db.execute<{ series_id: string; episode_id: string | null; stage: string; status: string }>(sql`
    SELECT DISTINCT ON (series_id, episode_id, stage) series_id, episode_id, stage, status
    FROM artifacts
    ORDER BY series_id, episode_id, stage, created_at DESC
  `);
  return r.rows;
}

async function episodeStats() {
  const r = await db.execute<{ series_id: string; published: number; next_at: Date | string | null }>(sql`
    SELECT series_id,
      count(*) FILTER (WHERE status = 'published')::int AS published,
      min(publish_at) FILTER (WHERE status = 'scheduled' AND publish_at > now()) AS next_at
    FROM episodes GROUP BY series_id
  `);
  return new Map(r.rows.map((x) => [x.series_id, x]));
}

/** 작품의 마지막 작업 시각: 작품 정보를 고친 때와 결과물이 바뀐 때 중 늦은 쪽 */
async function lastActivity() {
  const r = await db.execute<{ series_id: string; at: Date | string }>(sql`
    SELECT series_id, max(updated_at) AS at FROM artifacts GROUP BY series_id
  `);
  return new Map(r.rows.map((x) => [x.series_id, new Date(x.at)]));
}

export default async function SeriesListPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [rows, latest, eps, activity, params] = await Promise.all([
    db
      .select({ s: schema.series, episodes: count(schema.episodes.id) })
      .from(schema.series)
      .leftJoin(schema.episodes, eq(schema.episodes.seriesId, schema.series.id))
      .groupBy(schema.series.id)
      .orderBy(desc(schema.series.updatedAt)),
    latestStatuses(),
    episodeStats(),
    lastActivity(),
    searchParams,
  ]);

  const bySeries = new Map<string, typeof latest>();
  for (const a of latest) {
    const list = bySeries.get(a.series_id) ?? [];
    list.push(a);
    bySeries.set(a.series_id, list);
  }

  const items: SeriesListItem[] = rows.map(({ s, episodes }) => {
    const format = s.format as SeriesFormat;
    const shown = seriesStagesShown(format).filter((st) => !OPTIONAL_STAGES.includes(st));
    const arts = bySeries.get(s.id) ?? [];
    const seriesArts = arts.filter((a) => !a.episode_id && isSeriesStage(a.stage as Stage));
    const done = shown.filter((st) => seriesArts.some((a) => a.stage === st && (a.status === "approved" || a.status === "edited"))).length;
    const e = eps.get(s.id);
    return {
      id: s.id,
      title: s.title,
      titleEn: s.titleEn,
      format,
      genre: s.genre,
      tags: s.tags.map((k) => TAG_KO[k]).filter(Boolean),
      status: s.status as ListStatus,
      ageRating: AGE_RATING[s.brief.ageRating] ?? "",
      coverUrl: s.coverUrl ? mediaUrl(s.coverUrl) : "",
      scheduleDays: s.scheduleDays,
      isDummy: s.isDummy,
      episodes,
      published: e?.published ?? 0,
      stagesDone: done,
      stagesTotal: shown.length,
      review: arts.filter((a) => a.status === "pending_review" || a.status === "stale").length,
      failed: arts.filter((a) => a.status === "failed").length,
      generating: arts.filter((a) => a.status === "generating").length,
      nextPublishAt: e?.next_at ? new Date(e.next_at).toISOString() : null,
      updatedAt: new Date(Math.max(s.updatedAt.getTime(), activity.get(s.id)?.getTime() ?? 0)).toISOString(),
      createdAt: s.createdAt.toISOString(),
    };
  });

  return (
    <>
      <PageHeader
        title="작품 제작"
        sub="장르·소재 → 스토리 → 인물 → 화풍까지는 작품 단위로, 그 뒤는 회차마다 진행해요."
        actions={
          <LinkButton href="/studio/series/new" variant="seal">
            새 작품 기획
          </LinkButton>
        }
      />
      {items.length === 0 ? (
        <Empty>아직 작품이 없어요. 소재를 골라 첫 기획안을 만들어 보세요.</Empty>
      ) : (
        <SeriesBrowser items={items} initial={parseQuery({ view: (await cookies()).get(VIEW_COOKIE)?.value, ...params })} />
      )}
    </>
  );
}
