import { newlyLocked } from "@/lib/free-episodes";
import { ErrorNotice } from "@/components/error-notice";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { Badge, Button, Card, Empty, Input, Label, LinkButton, Notice, PageHeader, Textarea } from "@/components/ui";
import { StageBadge } from "@/components/stage-badge";
import { coverCandidates } from "@/lib/studio-publish";
import { mediaUrl } from "@/lib/media";
import { latestArtifacts } from "@/lib/studio";
import { FORMAT_LABEL, isApproved, seriesStagesShown, STAGE_INFO, stageStates, type LatestArtifact, type SeriesFormat, type Stage } from "@/lib/pipeline";
import { defaultSeriesTab, SERIES_TAB_LABEL, SERIES_TABS, stagesNeedingAttention, type SeriesTab } from "@/lib/series-tabs";
import { seriesCreditsOf } from "@/lib/credits-store";
import { creditBlockers, headlineCredits } from "@/lib/credits";
import { AGE_RATING, SERIES_STATUS, SOURCE_CATEGORY, TAGS } from "@/lib/labels";
import { TagPicker } from "../tag-picker";
import { voiceOf, voiceSummary } from "@/lib/voice";
import { authorOf } from "@/lib/author";
import { PROMO_STATUS_LABEL } from "@/lib/promo";
import { latestPromo } from "@/lib/promo-store";
import { createEpisode, fillSeriesMeta, pickCoverAI, saveFreeEpisodes, saveSeriesPublic, startCoverAI, uploadCover } from "../../../actions";

const DAYS = [
  ["mon", "월"],
  ["tue", "화"],
  ["wed", "수"],
  ["thu", "목"],
  ["fri", "금"],
  ["sat", "토"],
  ["sun", "일"],
] as const;
import { StageBoard } from "../stage-board";
import { LedgerPanel, LedgerSummary } from "../ledger-view";
import { episodeFlow, flowTone } from "@/lib/flow-score";

const TAG_KO: Record<string, string> = Object.fromEntries(TAGS.map((t) => [t.key, t.ko]));

const EP_STATUS: Record<string, string> = { draft: "제작 중", review: "검수", approved: "승인", scheduled: "예약", published: "공개" };

/** 처음 무료 회차: 새 작품에서 정한 값을 여기서도 바꿔요 (판매 관리와 같은 값) */
function FreeEpisodesForm({ seriesId, paid, isDummy, free, ask, saved, published }: { seriesId: string; paid: boolean; isDummy: boolean; free: number; ask?: string; saved: boolean; published: number[] }) {
  const next = ask && /^\d{1,3}$/.test(ask) ? Number(ask) : null;
  const lock = next === null ? [] : newlyLocked({ paid, free, isDummy }, next, published);
  return (
    <Card id="free" className="mb-5 px-4 py-3.5">
      <form action={saveFreeEpisodes} className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="seriesId" value={seriesId} />
        <label className="w-[130px]">
          <Label>처음 무료 회차</Label>
          <Input type="number" name="freeEpisodes" min={0} max={999} required defaultValue={next ?? free} key={next ?? free} />
        </label>
        <Button type="submit">무료 회차 저장</Button>
        <p className="min-w-[240px] flex-1 text-[11.5px] leading-relaxed text-ink-faint">
          1화부터 이 회차까지 무료예요. {paid ? "저장하면 공개된 회차에도 바로 적용돼요." : "지금은 이 작품의 모든 회차가 무료라서, 유료로 바꾼 뒤부터 적용돼요."} 유료 전환과 가격은{" "}
          <Link href="/studio/store" className="text-indigo underline-offset-4 hover:underline">
            판매 관리
          </Link>
          에서 정해요. 이미 만든 예고편 끝 화면은 영상을 다시 만들면 바뀌어요.
        </p>
      </form>
      {saved ? <p className="mt-2 text-[12.5px] text-pine">무료 회차를 {free}화로 저장했어요.</p> : null}
      {lock.length ? (
        <div role="alert" className="mt-3 rounded-[6px] bg-plum-soft px-3 py-2.5 text-[13px] text-plum">
          <p>
            {free}화에서 {next}화로 줄이면, 지금 무료로 공개된 {lock.length}개 회차({lock[0]}화{lock.length > 1 ? `~${lock[lock.length - 1]}화` : ""})가 잠겨요. 읽던 독자도 다시 열어야 해요.
          </p>
          <div className="mt-2 flex gap-2">
            <form action={saveFreeEpisodes}>
              <input type="hidden" name="seriesId" value={seriesId} />
              <input type="hidden" name="freeEpisodes" value={next!} />
              <input type="hidden" name="confirm" value="1" />
              <Button type="submit" variant="danger">
                잠그고 {next}화로 바꾸기
              </Button>
            </form>
            <Link href={`/studio/series/${seriesId}?tab=info`} className="inline-flex items-center px-2 text-[13px] text-ink-soft underline-offset-4 hover:underline">
              그대로 두기
            </Link>
          </div>
        </div>
      ) : null}
    </Card>
  );
}

export default async function SeriesPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; saved?: string; metaFilling?: string; tab?: string; open?: string; free?: string; freeSaved?: string }>;
}) {
  const { id } = await params;
  const { error, saved, metaFilling, tab: tabParam, open: openParam, free: freeAsk, freeSaved } = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const [s] = await db.select().from(schema.series).where(eq(schema.series.id, id));
  if (!s) notFound();
  const format = (s.format ?? "webtoon") as SeriesFormat;
  const credits = await seriesCreditsOf(id);
  const creditIssues = creditBlockers(credits, format);
  const [latest, roots, episodes, covers] = await Promise.all([
    latestArtifacts(id, null),
    db
      .select({ id: schema.sources.id, name: schema.sources.name, category: schema.sources.category })
      .from(schema.seriesSources)
      .innerJoin(schema.sources, eq(schema.sources.id, schema.seriesSources.sourceId))
      .where(eq(schema.seriesSources.seriesId, id)),
    db.select().from(schema.episodes).where(eq(schema.episodes.seriesId, id)).orderBy(asc(schema.episodes.number)),
    coverCandidates(id),
  ]);
  const epIds = episodes.map((e) => e.id);
  const costs = epIds.length
    ? await db
        .select({ ep: schema.costLedger.episodeId, total: sql<string>`sum(${schema.costLedger.costUsd})` })
        .from(schema.costLedger)
        .where(inArray(schema.costLedger.episodeId, epIds))
        .groupBy(schema.costLedger.episodeId)
    : [];
  const reviews = epIds.length
    ? await db
        .selectDistinctOn([schema.artifacts.episodeId], { ep: schema.artifacts.episodeId, body: schema.artifacts.body })
        .from(schema.artifacts)
        .where(and(inArray(schema.artifacts.episodeId, epIds), eq(schema.artifacts.stage, "review")))
        .orderBy(schema.artifacts.episodeId, desc(schema.artifacts.createdAt))
    : [];
  const flows = epIds.length
    ? await db
        .selectDistinctOn([schema.artifacts.episodeId, schema.artifacts.stage], {
          ep: schema.artifacts.episodeId,
          stage: schema.artifacts.stage,
          flow: sql<unknown>`${schema.artifacts.body}->'flow'`,
        })
        .from(schema.artifacts)
        .where(and(inArray(schema.artifacts.episodeId, epIds), inArray(schema.artifacts.stage, ["plot", "manuscript"])))
        .orderBy(schema.artifacts.episodeId, schema.artifacts.stage, desc(schema.artifacts.createdAt))
    : [];
  const flowOf = new Map(
    epIds.map((e) => [
      e,
      episodeFlow({
        plot: flows.find((f) => f.ep === e && f.stage === "plot")?.flow,
        manuscript: flows.find((f) => f.ep === e && f.stage === "manuscript")?.flow,
      }),
    ]),
  );
  const costOf = new Map(costs.map((c) => [c.ep, Number(c.total)]));
  const scoreOf = new Map(
    reviews.map((r) => [r.ep, r.body as { total?: number; passed?: boolean }]),
  );
  const [metaJob] = await db
    .select({ status: schema.jobs.status, error: schema.jobs.error })
    .from(schema.jobs)
    .where(and(eq(schema.jobs.type, "series_meta"), eq(schema.jobs.seriesId, id)))
    .orderBy(desc(schema.jobs.createdAt))
    .limit(1);
  const metaBusy = metaJob && (metaJob.status === "queued" || metaJob.status === "running");
  const [coverJob] = await db
    .select({ id: schema.jobs.id, status: schema.jobs.status, error: schema.jobs.error, progress: schema.jobs.progress })
    .from(schema.jobs)
    .where(and(eq(schema.jobs.type, "cover"), eq(schema.jobs.seriesId, id)))
    .orderBy(desc(schema.jobs.createdAt))
    .limit(1);
  const coverBusy = coverJob && (coverJob.status === "queued" || coverJob.status === "running");
  const coverAI = s.brief.coverAI;
  const promo = await latestPromo(id);
  const voice = voiceOf(s.brief);
  const author = authorOf(s.brief, format);
  // 새 웹소설: 기획안을 승인했고 아직 집필한 회차가 없으면 작가 스타일을 먼저 정하라고 알려요 (이미 연재 중인 작품은 알리지 않아요)
  const [anyManuscript] =
    format === "novel" && !author
      ? await db.select({ id: schema.artifacts.id }).from(schema.artifacts).where(and(eq(schema.artifacts.seriesId, id), eq(schema.artifacts.stage, "manuscript"))).limit(1)
      : [];
  const toL = (st: Stage) => (latest[st] ? { id: latest[st]!.id, stage: st, status: latest[st]!.status } : undefined);
  const readyForEpisodes = isApproved(toL("story")) && isApproved(toL("characters"));
  const base = `/studio/series/${id}`;
  const stages = seriesStagesShown(format);
  const latestLite: Partial<Record<Stage, LatestArtifact>> = {};
  for (const st of stages) if (toL(st)) latestLite[st] = toL(st);
  const states = stageStates(stages, latestLite);
  const attention = stagesNeedingAttention(stages, states);
  const tab = defaultSeriesTab({ requested: tabParam, attention: attention.length, readyForEpisodes, episodeCount: episodes.length });
  const openStage = stages.find((st) => st === openParam);
  const tabHref = (t: SeriesTab) => `${base}?tab=${t}`;
  const tabNote: Partial<Record<SeriesTab, string>> = {
    episodes: episodes.length ? String(episodes.length) : "",
    stages: attention.length ? `할 일 ${attention.length}` : "",
    cover: s.coverUrl ? "" : "없음",
  };

  return (
    <>
      <PageHeader
        title={s.title}
        sub={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            {s.titleEn ? <span className="mr-1">{s.titleEn}</span> : null}
            <Badge tone={format === "novel" ? "pine" : "neutral"}>{FORMAT_LABEL[format]}</Badge>
            <Badge>{s.genre}</Badge>
            {s.tags.map((k) => (TAG_KO[k] ? <Badge key={k}>#{TAG_KO[k]}</Badge> : null))}
            <Badge>{AGE_RATING[s.brief.ageRating]}</Badge>
            <Badge tone="indigo">{SERIES_STATUS[s.status]}</Badge>
          </span>
        }
        actions={
          <>
            <LinkButton href={`${base}/promo`}>홍보 영상{promo ? ` · ${PROMO_STATUS_LABEL[promo.status]}` : ""}</LinkButton>
            {s.status === "serializing" ? (
              <LinkButton href={`/series/${s.slug}`} target="_blank">
                독자 화면 보기
              </LinkButton>
            ) : null}
          </>
        }
      />
      <ErrorNotice>{error}</ErrorNotice>
      {s.title === "제목 미정" ? (
        <Notice tone="ochre">
          아직 제목이 없어요. <Link href={tabHref("info")} className="underline underline-offset-4">작품 정보</Link> 탭에서 직접 적거나 &ldquo;승인한 내용으로 AI가 채우기&rdquo;를 눌러 주세요. ③ 인물을 승인하면 AI가 자동으로 한 번 채워요.
        </Notice>
      ) : null}

      {format === "novel" && !author && !anyManuscript && latest.concept && isApproved(toL("concept")) ? (
        <Notice tone="indigo">
          <span className="font-medium">1화를 쓰기 전에 작가 스타일을 정해 주세요.</span> 같은 장면을 세 가지 문체로 써 보고 이 작품의 목소리를 고를 수 있어요. 정하지 않으면 다른 작품들과 같은 공통 문체로 써요.{" "}
          <Link href={`${base}/author`} className="font-medium underline underline-offset-4">
            작가 스타일 정하기 →
          </Link>
        </Notice>
      ) : null}

      {/* 작품 단계 막대: 누르면 '작품 단계' 탭에서 그 단계를 펼쳐요 */}
      <ol className="mb-3 grid grid-cols-[repeat(auto-fit,minmax(128px,1fr))] overflow-hidden rounded-[var(--radius-card)] border border-line bg-paper-raised">
        {stages.map((st) => {
          const info = STAGE_INFO[st];
          const here = tab === "stages" && openStage === st;
          return (
            <li key={st} className="border-b border-r border-line last:border-r-0">
              <Link
                href={`${base}?tab=stages&open=${st}#stage-${st}`}
                className={`flex h-full flex-col gap-1 px-3.5 py-2.5 hover:bg-paper-sunk ${here ? "bg-paper-sunk" : ""} ${states[st] === "locked" ? "opacity-60" : ""}`}
                title={info.desc}
              >
                <span className="font-serif text-[14px] font-semibold">
                  {info.no} {info.label}
                </span>
                <span>
                  <StageBadge state={states[st]} />
                </span>
              </Link>
            </li>
          );
        })}
      </ol>

      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-ink-soft">
        <span className="font-medium text-ink">크레딧</span>
        <span>{headlineCredits(credits) || "아직 없어요"}</span>
        {creditIssues.length ? <span className="text-plum">· 공개 전에 고칠 것 {creditIssues.length}개</span> : null}
        <Link href={`${base}/credits`} className="text-indigo underline-offset-4 hover:underline">
          크레딧 관리
        </Link>
        {format === "novel" ? (
          <Link href={`${base}/author`} className="text-indigo underline-offset-4 hover:underline">
            작가 스타일{author ? ` (${author.name})` : " 정하기"}
          </Link>
        ) : null}
        <Link href={`${base}/voice`} className="text-indigo underline-offset-4 hover:underline">
          문체·난이도{voice ? ` (${voiceSummary(voice)})` : " 정하기"}
        </Link>
        <Link href={`${base}/history`} className="text-indigo underline-offset-4 hover:underline">
          제작 이력
        </Link>
      </div>
      {roots.length ? (
        <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-ink-soft">
          <span className="font-medium text-ink">뿌리</span>
          {roots.map((r) => (
            <Link key={r.id} href={`/studio/sources/${r.id}`} className="rounded-full border border-line-strong px-2.5 py-0.5 hover:bg-paper-sunk">
              {r.name} <span className="text-ink-faint">· {SOURCE_CATEGORY[r.category]}</span>
            </Link>
          ))}
        </div>
      ) : null}

      <nav aria-label="작품 화면 탭" className="mb-6 mt-7 flex gap-1 overflow-x-auto shadow-[inset_0_-1px_0_var(--line)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {/* 밑줄은 그림자로 그려요: 탭이 1px 넘쳐 PC에서 스크롤바가 생기지 않게. 휴대폰에서는 옆으로 밀어 넘겨요 */}
        {SERIES_TABS.map((t) => (
          <Link
            key={t}
            href={tabHref(t)}
            aria-current={tab === t ? "page" : undefined}
            className={`whitespace-nowrap border-b-2 px-4 py-2.5 text-[13.5px] ${tab === t ? "border-ink font-semibold text-ink" : "border-transparent text-ink-soft hover:text-ink"}`}
          >
            {SERIES_TAB_LABEL[t]}
            {tabNote[t] ? <span className={`ml-1.5 text-[12px] font-normal ${t === "stages" ? "text-ochre" : "text-ink-faint"}`}>{tabNote[t]}</span> : null}
          </Link>
        ))}
      </nav>

      {tab === "episodes" ? (
        <div className="grid gap-8 lg:grid-cols-[1fr_300px]">
          <section>
            {episodes.length === 0 ? (
              <Empty>
                {readyForEpisodes ? "아직 회차가 없어요. 아래에서 1화를 만들어 주세요." : "② 스토리와 ③ 인물이 승인되면 회차를 만들 수 있어요."}
              </Empty>
            ) : (
              <Card>
                <table className="w-full text-[13px]">
                  <thead>
                    <tr className="border-b border-line text-left text-[11.5px] text-ink-faint">
                      <th className="px-4 py-2.5 font-medium">회차</th>
                      <th className="px-2 py-2.5 font-medium">제목</th>
                      <th className="hidden px-2 py-2.5 font-medium sm:table-cell">흐름</th>
                      <th className="hidden px-2 py-2.5 font-medium sm:table-cell">검수</th>
                      <th className="hidden px-2 py-2.5 text-right font-medium sm:table-cell">비용</th>
                      <th className="px-4 py-2.5 font-medium">상태</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {episodes.map((e) => {
                      const flow = flowOf.get(e.id);
                      const score = scoreOf.get(e.id);
                      const href = `${base}/episodes/${e.number}`;
                      return (
                        <tr key={e.id} className="hover:bg-paper-sunk">
                          <td className="w-16 px-4 py-3">
                            <Link href={href} className="font-serif text-[15px] font-semibold tabular-nums">
                              {e.number}화
                            </Link>
                          </td>
                          <td className="px-2 py-3">
                            <Link href={href} className="line-clamp-1 hover:underline">
                              {e.title || e.logline || "제목 미정"}
                            </Link>
                          </td>
                          <td className="hidden whitespace-nowrap px-2 py-3 tabular-nums sm:table-cell">
                            {flow ? (
                              <span
                                className={flowTone(flow.total) === "low" ? "text-plum" : flowTone(flow.total) === "good" ? "text-pine" : "text-ink-soft"}
                                title={flow.stage === "manuscript" ? "⑥ 집필 흐름 점수" : "⑤ 회차 플롯 흐름 점수"}
                              >
                                {flow.total}점
                              </span>
                            ) : (
                              <span className="text-ink-faint">–</span>
                            )}
                          </td>
                          <td className="hidden whitespace-nowrap px-2 py-3 tabular-nums sm:table-cell">
                            {typeof score?.total === "number" ? (
                              <span className={score.passed ? "text-pine" : "text-plum"}>{score.total}점</span>
                            ) : (
                              <span className="text-ink-faint">–</span>
                            )}
                          </td>
                          <td className="hidden whitespace-nowrap px-2 py-3 text-right tabular-nums text-ink-soft sm:table-cell">
                            {costOf.get(e.id) ? `$${costOf.get(e.id)!.toFixed(2)}` : "–"}
                          </td>
                          <td className="w-20 px-4 py-3">
                            <Badge tone={e.status === "published" ? "pine" : "neutral"}>{EP_STATUS[e.status]}</Badge>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </Card>
            )}
            {readyForEpisodes ? (
              <form action={createEpisode} className="mt-4 flex flex-wrap items-end gap-2">
                <input type="hidden" name="seriesId" value={id} />
                <label className="block min-w-[260px] flex-1">
                  <Label hint="비워 두면 승인된 스토리에서 제목과 함께 자동으로 가져와요">다음 회차 한 줄 요약</Label>
                  <Input name="logline" className="w-full" />
                </label>
                <Button type="submit" variant="primary">
                  {episodes.length + 1}화 만들기
                </Button>
              </form>
            ) : null}
          </section>
          <aside className="space-y-4">
            {readyForEpisodes || episodes.length ? <LedgerSummary seriesId={id} href={tabHref("ledger")} /> : null}
            <Card className="px-4 py-3.5">
              <h3 className="mb-2 text-[13.5px] font-semibold">표지</h3>
              <div className="flex items-start gap-3">
                {s.coverUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={mediaUrl(s.coverUrl)} alt="지금 표지" className="aspect-[3/4] w-20 rounded-[4px] object-cover" />
                ) : (
                  <div className="grid aspect-[3/4] w-20 place-items-center rounded-[4px] border border-dashed border-line-strong text-[11px] text-ink-faint">없음</div>
                )}
                <div className="text-[12.5px]">
                  <p className="text-ink-soft">{s.coverUrl ? "지금 표지" : "아직 표지가 없어요"}</p>
                  <Link href={tabHref("cover")} className="mt-1 inline-block text-indigo underline-offset-4 hover:underline">
                    {s.coverUrl ? "표지 바꾸기 →" : "표지 만들기 →"}
                  </Link>
                </div>
              </div>
            </Card>
          </aside>
        </div>
      ) : null}

      {tab === "stages" ? (
        <section className="max-w-[920px]">
          <StageBoard stages={stages} latest={latest} seriesId={id} episodeId={null} back={tabHref("stages")} openStage={openStage} />
        </section>
      ) : null}

      {tab === "ledger" ? (
        <section className="max-w-[820px]">
          {readyForEpisodes || episodes.length ? (
            <LedgerPanel seriesId={id} episodeCount={episodes.length} />
          ) : (
            <Empty>② 스토리와 ③ 인물이 승인되고 회차 플롯을 승인하면 장부가 쌓여요.</Empty>
          )}
        </section>
      ) : null}

      {tab === "info" ? (
        <section id="settings" className="max-w-[920px]">
          {saved ? <p className="mb-3 text-[12.5px] text-pine">저장했어요. 독자 화면에 바로 반영돼요.</p> : null}
          {isApproved(toL("concept")) ? (
            <form action={fillSeriesMeta} className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-[var(--radius-card)] border border-line bg-paper-raised px-4 py-3">
              <input type="hidden" name="seriesId" value={id} />
              <Button type="submit" disabled={!!metaBusy}>
                {metaBusy ? "AI가 쓰는 중… (1~2분 뒤 새로고침)" : "승인한 내용으로 AI가 채우기"}
              </Button>
              <p className="min-w-[240px] flex-1 text-[11.5px] text-ink-faint">
                승인한 기획안·스토리·인물을 읽고 제목, 한 줄 소개, 뿌리 노트를 한국어·영어로 써요. 비어 있는 칸만 채우니, 다시 쓰게 하려면 그 칸을 비우고 저장한 뒤 누르세요. 약 $0.1
              </p>
              {metaFilling && metaJob?.status === "done" ? <p className="w-full text-[12px] text-pine">채웠어요. 내용을 확인하고 고친 뒤 저장해 주세요.</p> : null}
              {metaJob?.status === "failed" ? <p className="w-full text-[12px] text-plum">채우기 실패: {metaJob.error}</p> : null}
            </form>
          ) : null}
          <FreeEpisodesForm
            seriesId={id}
            paid={s.paid}
            isDummy={s.isDummy}
            free={s.freeEpisodes}
            ask={freeAsk}
            saved={!!freeSaved}
            published={episodes.filter((e) => e.status === "published" || e.status === "scheduled").map((e) => e.number)}
          />
          <form action={saveSeriesPublic} className="space-y-4">
            <input type="hidden" name="seriesId" value={id} />
            <input type="hidden" name="tab" value="info" />
            <div className="grid gap-x-5 gap-y-4 md:grid-cols-2">
              <label className="block">
                <Label hint="기획안에서 고른 제목을 적어요">제목</Label>
                <Input name="title" defaultValue={s.title === "제목 미정" ? "" : s.title} placeholder="예: 소금과 향" className="w-full" />
              </label>
              <label className="block">
                <Label>영어 제목</Label>
                <Input name="titleEn" defaultValue={s.titleEn} className="w-full" />
              </label>
              <label className="block">
                <Label hint="독자 화면 소개">한 줄 소개</Label>
                <Textarea name="logline" rows={3} defaultValue={s.logline} />
              </label>
              <label className="block">
                <Label>한 줄 소개 (영어)</Label>
                <Textarea name="loglineEn" rows={3} defaultValue={s.loglineEn} />
              </label>
              <label className="block">
                <Label hint="원전 이야기를 두세 문장으로">뿌리 노트</Label>
                <Textarea name="rootNote" rows={5} defaultValue={s.rootNote} />
              </label>
              <label className="block">
                <Label>뿌리 노트 (영어)</Label>
                <Textarea name="rootNoteEn" rows={5} defaultValue={s.rootNoteEn} />
              </label>
            </div>
            <fieldset>
              <input type="hidden" name="tagsShown" value="1" />
              <legend className="mb-1.5 text-[12px] font-medium text-ink-soft">
                태그 <span className="font-normal text-ink-faint">3개까지 · 바꾸면 다음에 만드는 단계와 회차부터 따라요</span>
              </legend>
              <TagPicker defaultTags={s.tags} />
            </fieldset>
            <fieldset>
              <input type="hidden" name="scheduleDaysShown" value="1" />
              <legend className="mb-1.5 text-[12px] font-medium text-ink-soft">연재 요일</legend>
              <div className="flex flex-wrap gap-1">
                {DAYS.map(([v, label]) => (
                  <label key={v} className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-[5px] border border-line px-3 text-[13px] has-[:checked]:border-ink has-[:checked]:bg-paper-sunk">
                    <input type="checkbox" name="scheduleDays" value={v} defaultChecked={s.scheduleDays.includes(v)} className="sr-only" />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
            <Button type="submit" variant="primary">
              작품 정보 저장
            </Button>
          </form>
        </section>
      ) : null}

      {tab === "cover" ? (
        <div id="cover" className="grid gap-8 lg:grid-cols-[240px_1fr]">
          <section>
            <h3 className="mb-2 text-[13.5px] font-semibold">지금 표지</h3>
            {s.coverUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={mediaUrl(s.coverUrl)} alt="지금 표지" className="aspect-[3/4] w-full max-w-[240px] rounded-[6px] border border-line object-cover" />
            ) : (
              <div className="grid aspect-[3/4] w-full max-w-[240px] place-items-center rounded-[6px] border border-dashed border-line-strong px-4 text-center text-[12.5px] text-ink-faint">
                아직 표지가 없어요
              </div>
            )}
            {saved ? <p className="mt-2 text-[12.5px] text-pine">표지를 바꿨어요. 독자 화면에 바로 반영돼요.</p> : null}
            <p className="mt-3 text-[12px] leading-relaxed text-ink-soft">
              표지가 정해지면 홍보 영상 컷을 자동으로 그려요.{" "}
              <Link href={`${base}/promo`} className="text-indigo underline-offset-4 hover:underline">
                {promo ? `홍보 영상: ${PROMO_STATUS_LABEL[promo.status]}` : "홍보 영상 만들기"}
              </Link>
            </p>
          </section>

          <section className="space-y-5">
            <Card className="space-y-3 px-4 py-4">
              <h3 className="text-[13.5px] font-semibold">AI로 표지 만들기</h3>
              {coverAI?.images.length ? (
                <>
                  {coverAI.idea ? <p className="text-[12.5px] leading-relaxed text-ink-soft">{coverAI.idea}</p> : null}
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {coverAI.images.map((k, i) => (
                      <form key={k} action={pickCoverAI}>
                        <input type="hidden" name="seriesId" value={id} />
                        <input type="hidden" name="key" value={k} />
                        <button type="submit" className="block w-full text-left" title="이 그림을 표지로 쓰기">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={mediaUrl(k)}
                            alt={`AI 표지 후보 ${i + 1}`}
                            className={`aspect-[3/4] w-full rounded-[4px] border-2 object-cover ${s.coverUrl === k ? "border-ink" : "border-transparent hover:border-line-strong"}`}
                            loading="lazy"
                          />
                          <span className={`mt-1 block text-center text-[12px] ${s.coverUrl === k ? "font-semibold text-ink" : "text-indigo"}`}>
                            {s.coverUrl === k ? "지금 표지" : "이 표지로"}
                          </span>
                        </button>
                      </form>
                    ))}
                  </div>
                </>
              ) : null}
              {coverBusy ? (
                <p className="text-[12.5px] text-ochre">
                  표지를 그리는 중이에요{coverJob?.progress?.done != null ? ` (${coverJob.progress.done}/${coverJob.progress.total ?? 2}장)` : ""}. 3~5분 뒤 새로고침해 주세요.
                </p>
              ) : (
                <form action={startCoverAI} className="space-y-2">
                  <input type="hidden" name="seriesId" value={id} />
                  <Input name="direction" placeholder="원하는 느낌 (비워도 돼요. 예: 밤바다, 주인공 뒷모습, 붉은 등불)" aria-label="표지 요청" className="w-full" />
                  {coverJob?.status === "failed" ? <p className="text-[12px] text-plum">표지 그리기 실패: {coverJob.error}</p> : null}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[1, 2, 4].map((n) => (
                      <label key={n} className="inline-flex min-h-[36px] cursor-pointer items-center gap-1 rounded-[5px] border border-line px-2.5 text-[12.5px] has-[:checked]:border-ink has-[:checked]:bg-paper-sunk">
                        <input type="radio" name="count" value={n} defaultChecked={n === 2} className="sr-only" />
                        {n}장 · 약 ${(n * 0.15 + 0.05).toFixed(2)}
                      </label>
                    ))}
                    <Button type="submit" disabled={!isApproved(toL("concept"))} className="ml-1">
                      {coverAI?.images.length ? "후보 다시 그리기" : "표지 후보 그리기"}
                    </Button>
                  </div>
                  <p className="text-[11.5px] text-ink-faint">
                    {isApproved(toL("concept"))
                      ? `승인한 기획·스토리·인물${format === "webtoon" ? "과 화풍·주인공 시트" : ""}를 읽고 그려요. 제목 글자는 그림에 넣지 않고 독자 화면이 아래쪽에 얹어요. 골라야 표지가 바뀌고, 고른 기록은 제작 이력에 남아요.`
                      : "① 기획안을 승인하면 그릴 수 있어요."}
                  </p>
                </form>
              )}
            </Card>

            {covers.some((k) => k !== s.coverUrl) || format === "webtoon" ? (
              <Card className="px-4 py-4">
                <h3 className="mb-2 text-[13.5px] font-semibold">작품 그림에서 고르기</h3>
                {covers.some((k) => k !== s.coverUrl) ? (
                  <form action={saveSeriesPublic} className="space-y-3">
                    <input type="hidden" name="seriesId" value={id} />
                    <input type="hidden" name="tab" value="cover" />
                    <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
                      {covers.map((k) => (
                        <label key={k} className="cursor-pointer">
                          <input type="radio" name="coverUrl" value={k} defaultChecked={s.coverUrl === k} className="peer sr-only" />
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={mediaUrl(k)} alt="" className="aspect-[3/4] w-full rounded-[4px] border-2 border-transparent object-cover peer-checked:border-ink" loading="lazy" />
                        </label>
                      ))}
                    </div>
                    <Button type="submit">고른 그림을 표지로</Button>
                  </form>
                ) : (
                  <p className="text-[12.5px] text-ink-faint">작화가 끝나면 회차 그림 중에서 표지를 고를 수 있어요.</p>
                )}
              </Card>
            ) : null}

            <form action={uploadCover} className="space-y-2 rounded-[var(--radius-card)] border border-dashed border-line-strong px-4 py-4">
              <input type="hidden" name="seriesId" value={id} />
              <h3 className="text-[13.5px] font-semibold">표지 올리기</h3>
              <input type="file" name="file" accept="image/png,image/jpeg,image/webp" required className="block w-full text-[12.5px]" />
              <Input name="note" placeholder="누가 만들었는지 (예: 외주 디자이너 ○○, 계약 2026-11)" aria-label="표지 출처 메모" className="w-full" />
              <p className="text-[11.5px] text-ink-faint">세로 3:4 그림이 가장 잘 맞아요. 8MB까지. 올리면 바로 표지가 바뀌고 제작 이력에 남아요. 사람이 만든 표지면 크레딧에 &lsquo;표지&rsquo;도 더해 주세요.</p>
              <Button type="submit">올리고 표지로 쓰기</Button>
            </form>
          </section>
        </div>
      ) : null}
    </>
  );
}
