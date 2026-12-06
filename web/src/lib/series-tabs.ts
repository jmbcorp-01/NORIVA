// 작품 제작 화면(스튜디오 > 작품)의 탭. 화면과 서버 액션이 같은 이름을 써요.
import { OPTIONAL_STAGES, type Stage, type StageState } from "./pipeline";

export const SERIES_TABS = ["episodes", "stages", "ledger", "info", "cover"] as const;
export type SeriesTab = (typeof SERIES_TABS)[number];

export const SERIES_TAB_LABEL: Record<SeriesTab, string> = {
  episodes: "회차",
  stages: "작품 단계",
  ledger: "줄거리 장부",
  info: "작품 정보",
  cover: "표지",
};

export function isSeriesTab(v: unknown): v is SeriesTab {
  return typeof v === "string" && (SERIES_TABS as readonly string[]).includes(v);
}

/** 대표가 손대야 하는 작품 단계: 검토 대기, 낡음, 실패, 만드는 중, 아직 시작 안 한 필수 단계 */
export function stagesNeedingAttention(stages: Stage[], states: Record<Stage, StageState>): Stage[] {
  return stages.filter((s) => {
    const st = states[s];
    if (st === "pending_review" || st === "stale" || st === "failed" || st === "generating" || st === "rejected") return true;
    return st === "ready" && !OPTIONAL_STAGES.includes(s);
  });
}

/**
 * 처음 열 탭. 주소에 탭이 있으면 그 탭, 없으면
 * 손댈 작품 단계가 있거나 아직 회차를 만들 수 없을 때 '작품 단계', 그 밖에는 '회차'.
 */
export function defaultSeriesTab(opts: {
  requested?: string;
  attention: number;
  readyForEpisodes: boolean;
  episodeCount: number;
}): SeriesTab {
  if (isSeriesTab(opts.requested)) return opts.requested;
  if (opts.attention > 0) return "stages";
  if (!opts.readyForEpisodes && opts.episodeCount === 0) return "stages";
  return "episodes";
}

/** 작품 화면 주소 (탭과 덧붙일 값). 서버 액션이 저장 뒤 같은 탭으로 돌아올 때 써요 */
export function seriesTabHref(seriesId: string, tab: SeriesTab, extra: Record<string, string> = {}): string {
  const q = new URLSearchParams({ tab, ...extra });
  return `/studio/series/${seriesId}?${q.toString()}`;
}
