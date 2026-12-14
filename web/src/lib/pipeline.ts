// 제작 파이프라인 규칙 (docs/03-agent-pipeline.md). DB와 화면에 의존하지 않는 순수 함수만 둬요.
import { createHash } from "node:crypto";

export type Stage =
  | "concept"
  | "story"
  | "characters"
  | "research"
  | "style"
  | "sheets"
  | "part"
  | "plot"
  | "storyboard"
  | "art"
  | "lettering"
  | "review"
  | "manuscript"
  | "copyedit"
  | "translate";

/** 작품 형식 (07번). 형식마다 제작 단계가 달라요 */
export type SeriesFormat = "webtoon" | "novel";
export const FORMAT_LABEL: Record<SeriesFormat, string> = { webtoon: "웹툰", novel: "웹소설" };

export type ArtifactStatus =
  | "generating"
  | "pending_review"
  | "approved"
  | "rejected"
  | "edited"
  | "stale"
  | "failed";

export const SERIES_STAGES: Stage[] = ["concept", "story", "characters", "research", "style", "sheets", "part"];
export const EPISODE_STAGES: Stage[] = ["plot", "storyboard", "art", "lettering", "review"];
export const ALL_STAGES: Stage[] = [...SERIES_STAGES, ...EPISODE_STAGES, "manuscript", "copyedit", "translate"];

/** 웹소설: 그림 단계 없이 ① ② ③ ③+ 다음 회차마다 ⑤ 회차 플롯 → ⑥ 집필 → ⑦ 퇴고·교정 */
export const NOVEL_SERIES_STAGES: Stage[] = ["concept", "story", "characters", "research", "part"];

/** 대표가 필요할 때만 돌리는 단계. 앞 단계를 승인해도 자동으로 시작하지 않아요 (②+ 다음 부 설계는 부가 끝나 갈 때 한 번씩) */
export const OPTIONAL_STAGES: Stage[] = ["part"];
export const NOVEL_EPISODE_STAGES: Stage[] = ["plot", "manuscript", "copyedit", "translate"];

export function seriesStagesFor(format: SeriesFormat = "webtoon"): Stage[] {
  return format === "novel" ? NOVEL_SERIES_STAGES : SERIES_STAGES;
}

/** 화면에 보이는 순서: ②+ 다음 부 설계를 ② 스토리 바로 아래에 둬요. 실행 순서(SERIES_STAGES)는 그대로 (인물까지 승인돼야 열려요) */
export function seriesStagesShown(format: SeriesFormat = "webtoon"): Stage[] {
  const rest = seriesStagesFor(format).filter((s) => s !== "part");
  const at = rest.indexOf("story") + 1;
  return [...rest.slice(0, at), "part", ...rest.slice(at)];
}
export function episodeStagesFor(format: SeriesFormat = "webtoon"): Stage[] {
  return format === "novel" ? NOVEL_EPISODE_STAGES : EPISODE_STAGES;
}
export function stagesFor(format: SeriesFormat = "webtoon"): Stage[] {
  return [...seriesStagesFor(format), ...episodeStagesFor(format)];
}
/** 회차를 공개하기 전에 승인돼 있어야 하는 마지막 단계 */
export function finalStageFor(format: SeriesFormat = "webtoon"): Stage {
  return format === "novel" ? "copyedit" : "review";
}

export const STAGE_INFO: Record<Stage, { no: string; label: string; agent: string; desc: string }> = {
  concept: { no: "①", label: "장르·소재", agent: "planner", desc: "뿌리를 연결한 기획안 3개" },
  story: { no: "②", label: "스토리", agent: "story", desc: "결말·총 화수·부 구성, 1부 회차 요약, 떡밥 장부" },
  characters: { no: "③", label: "인물", agent: "character", desc: "인물 설정과 캐릭터 시트" },
  research: { no: "③+", label: "고증 자료", agent: "art_director", desc: "옷·머리·무기·건물의 시대 고증과 실물 사진" },
  style: { no: "④", label: "화풍", agent: "art_director", desc: "화풍 카드와 시험 컷" },
  sheets: { no: "④+", label: "인물 시트", agent: "art_director", desc: "모든 회차가 쓰는 인물 설정화, 자동 검사" },
  part: { no: "②+", label: "다음 부 설계", agent: "story", desc: "결말과 줄거리 장부로 다음 부의 회차별 요약 (부가 끝나 갈 때)" },
  plot: { no: "⑤", label: "회차 플롯", agent: "story", desc: "전개 설계표와 대본" },
  storyboard: { no: "⑥", label: "콘티", agent: "storyboard", desc: "컷 구성표" },
  art: { no: "⑦", label: "작화", agent: "artist", desc: "컷 그림, 자동 결함 검사" },
  lettering: { no: "⑧", label: "말풍선", agent: "letterer", desc: "한국어·영어 말풍선과 효과음" },
  review: { no: "⑨", label: "검수", agent: "reviewer", desc: "고정 채점표, 최종 승인" },
  manuscript: { no: "⑥", label: "집필", agent: "novelist", desc: "회차 본문 (공백 포함 5,000~5,500자)" },
  copyedit: { no: "⑦", label: "퇴고·교정", agent: "copyeditor", desc: "맞춤법·문체·분량·반복·설정·금지 소재 검사, 고친 곳 비교" },
  translate: { no: "⑧", label: "영어판", agent: "translator_en", desc: "퇴고본을 영어 독자용 본문으로 (회차당 약 $0.7~0.9)" },
};

/** 단계 카드의 도움말: AI가 하는 일, 대표가 볼 것, 승인 기준 (docs/03-agent-pipeline.md 2절) */
export const STAGE_HELP: Record<Stage, { ai: string; look: string; approve: string }> = {
  concept: {
    ai: "고른 소재와 장르, 메모를 보고 기획안 3개를 써요. 제목, 로그라인, 뿌리를 쓰는 방식, 세계 규칙, 시즌 1 줄거리, 기존 작품과 겹치는지 점검한 결과가 들어 있어요.",
    look: "소재를 빼면 이야기가 무너지는지(R-2), 유명 작품과 겹치지 않는지(R-6), 첫 화가 바로 궁금한지 보세요.",
    approve: "마음에 드는 안의 '이 안으로 확정'을 누르면 그 안만 남겨 승인돼요. 고칠 곳이 있으면 '직접 고치기'로 다듬어요. 섞고 싶으면 'A안 설정에 C안 주인공'처럼 지시를 적어 다시 생성해요.",
  },
  story: {
    ai: "확정된 기획안으로 작품의 끝부터 정해요: 총 화수, 1부·2부·3부 나누기(부마다 화 범위·목표·전환점), 결말, 주요 인물의 시작과 끝 모습, 떡밥마다 회수할 화. 그다음 1부의 회차별 한 줄 요약, 회차 끝 절단 배치, 설정 장부를 만들어요.",
    look: "결말이 마음에 드는지, 부마다 목표가 다른지, 1~3화에 훅이 있는지, 답답한 전개가 2화 넘게 이어지지 않는지, 모든 떡밥에 회수 화가 있는지 보세요.",
    approve: "승인하면 이 결말과 부 구성이 모든 회차의 기준이 돼요. 이미 연재 중인 작품은 '기존 회차 내용은 그대로 두고 결말과 부 구성을 더해 줘'라고 지시해 다시 생성하세요.",
  },
  characters: {
    ai: "인물마다 결핍, 원하는 것, 말투, 호칭 관계, 시대에 맞는 이름, 외모 명세를 써요.",
    look: "대사만 읽어도 누가 말하는지 구분되는지, 이름과 복식이 시대에 맞는지 보세요.",
    approve: "인물을 고치면 스토리의 이름·관계도 다시 맞춰야 할 수 있어요. 승인하면 화풍 단계가 열려요.",
  },
  research: {
    ai: "①~③ 승인 내용을 읽고 작품에 나오는 옷, 머리 모양, 관모, 무기·도구, 건물, 동물·요괴의 시대 고증을 항목별로 정리해요. 항목마다 맞는 생김새(영어, 구조까지), 그림 모델이 잘 틀리는 모습, 위키미디어 공용의 자유 이용 실물 사진을 붙여요.",
    look: "항목의 생김새가 작품 시대와 맞는지, 붙은 사진이 그 시대 실물인지 보세요. 맞지 않는 사진이 있으면 지시에 적어 다시 만들어요.",
    approve: "승인하면 ④ 화풍, ④+ 인물 시트, ⑦ 작화와 모든 검사가 이 자료를 기준으로 그려요. 화풍 단계는 선과 채색만 정해요.",
  },
  style: {
    ai: "기획안의 톤과 소재의 시각 요소로 화풍 후보 3개를 만들어요. 선, 채색, 명암, 팔레트, 배경 처리, 금지 요소가 화풍 카드에 들어가요.",
    look: "작품 분위기와 맞는지, 일본·중국풍이 섞이지 않았는지(R-5) 보세요.",
    approve: "하나를 골라 승인하면 회차 제작을 시작할 수 있어요.",
  },
  sheets: {
    ai: "먼저 칼·도구, 시대 옷차림, 주인공 머리 모양을 부품마다 후보 4장씩 싸게 그리고 고증 문제를 표시해요. 대표가 부품을 골라 잠그면, 잠근 부품 그림만 참고로 인물 시트를 조합하고 부품마다 잠근 그림과 같은지(✓·✗) 검사해요.",
    look: "부품 고르기에서 칼·옷·머리 모양이 시대에 맞는 후보를 크게 보며 고르세요. 인물 시트에서는 부품 ✓·✗와 정면·측면·뒷모습이 같은 사람인지 보세요.",
    approve: "부품을 모두 잠그고 인물 시트를 그린 뒤에 승인할 수 있어요. 승인하면 ⑦ 작화가 모든 회차에서 이 시트를 그대로 써요.",
  },
  part: {
    ai: "승인한 스토리의 결말·부 구성과 줄거리 장부(지금까지 일어난 일, 열린 떡밥, 호칭·관계, 인물 상태)를 읽고 다음 부의 회차별 한 줄 요약, 절단 배치, 이번 부에 회수할 떡밥을 써요. 첫 줄에 '범위: 31~60화'처럼 화 범위를 적어요.",
    look: "앞 부에서 이어지는지, 이번 부의 목표와 전환점이 스토리의 부 구성과 같은지, 회수 예정 떡밥이 빠지지 않았는지 보세요.",
    approve: "승인하면 그 범위의 회차가 이 요약을 따라 만들어져요. 부가 끝나기 몇 화 전에 다음 부를 설계해 두세요. 한 번 약 $0.3~0.6.",
  },
  plot: {
    ai: "결말·부 설계, 1화부터의 줄거리 장부, 이전 회차 대본을 읽고 이번 회차의 전개 설계표(훅, 박자, 절단, 떡밥)와 장면별 대본을 써요.",
    look: "앞 회차와 설정이 어긋나지 않는지, 대사가 말풍선에 들어갈 길이인지, 금지 표현이 없는지 보세요.",
    approve: "대사는 직접 고치기로 바로 다듬을 수 있어요. 고친 내용은 제작 원장에 남아요.",
  },
  storyboard: {
    ai: "확정 대본을 컷으로 나눠요. 컷마다 샷 크기, 각도, 세로 길이, 인물 위치, 표정, 대사, 효과음, 그림 지시문이 들어가요.",
    look: "같은 샷이 3번 연속되지 않는지, 스크롤을 내리며 드러나는 장면이 있는지, 컷 수가 적당한지 보세요.",
    approve: "승인하면 작화가 컷마다 이 지시문대로 그려요. 여기서 고치는 게 그림을 다시 그리는 것보다 싸요.",
  },
  art: {
    ai: "컷마다 후보를 그리고 자동 결함 검사로 가장 좋은 그림을 골라요. 기준에 못 미치면 지시문을 고쳐 다시 그려요.",
    look: "'확인 필요' 표시가 붙은 컷, 인물 얼굴과 의상이 시트와 같은지, 손·글자 같은 결함이 없는지 보세요.",
    approve: "마음에 안 드는 컷만 골라 다시 그릴 수 있어요. 비용이 가장 많이 드는 단계예요.",
  },
  lettering: {
    ai: "얼굴과 손을 가리지 않게 말풍선 위치를 정하고 한국어·영어 대사와 효과음을 배치해요. 글자는 그림에 굽지 않아요.",
    look: "읽는 순서가 자연스러운지, 영어 대사가 말풍선 밖으로 넘치지 않는지 보세요.",
    approve: "자동 검사를 통과하면 검수 단계로 넘어가요.",
  },
  review: {
    ai: "고정 채점표로 회차 점수를 매기고 고칠 점을 정리해요. 수정은 최대 2라운드예요.",
    look: "실제 독자 화면처럼 한국어·영어로 한 번씩 읽어 보세요.",
    approve: "최종 승인하면 회차를 공개 예약할 수 있어요. 반려하면 어느 단계로 돌려보낼지 고를 수 있어요.",
  },
  manuscript: {
    ai: "승인한 회차 플롯, 인물, 고증 자료와 지난 회 끝부분을 읽고 웹소설 본문을 써요. 지침으로 스스로 점검하고, 분량이 4,500~6,500자를 벗어나면 한 번 고쳐 써요.",
    look: "첫 문단이 바로 궁금한지, 지난 회와 이어지는지, 마지막 문단이 다음 화를 누르게 하는지 보세요.",
    approve: "승인하면 ⑦ 퇴고·교정이 자동으로 시작돼요. 직접 고친 문장도 그대로 교정에 들어가요. 퇴고본이 이미 있을 때 집필을 직접 고치면 고친 원고로 퇴고를 다시 해요(Claude 한 번, 약 $0.3). 공개한 회차는 퇴고본을 직접 고쳐 주세요.",
  },
  copyedit: {
    ai: "맞춤법, 문체, 분량, 반복 표현, 앞 회차와의 설정 충돌, 금지 소재를 검사하고 고친 본문을 만들어요. 고친 곳마다 이유를 적어요.",
    look: "색으로 표시한 고친 곳만 읽어 보세요. 금지 소재 경고가 있으면 반드시 확인하세요.",
    approve: "승인이 이 회차의 한국어 최종 검수예요. 승인하면 ⑧ 영어판이 자동으로 시작돼요(회차당 약 $0.7~0.9). 마음에 들지 않으면 지시를 적어 다시 교정하거나 ⑥ 집필로 돌아가세요.",
  },
  translate: {
    ai: "승인한 퇴고본을 미국 독자가 읽는 자연스러운 영어 소설 문장으로 옮겨요. 인물 이름과 용어는 지난 회 영어판의 용어집을 그대로 따르고, 뜻이 빠지거나 더해진 곳은 메모로 남겨요. 옮긴 뒤 미국 원어민 편집자 눈으로 한 번 더 읽어 어색한 문장만 고쳐요(고친 곳은 화면에 보여요). 회차당 약 $0.7~0.9 들어요.",
    look: "'대표 확인' 메모와 용어집을 먼저 보세요. 이름·호칭·문화 용어가 지난 회와 같은지, 문단 수가 한국어판과 비슷한지 보세요.",
    approve: "승인하면 영어 독자에게 이 본문이 보여요. 이미 공개한 회차면 승인하는 즉시 영어판이 붙어요. 한국어 공개는 이 단계를 기다리지 않아요.",
  },
};

/** 작품 밖에서 도는 작업 (작업 큐 표시용) */
export type JobType =
  | Stage
  | "scout"
  | "source_fill"
  | "series_meta"
  | "episode_meta"
  | "style_scout"
  | "cover"
  | "ledger"
  | "author_style"
  | "promo_shots"
  | "promo_render";
export const JOB_LABEL: Record<JobType, string> = {
  ...Object.fromEntries(Object.entries(STAGE_INFO).map(([k, v]) => [k, `${v.no} ${v.label}`])),
  scout: "소재 발굴 (시장 분석)",
  source_fill: "소재 AI로 채우기",
  series_meta: "연재 설정 AI로 채우기",
  episode_meta: "회차 제목 가져오기",
  style_scout: "어울리는 웹툰 화풍 찾기",
  cover: "AI 표지 그리기",
  ledger: "줄거리 장부 정리",
  author_style: "작가 스타일 후보 만들기",
  promo_shots: "홍보 영상 컷 그리기",
  promo_render: "홍보 영상 만들기",
} as Record<JobType, string>;

/** 단계마다 함께 읽는 다른 에이전트의 지침 (말풍선은 영어 대사 지침도 따라요) */
export const EXTRA_GUIDELINE_AGENTS: Partial<Record<Stage, string[]>> = {
  sheets: ["character"],
  lettering: ["translator_en"],
};

/** 형식까지 따진 추가 지침. 웹소설은 글 단계마다 '웹소설 작가' 지침을 함께 읽어서 컷·말풍선 대신 문장으로 써요. */
export function extraGuidelineAgents(stage: Stage, format: SeriesFormat = "webtoon"): string[] {
  const base = EXTRA_GUIDELINE_AGENTS[stage] ?? [];
  if (format !== "novel") return base;
  if (["concept", "story", "characters", "part", "plot", "copyedit"].includes(stage)) return [...base, "novelist"];
  return base;
}

/** 각 단계가 입력으로 쓰는 앞 단계 (승인된 결과물이 있어야 시작 가능) */
export const UPSTREAM: Record<Stage, Stage[]> = {
  concept: [],
  story: ["concept"],
  characters: ["story"],
  research: ["concept", "story", "characters"],
  style: ["characters", "research"],
  sheets: ["characters", "style", "research"],
  part: ["story", "characters"],
  plot: ["story", "characters"],
  storyboard: ["plot"],
  art: ["storyboard", "style", "characters", "sheets", "research"],
  lettering: ["art", "plot"],
  review: ["lettering"],
  manuscript: ["plot", "characters", "research"],
  copyedit: ["manuscript"],
  translate: ["copyedit"],
};

export function isSeriesStage(stage: Stage): boolean {
  return SERIES_STAGES.includes(stage);
}

/** 이 단계를 입력으로 쓰는 단계들 (직접). 그 형식에서 쓰는 단계만 */
export function directDownstream(stage: Stage, format: SeriesFormat = "webtoon"): Stage[] {
  return stagesFor(format).filter((s) => UPSTREAM[s].includes(stage));
}

/** 이 단계가 바뀌면 낡음 표시해야 하는 모든 뒤 단계 (간접 포함, 파이프라인 순서) */
export function allDownstream(stage: Stage, format: SeriesFormat = "webtoon"): Stage[] {
  const out = new Set<Stage>();
  const walk = (s: Stage) => {
    for (const d of directDownstream(s, format)) {
      if (!out.has(d)) {
        out.add(d);
        walk(d);
      }
    }
  };
  walk(stage);
  return stagesFor(format).filter((s) => out.has(s));
}

/** 입력 결과물들의 지문. 순서와 상관없이 같은 입력이면 같은 값 */
export function inputHash(artifactIds: string[]): string {
  const sorted = [...new Set(artifactIds)].sort();
  return createHash("sha256").update(sorted.join("|")).digest("hex").slice(0, 16);
}

export type LatestArtifact = { id: string; stage: Stage; status: ArtifactStatus };

export type StageState =
  | "locked" // 앞 단계가 승인되지 않음
  | "ready" // 시작할 수 있음
  | "generating"
  | "pending_review"
  | "approved"
  | "stale"
  | "rejected"
  | "failed";

export function isApproved(a?: LatestArtifact): boolean {
  return !!a && (a.status === "approved" || a.status === "edited");
}

/**
 * 단계별 화면 상태. latest는 단계마다 가장 최근 결과물.
 * 작품 단계와 회차 단계를 함께 넘기면 회차 단계의 잠금까지 계산해요.
 */
export function stageStates(
  stages: Stage[],
  latest: Partial<Record<Stage, LatestArtifact>>,
): Record<Stage, StageState> {
  const result = {} as Record<Stage, StageState>;
  for (const s of stages) {
    const a = latest[s];
    const upstreamOk = UPSTREAM[s].every((u) => isApproved(latest[u]));
    if (!a) {
      result[s] = upstreamOk ? "ready" : "locked";
      continue;
    }
    if (a.status === "edited") result[s] = "approved";
    else result[s] = a.status;
  }
  return result;
}

export function canStart(stage: Stage, latest: Partial<Record<Stage, LatestArtifact>>): boolean {
  const a = latest[stage];
  if (a?.status === "generating") return false;
  return UPSTREAM[stage].every((u) => isApproved(latest[u]));
}

export function canApprove(a?: LatestArtifact): boolean {
  return !!a && (a.status === "pending_review" || a.status === "stale");
}

/** 승인 후 자동으로 큐에 넣을 다음 단계 (같은 범위 안에서, 입력이 모두 승인된 것만) */
export function nextToEnqueue(
  approvedStage: Stage,
  latest: Partial<Record<Stage, LatestArtifact>>,
  format: SeriesFormat = "webtoon",
): Stage[] {
  const scope = isSeriesStage(approvedStage) ? seriesStagesFor(format) : episodeStagesFor(format);
  return directDownstream(approvedStage, format).filter(
    (d) =>
      scope.includes(d) &&
      !OPTIONAL_STAGES.includes(d) &&
      !latest[d] &&
      UPSTREAM[d].every((u) => u === approvedStage || isApproved(latest[u])),
  );
}

/**
 * 회차 순서 잠금: ⑤ 회차 플롯은 바로 앞 회차의 플롯이 승인된 뒤에만 시작해요.
 * 앞 회차를 모른 채 쓰면 같은 사건이 되풀이되거나 이야기가 건너뛰어요. 1화와 앞 회차가 없는 경우는 막지 않아요.
 * 막을 때는 대표에게 보일 이유를, 아니면 null을 돌려줘요.
 */
export function episodeOrderBlock(
  stage: Stage,
  number: number,
  prev: { number: number; plotApproved: boolean; ledgerBusy?: boolean } | null,
): string | null {
  if (stage !== "plot" || number <= 1 || !prev) return null;
  if (!prev.plotApproved) {
    return `${prev.number}화의 ⑤ 회차 플롯을 먼저 승인해 주세요. 앞 회차를 모른 채 쓰면 사건이 겹치거나 이야기가 건너뛰어요.`;
  }
  if (prev.ledgerBusy) {
    return `${prev.number}화까지의 줄거리 장부를 정리하는 중이에요. 1~2분 뒤에 다시 눌러 주세요.`;
  }
  return null;
}

export const STATE_LABEL: Record<StageState, string> = {
  locked: "대기",
  ready: "시작 가능",
  generating: "생성 중",
  pending_review: "검토 대기",
  approved: "승인",
  stale: "낡음",
  rejected: "반려",
  failed: "실패",
};

/** 작화 모델 비교 시험에 쓰는 그림 모델. 작업 서버 images.IMAGE_MODELS와 같아야 해요. 가격은 어림값이에요. */
export const IMAGE_MODELS = [
  { id: "fal-ai/nano-banana-pro", label: "Nano Banana Pro (기본)", price: 0.15 },
  { id: "fal-ai/nano-banana", label: "Nano Banana (저가)", price: 0.04 },
  { id: "fal-ai/bytedance/seedream/v4", label: "Seedream 4", price: 0.03 },
] as const;
export const imageModelLabel = (id?: string | null) => IMAGE_MODELS.find((m) => m.id === id)?.label ?? "기본 모델";

/** ④+ 승인 관문: 주인공 시트에 치명 결함(잠근 부품과 다름 포함)이 남아 있으면 그 이름들을 돌려줘요.
 *  틀린 시트를 승인하면 ⑦ 작화가 모든 컷에서 그 실수를 따라 그려서, 컷을 몇 번 다시 그려도 떨어져요. */
export function sheetBlockers(body: unknown): string[] {
  const b = body as { characters?: { name?: string; id?: string; role?: string; defects?: { severity?: string }[] }[] } | null;
  return (b?.characters ?? [])
    .filter((c) => c.role === "main" && (c.defects ?? []).some((d) => d.severity === "critical"))
    .map((c) => c.name || c.id || "?");
}

/** 컷 하나를 그리고 검사하는 어림 비용: 그림 최대 2장 + 검사 2번(장당 약 $0.07). */
export const CHECK_COST_PER_IMAGE = 0.07;

/** ⑦ '나머지 그리기' 관문: 시험 컷 합격률과 나머지를 그리는 어림 비용.
 *  시험 컷이 하나도 합격하지 못하면 나머지도 같은 문제로 떨어질 가능성이 높아 막아요. */
export function restGate(
  body: unknown,
  pendingCount: number,
): { passed: number; total: number; estimate: number; blocked: boolean } {
  const b = body as { panels?: { index: number; passed?: boolean; score?: number }[]; test_panels?: number[]; model?: string | null } | null;
  const tests = new Set(b?.test_panels ?? []);
  const checked = (b?.panels ?? []).filter((p) => tests.has(p.index) && typeof p.score === "number");
  const passed = checked.filter((p) => p.passed).length;
  const price = IMAGE_MODELS.find((m) => m.id === b?.model)?.price ?? IMAGE_MODELS[0].price;
  const estimate = Math.round(pendingCount * 2 * (price + CHECK_COST_PER_IMAGE) * 100) / 100;
  return { passed, total: checked.length, estimate, blocked: checked.length > 0 && passed === 0 };
}

/**
 * 대표가 앞 단계를 직접 고쳐 저장했을 때, 이미 만든 뒤 단계 중 고친 글로 바로 다시 돌릴 단계.
 * 처음 승인할 때 자동으로 시작하는 단계와 같은 것만, 글만 다루는 싼 단계만 둬요 (그림 단계는 비용이 커서 대표가 직접 다시 생성).
 * ⑥ 집필을 고치면 ⑦ 퇴고·교정을 고친 원고로 다시 해요 (Claude 한 번, 약 $0.3).
 */
export const RERUN_ON_EDIT: Partial<Record<Stage, Stage[]>> = { manuscript: ["copyedit"] };

export function rerunOnEdit(edited: Stage, format: SeriesFormat = "webtoon"): Stage[] {
  const scope = stagesFor(format);
  return (RERUN_ON_EDIT[edited] ?? []).filter((s) => scope.includes(s) && UPSTREAM[s].includes(edited));
}

const norm = (s: unknown) => (typeof s === "string" ? s.replace(/\r\n/g, "\n").trim() : "");

/**
 * 퇴고본이 지금의 집필 원고로 만든 것인지. 퇴고본은 만들 때 읽은 원고를 original에 남겨요.
 * 다르면 대표가 집필을 고친 뒤라, 이 퇴고본을 승인하면 고친 문장이 빠진 채 공개돼요.
 */
export function copyeditOutdated(copyeditBody: unknown, manuscriptBody: unknown): boolean {
  const original = (copyeditBody as { original?: unknown } | null)?.original;
  const current = (manuscriptBody as { markdown?: unknown } | null)?.markdown;
  if (typeof original !== "string" || typeof current !== "string") return false;
  return norm(original) !== norm(current);
}
