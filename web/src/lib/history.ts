import "server-only";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { STAGE_INFO, type Stage } from "./pipeline";
import { isPublicSnapshot, snapshotChanges, type PublicSnapshot, type SnapshotChange } from "./publish";

const { artifacts, decisionLedger, episodes, jobs, costLedger } = schema;

export type HistoryRow = {
  at: Date;
  /** ai: 에이전트가 만든 결과 · owner: 대표의 선택·수정·승인 */
  who: "ai" | "owner";
  actor: string;
  episode: number | null;
  stage: string;
  action: string;
  detail: string;
  models: string;
  costUsd: number;
};

const ACTION_LABEL: Record<string, string> = {
  approve: "승인",
  reject: "반려",
  edit: "직접 고침",
  regenerate: "다시 생성 요청",
  override: "기준 바꿈",
  publish: "공개",
  unpublish: "비공개",
  restore_guideline: "지침 되돌림",
  credit_default: "크레딧 기본값",
  credit_add: "크레딧 추가",
  credit_edit: "크레딧 수정",
  credit_delete: "크레딧 삭제",
  voice: "문체·난이도",
  gloss: "단어 풀이",
  cover_upload: "표지 올림",
  cover_pick: "AI 표지 고름",
};
export const actionLabel = (a: string) => ACTION_LABEL[a] ?? a;
const stageLabel = (s: string | null) => (s && s in STAGE_INFO ? `${STAGE_INFO[s as Stage].no} ${STAGE_INFO[s as Stage].label}` : "");

/** 작품 제작 이력: AI가 만든 결과(단계, 모델, 비용)와 대표의 결정을 시간 순서로 (docs/07 4절) */
export async function seriesHistory(seriesId: string): Promise<HistoryRow[]> {
  const made = await db
    .select({
      at: artifacts.createdAt,
      stage: artifacts.stage,
      attempt: artifacts.attempt,
      status: artifacts.status,
      episode: episodes.number,
      models: sql<string>`coalesce(string_agg(distinct ${costLedger.model}, ', '), '')`,
      cost: sql<string>`coalesce(sum(${costLedger.costUsd}), 0)`,
    })
    .from(artifacts)
    .leftJoin(episodes, eq(episodes.id, artifacts.episodeId))
    .leftJoin(jobs, eq(jobs.artifactId, artifacts.id))
    .leftJoin(costLedger, eq(costLedger.jobId, jobs.id))
    .where(eq(artifacts.seriesId, seriesId))
    .groupBy(artifacts.id, episodes.number)
    .orderBy(asc(artifacts.createdAt));

  const decided = await db
    .select({
      at: decisionLedger.createdAt,
      actor: decisionLedger.actor,
      action: decisionLedger.action,
      note: decisionLedger.note,
      stage: artifacts.stage,
      episode: episodes.number,
    })
    .from(decisionLedger)
    .leftJoin(artifacts, eq(artifacts.id, decisionLedger.artifactId))
    .leftJoin(episodes, eq(episodes.id, artifacts.episodeId))
    .where(and(eq(decisionLedger.seriesId, seriesId)))
    .orderBy(asc(decisionLedger.createdAt));

  const rows: HistoryRow[] = [
    ...made.map((m) => ({
      at: m.at,
      who: "ai" as const,
      actor: "AI 에이전트",
      episode: m.episode,
      stage: stageLabel(m.stage),
      action: m.attempt > 1 ? `${m.attempt}번째 생성` : "생성",
      detail: m.status === "failed" ? "실패" : "",
      models: m.models,
      costUsd: Number(m.cost),
    })),
    ...decided.map((d) => ({
      at: d.at,
      who: "owner" as const,
      actor: d.actor,
      episode: d.episode,
      stage: stageLabel(d.stage),
      action: actionLabel(d.action),
      detail: d.note,
      models: "",
      costUsd: 0,
    })),
  ];
  return rows.sort((a, b) => a.at.getTime() - b.at.getTime());
}

const cell = (v: string | number | null) => {
  const s = v == null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** 엑셀에서 바로 열리는 CSV (한글이 깨지지 않게 BOM을 붙여요) */
export function historyCsv(rows: HistoryRow[]): string {
  const head = ["시각(한국)", "누가", "회차", "단계", "한 일", "내용", "AI 모델", "비용(달러)"];
  const fmt = (d: Date) => d.toLocaleString("sv-SE", { timeZone: "Asia/Seoul" });
  const body = rows.map((r) =>
    [fmt(r.at), r.who === "ai" ? "AI" : r.actor, r.episode ?? "", r.stage, r.action, r.detail, r.models, r.costUsd ? r.costUsd.toFixed(4) : ""].map(cell).join(","),
  );
  return "﻿" + [head.join(","), ...body].join("\r\n") + "\r\n";
}

export type EpisodeRevision = {
  at: Date;
  actor: string;
  /** publish: 독자 화면에 올림(처음 공개 또는 공개본 다시 만들기) · edit: 단계 결과를 직접 고침 */
  kind: "publish" | "edit";
  first: boolean;
  stage: string;
  note: string;
  /** 독자가 보는 글에서 바뀐 곳 (공개본을 다시 만들 때만) */
  changes: SnapshotChange[];
  /** 전후 공개본이 원장에 남아 있어 비교할 수 있었는지 (이 기능 전 기록은 없어요) */
  compared: boolean;
};

/** 회차 공개 이력: 처음 공개, 그 뒤에 직접 고친 단계, 공개본 다시 만들기(독자 화면에서 바뀐 곳). 최근 것부터 */
export async function episodeRevisions(episodeId: string): Promise<EpisodeRevision[]> {
  const rows = await db
    .select({
      at: decisionLedger.createdAt,
      actor: decisionLedger.actor,
      action: decisionLedger.action,
      note: decisionLedger.note,
      before: decisionLedger.before,
      after: decisionLedger.after,
      stage: artifacts.stage,
    })
    .from(decisionLedger)
    .innerJoin(artifacts, eq(artifacts.id, decisionLedger.artifactId))
    .where(and(eq(artifacts.episodeId, episodeId), inArray(decisionLedger.action, ["publish", "edit"])))
    .orderBy(asc(decisionLedger.createdAt));
  const firstAt = rows.find((r) => r.action === "publish")?.at;
  if (!firstAt) return [];
  const out: EpisodeRevision[] = [];
  for (const r of rows) {
    if (r.at < firstAt) continue;
    const publish = r.action === "publish";
    const compared = publish && isPublicSnapshot(r.before) && isPublicSnapshot(r.after);
    out.push({
      at: r.at,
      actor: r.actor,
      kind: publish ? "publish" : "edit",
      first: publish && r.at.getTime() === firstAt.getTime(),
      stage: stageLabel(r.stage),
      note: r.note,
      changes: compared ? snapshotChanges(r.before as PublicSnapshot, r.after as PublicSnapshot) : [],
      compared,
    });
  }
  return out.reverse();
}
