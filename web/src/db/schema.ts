import {
  pgTable,
  pgEnum,
  uuid,
  text,
  integer,
  jsonb,
  timestamp,
  boolean,
  numeric,
  primaryKey,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const ts = () => ({
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/* ─── 소재 라이브러리 (02번 지침 1.1) ─── */

export const sourceCategory = pgEnum("source_category", [
  "folktale", // 설화·신화
  "history_event", // 역사 사건
  "history_person", // 역사 인물
  "folk_belief", // 민속 신앙
  "creature", // 요괴·신
  "place", // 장소
  "custom", // 풍속
]);

export const sources = pgTable("sources", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  category: sourceCategory("category").notNull(),
  era: text("era").notNull().default(""),
  summary: text("summary").notNull().default(""),
  rules: jsonb("rules").$type<string[]>().notNull().default([]),
  visualNotes: text("visual_notes").notNull().default(""),
  references: jsonb("references").$type<string[]>().notNull().default([]),
  caution: text("caution").notNull().default(""),
  overlapWorks: jsonb("overlap_works").$type<string[]>().notNull().default([]),
  ...ts(),
});

/* ─── 지침 (03번 5절): 전체 < 장르 < 작품 < 회차 ─── */

export const guidelineScope = pgEnum("guideline_scope", ["global", "genre", "series", "episode"]);

export const agentKind = pgEnum("agent_kind", [
  "planner", // 기획
  "story", // 스토리
  "character", // 캐릭터
  "art_director", // 작화 디렉터
  "storyboard", // 콘티
  "artist", // 작화
  "letterer", // 레터링
  "translator_en", // 영어 대사
  "reviewer", // 검수
  "novelist", // 웹소설 작가 (07번)
  "copyeditor", // 웹소설 퇴고·교정
]);

export type GuidelineRule = { code: string; text: string };
export type GuidelineBody = {
  role: string;
  rules: GuidelineRule[];
  banned: string[];
  outputFormat: string;
  examples: string;
};

export const guidelines = pgTable(
  "guidelines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    scope: guidelineScope("scope").notNull(),
    scopeRef: text("scope_ref").notNull().default(""), // 장르 이름, 작품 id, 회차 id
    agent: agentKind("agent").notNull(),
    title: text("title").notNull(),
    currentVersion: integer("current_version").notNull().default(1),
    ...ts(),
  },
  (t) => [uniqueIndex("guidelines_scope_agent").on(t.scope, t.scopeRef, t.agent)],
);

export const guidelineVersions = pgTable(
  "guideline_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    guidelineId: uuid("guideline_id")
      .notNull()
      .references(() => guidelines.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    body: jsonb("body").$type<GuidelineBody>().notNull(),
    note: text("note").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("guideline_versions_gv").on(t.guidelineId, t.version)],
);

/* ─── 작품 ─── */

export const seriesStatus = pgEnum("series_status", [
  "planning",
  "production",
  "serializing",
  "hiatus",
  "completed",
]);

export type SeriesBrief = {
  tone: string;
  ageRating: "all" | "12" | "15" | "18";
  audience: string;
  memo: string;
  /** 작화에 쓸 그림 모델 (모델 비교 시험에서 대표가 고름). 없으면 작업 서버 기본값 */
  imageModel?: string;
  /** 대표가 올린 참고 웹툰 캡처 (비공개 저장소 키). ④ 화풍에서 기준 값 분석에만 써요 */
  styleRefs?: string[];
  /** 대표가 직접 그렸거나 권리를 가진 그림 (비공개 저장소 키, 3장까지). 그림 모델이 직접 보고 따라 그려요 */
  ownArt?: string[];
  /** ④+ 인물 시트를 그릴 때 참조로 넣는 고증 참고 그림 (비공개 보관, S3 키). 유물·복식 사진 등 */
  historyRefs?: string[];
  /** 회차 하나에 쓸 수 있는 제작비 상한 (달러). 넘으면 그 회차의 새 작업을 시작하지 않아요. 없으면 40 */
  episodeBudgetUsd?: number;
  /** AI가 ①~③에 맞춰 찾은 시장 웹툰과 화풍 특징. 특징만 화풍 후보에 쓰고 이름·그림은 그림 모델에 보내지 않아요 */
  styleSuggestions?: { at: string; works: StyleWork[] };
  /** styleSuggestions.works 중 대표가 고른 번호 (최대 3개) */
  styleChoice?: number[];
  /** AI 표지 후보 (작업기가 그림 한 장마다 바로 저장해요). 대표가 고르면 series.coverUrl이 돼요 */
  coverAI?: { jobId: string; prompt: string; idea: string; images: string[]; direction?: string; done?: boolean; at: string };
  /** 문체·난이도 설정. 없으면 예전처럼 작품 톤만 따라요 */
  voice?: VoiceProfile;
  /** 문체 프로필이 없는 작품의 용어 풀이 (프로필이 있으면 voice.glossary를 써요) */
  glossary?: { term: string; meaning: string }[];
  /** 대표가 이 작품에서 지운 단어 풀이. 기본 사전 말도 숨기고, 자동으로 다시 넣지 않아요. meaning은 되돌릴 때 써요 (기본 사전 말이면 빈칸) */
  glossHidden?: { term: string; meaning: string }[];
  /** 웹소설 작가 스타일 설계서 (docs/08). 정하면 집필·다듬기·퇴고·점검·영어판이 이 목소리를 따라요. 없으면 예전과 같아요 */
  authorStyle?: AuthorStyle;
  /** 작가 스타일 후보 (작업기가 후보·시험 문단 하나마다 바로 저장해요). 대표가 하나를 고르면 authorStyle이 돼요 */
  authorStyleDraft?: AuthorStyleDraft;
};

export type AuthorPov = "first" | "third" | "third_multi" | "omniscient";
export type AuthorTense = "past" | "present";
/** 서술 문장 리듬 목표값. 작업기가 결과 글을 재서 문체 일치도를 매겨요 */
export type AuthorMetrics = {
  avg_lo: number;
  avg_hi: number;
  short_max: number;
  past_max: number;
  dialogue_lo: number;
  dialogue_hi: number;
  para_lo: number;
  para_hi: number;
};
export type AuthorStyle = {
  name: string;
  pitch: string;
  pov: AuthorPov;
  tense: AuthorTense;
  narrator: string;
  endings: string;
  paragraph: string;
  dialogue: string;
  senses: string;
  inner: string;
  vocabulary: string;
  humor: string;
  structure: string;
  signatures: string[];
  avoid: string[];
  metrics: AuthorMetrics;
  /** 이 작가의 목소리로 쓴 예시 문단. 모든 회차가 이 문단을 목소리 기준으로 삼아요 */
  exemplar: string;
  /** 어디서 왔는지: 후보에서 고름(ai) / 직접 씀(custom) */
  source?: "ai" | "custom";
  at?: string;
};
export type AuthorMatch = { total: number; items: { key: string; label: string; score: number; max: number; note: string }[]; tics: Record<string, number>; author: string };
/** preset: 출발한 장르별 개성 카드 key ('sample' = 대표의 글에서 뽑음) */
export type AuthorCandidate = AuthorStyle & { passage?: string; passage_error?: string; match?: AuthorMatch | null; preset?: string };
export type AuthorStyleDraft = {
  jobId: string;
  scene: { title: string; summary: string };
  candidates: AuthorCandidate[];
  direction?: string;
  fromSample?: boolean;
  done?: boolean;
  at: string;
};

/** 작품 문체 프로필 (문체·난이도 설정). 모든 글 단계가 읽어요. 기준표는 lib/voice-data.json */
export type VoiceStyle = "plain" | "colloquial" | "classical" | "lyrical" | "hardboiled" | "humor";
export type VoicePart = { style?: VoiceStyle | ""; level?: number };
/** 인물 말투 카드: 대사가 회차마다 같은 말투로 이어지게 해요 */
export type SpeechCard = {
  name: string;
  politeness: "formal" | "casual" | "mixed" | "";
  dialect: string;
  archaic: boolean;
  tics: string;
  sample: string;
};
export type VocabMode = "easy" | "level" | "keep";
export type VocabSettings = {
  level?: number;
  hanja?: VocabMode;
  jargon?: VocabMode;
  occult?: VocabMode;
  /** 늘 쉬운 말로 바꿀 말 (easy는 비워도 돼요) */
  simplify?: { word: string; easy: string }[];
  /** 바꾸지 말 말 (작품 용어) */
  keep?: string[];
};

export type VoiceProfile = {
  /** 비우면 작품 톤을 따라요 */
  style: VoiceStyle | "";
  /** 어휘 난이도 1~5단계 */
  level: number;
  /** 대표가 직접 쓴 문체 샘플 문단. 에이전트가 이 문체를 따라 써요 */
  sample?: string;
  /** 웹툰: 대사·내레이션·효과음 따로 (비우면 작품 기본값) */
  parts?: { dialogue?: VoicePart; narration?: VoicePart; sfx?: VoicePart };
  /** 어휘 세부 조정: 어휘 단계(비우면 level과 같음), 종류별 방식, 대표가 고른 단어 목록 (lib/voice.ts vocabOf) */
  vocab?: VocabSettings;
  /** 웹툰: 장면 분위기별 작화 톤 프리셋. on일 때만 컷 지시에 들어가요 */
  artTone?: { on: boolean; map?: Record<string, string> };
  speech?: SpeechCard[];
  /** 작품 용어 풀이. 독자가 길게 누르면 뜻이 보여요 */
  glossary?: { term: string; meaning: string }[];
  /** 작업기가 집필 다듬기에서 자동으로 넣은 적 있는 용어. 대표가 지운 말을 다시 넣지 않으려고 기억해요 */
  glossaryAutoSeen?: string[];
};

export type StyleWork = {
  title: string;
  platform: string;
  author: string;
  url: string;
  why: string;
  traits: Record<string, string | number>;
  /** true면 공식 대표 이미지를 AI가 직접 보고 잰 값, false면 글로 추정한 값 */
  measured?: boolean;
};

export const series = pgTable("series", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  title: text("title").notNull(),
  titleEn: text("title_en").notNull().default(""),
  genre: text("genre").notNull(),
  // 태그: 장르 위에 얹는 이야기 설정 key 목록 (lib/labels TAGS, 3개까지). 글 단계가 태그 규칙을 따르고 독자 탐색에서 고를 수 있어요
  tags: jsonb("tags").$type<string[]>().notNull().default([]),
  // 작품 형식: webtoon | novel (07번). 형식마다 제작 단계가 달라요
  format: text("format").$type<"webtoon" | "novel">().notNull().default("webtoon"),
  status: seriesStatus("status").notNull().default("planning"),
  brief: jsonb("brief").$type<SeriesBrief>().notNull(),
  logline: text("logline").notNull().default(""),
  rootNote: text("root_note").notNull().default(""),
  coverUrl: text("cover_url").notNull().default(""),
  // 독자 화면용 공개 정보 (한국어·영어)
  loglineEn: text("logline_en").notNull().default(""),
  rootNoteEn: text("root_note_en").notNull().default(""),
  // 연재 요일: mon, tue, ... sun
  scheduleDays: jsonb("schedule_days").$type<string[]>().notNull().default([]),
  // 작화·회차 플롯 등 게이트를 자동 승인으로 바꿀 단계 목록
  autoApprove: jsonb("auto_approve").$type<string[]>().notNull().default([]),
  // 독자 화면 판매 설정. paid가 false면 모든 회차 무료 (오픈 베타)
  paid: boolean("paid").notNull().default(false),
  freeEpisodes: integer("free_episodes").notNull().default(3),
  waitFree: boolean("wait_free").notNull().default(true),
  // 기다무에서 빼는 최신 회차 수 (웹툰 3, 매일 연재 웹소설 10). 선공개 등불 값 (웹툰 5, 웹소설 2)
  waitFreeExclude: integer("wait_free_exclude").notNull().default(3),
  earlyPrice: integer("early_price").notNull().default(5),
  // 대여권 작품: 유료 회차를 등불 소장 대신 대여권(24시간)·패스·기다무로만 열어요. 이미 소장한 회차는 그대로예요
  rental: boolean("rental").notNull().default(false),
  // 스튜디오 '더미 채우기'로 만든 IR용 샘플 작품. '더미 모두 삭제'가 이 표시만 보고 지워요
  isDummy: boolean("is_dummy").notNull().default(false),
  ...ts(),
});

export const seriesSources = pgTable(
  "series_sources",
  {
    seriesId: uuid("series_id")
      .notNull()
      .references(() => series.id, { onDelete: "cascade" }),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => sources.id, { onDelete: "restrict" }),
    role: text("role").notNull().default("engine"), // engine | motif | setting
  },
  (t) => [primaryKey({ columns: [t.seriesId, t.sourceId] })],
);

export const episodeStatus = pgEnum("episode_status", [
  "draft",
  "review",
  "approved",
  "scheduled",
  "published",
]);

export const episodes = pgTable(
  "episodes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    seriesId: uuid("series_id")
      .notNull()
      .references(() => series.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    title: text("title").notNull().default(""),
    titleEn: text("title_en").notNull().default(""),
    logline: text("logline").notNull().default(""),
    status: episodeStatus("status").notNull().default("draft"),
    publishAt: timestamp("publish_at", { withTimezone: true }),
    // 유료 작품에서 이 회차를 소장하는 값 (등불). 선공개 회차는 기다무로 열 수 없어요
    priceCoins: integer("price_coins").notNull().default(3),
    earlyAccess: boolean("early_access").notNull().default(false),
    ...ts(),
  },
  (t) => [uniqueIndex("episodes_series_number").on(t.seriesId, t.number)],
);

/** 독자에게 보여주는 회차 공개본. 검수를 통과한 말풍선 결과를 언어별로 굳혀 둬요. */
export type PublishedBubble = {
  shape: "speech" | "thought" | "shout" | "whisper" | "narration";
  text: string;
  box: { x: number; y: number; w: number; h: number };
  tail: { x: number; y: number } | null;
};
export type PublishedPanel = {
  index: number;
  image: string; // 미디어 키
  gapBefore: "none" | "normal" | "long";
  /** 이어지는 긴 세로 컷: 이 컷 위쪽 overlap(높이 비율)만큼이 앞 컷 아래에 겹쳐요. margin은 겹치는 길이(가로 폭 대비 %) */
  join?: { overlap: number; margin: number };
  /** 뷰어가 그림 위에 얹는 연출 효과 (집중선, 속도선, 번쩍임) */
  effect?: "focus" | "speed" | "flash";
  bubbles: PublishedBubble[];
  sfx: { text: string; x: number; y: number; size: number; angle: number } | null;
  /** 화면낭독기용 장면 설명 (그림 대체텍스트). 예전 공개본에는 없어요 */
  alt?: string;
};

export const episodeAssets = pgTable(
  "episode_assets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    episodeId: uuid("episode_id")
      .notNull()
      .references(() => episodes.id, { onDelete: "cascade" }),
    locale: text("locale").notNull(), // ko | en
    panels: jsonb("panels").$type<PublishedPanel[]>().notNull(),
    sourceArtifactId: uuid("source_artifact_id"),
    ...ts(),
  },
  (t) => [uniqueIndex("episode_assets_episode_locale").on(t.episodeId, t.locale)],
);

/** 웹소설 회차 공개본: 승인된 퇴고본을 문단 목록으로 굳혀 둬요 (07번 2단계). 독자는 이것만 읽어요. */
export const episodeTexts = pgTable(
  "episode_texts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    episodeId: uuid("episode_id")
      .notNull()
      .references(() => episodes.id, { onDelete: "cascade" }),
    locale: text("locale").notNull(), // ko | en
    paragraphs: jsonb("paragraphs").$type<string[]>().notNull(),
    chars: integer("chars").notNull().default(0),
    readMinutes: integer("read_minutes").notNull().default(0),
    sourceArtifactId: uuid("source_artifact_id"),
    ...ts(),
  },
  (t) => [uniqueIndex("episode_texts_episode_locale").on(t.episodeId, t.locale)],
);

/* ─── 제작 파이프라인 (03번) ─── */

export const stage = pgEnum("stage", [
  // 작품 단위
  "concept", // ① 장르·소재 → 기획안
  "story", // ② 스토리
  "characters", // ③ 인물
  "research", // ③+ 고증 자료 (옷·머리·무기·건물의 시대 고증과 실물 사진)
  "style", // ④ 화풍
  "sheets", // ④+ 인물 시트 (작품 전체가 쓰는 설정화)
  "part", // ②+ 다음 부 설계 (결말을 기준으로 다음 부의 회차별 요약). 부마다 한 번씩, 대표가 원할 때
  // 회차 단위
  "plot", // ⑤ 회차 플롯(대본)
  "storyboard", // ⑥ 콘티
  "art", // ⑦ 작화
  "lettering", // ⑧ 말풍선
  "review", // ⑨ 검수
  // 웹소설 회차 단위 (07번): ⑤ 회차 플롯 → ⑥ 집필 → ⑦ 퇴고·교정
  "manuscript", // ⑥ 집필
  "copyedit", // ⑦ 퇴고·교정
  "translate", // ⑧ 영어판 (퇴고본을 영어로)
  // 작품 밖 작업 (작품 없이 돌아요, jobs.type에만 써요)
  "scout", // 시장 분석 소재 발굴
  "source_fill", // 소재 이름만 보고 나머지 칸 채우기
  "series_meta", // 승인한 기획·스토리·인물로 연재 설정(제목, 소개, 뿌리 노트) 채우기
  "episode_meta", // 승인한 스토리의 회차 요약으로 회차 제목(한·영)과 한 줄 요약 채우기
  "style_scout", // 승인한 기획·스토리·인물에 맞는 시장 웹툰을 찾아 화풍 특징 정리 (④ 화풍 참고)
  "cover", // 승인한 기획·스토리·인물로 표지 그림 후보 그리기 (웹툰·웹소설 공통)
  "ledger", // 줄거리 장부: 회차 플롯을 승인할 때마다 지금까지 줄거리·열린 떡밥·호칭·인물 상태를 정리
  "author_style", // 웹소설 작가 스타일 후보 3개 + 같은 장면 시험 문단 (docs/08 작가 스타일)
  // 홍보 영상 (09번): 콘티 → (웹소설) 인물 카드 → 홍보 컷 정지 그림, 그다음 대표가 고른 컷만 영상으로
  "promo_shots",
  "promo_render",
]);

/** 줄거리 장부 (docs/02 8장). 회차 플롯을 승인할 때마다 그 회차까지의 상태를 한 줄씩 쌓아요.
 *  다음 회차의 플롯·집필·퇴고가 이 장부를 읽어서 1화부터의 흐름을 잊지 않게 해요. */
export const storyLedger = pgTable(
  "story_ledger",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    seriesId: uuid("series_id")
      .notNull()
      .references(() => series.id, { onDelete: "cascade" }),
    episodeId: uuid("episode_id")
      .notNull()
      .references(() => episodes.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    // 이 장부 줄을 만든 승인된 플롯. 플롯이 바뀌면 이 줄부터 다시 만들어요
    plotArtifactId: uuid("plot_artifact_id"),
    entry: jsonb("entry").$type<Record<string, unknown>>().notNull().default({}),
    ...ts(),
  },
  (t) => [uniqueIndex("story_ledger_episode").on(t.episodeId), index("story_ledger_series_number").on(t.seriesId, t.number)],
);

export const artifactStatus = pgEnum("artifact_status", [
  "generating",
  "pending_review",
  "approved",
  "rejected",
  "edited",
  "stale",
  "failed",
]);

export const artifacts = pgTable(
  "artifacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    seriesId: uuid("series_id")
      .notNull()
      .references(() => series.id, { onDelete: "cascade" }),
    episodeId: uuid("episode_id").references(() => episodes.id, { onDelete: "cascade" }),
    stage: stage("stage").notNull(),
    attempt: integer("attempt").notNull().default(1),
    status: artifactStatus("status").notNull().default("generating"),
    body: jsonb("body").$type<Record<string, unknown>>().notNull().default({}),
    // 이 결과를 만든 입력(앞 단계 승인 결과물들)의 지문. 03번 4절
    inputHash: text("input_hash").notNull().default(""),
    inputArtifactIds: jsonb("input_artifact_ids").$type<string[]>().notNull().default([]),
    guidelineVersionIds: jsonb("guideline_version_ids").$type<string[]>().notNull().default([]),
    ownerNote: text("owner_note").notNull().default(""),
    ...ts(),
  },
  (t) => [index("artifacts_scope").on(t.seriesId, t.episodeId, t.stage)],
);

export type JobProgress = { step: string; done?: number; total?: number; at: string };

export const jobStatus = pgEnum("job_status", ["queued", "running", "done", "failed", "canceled"]);

export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    type: stage("type").notNull(),
    // 소재 발굴처럼 작품과 상관없는 작업은 비어 있어요
    seriesId: uuid("series_id").references(() => series.id, { onDelete: "cascade" }),
    episodeId: uuid("episode_id").references(() => episodes.id, { onDelete: "cascade" }),
    artifactId: uuid("artifact_id").references(() => artifacts.id, { onDelete: "set null" }),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    status: jobStatus("status").notNull().default("queued"),
    // 실행 중 진행 상황 (작업 서버가 갱신): 단계 이름, 끝난 수 / 전체 수
    progress: jsonb("progress").$type<JobProgress | null>(),
    attempts: integer("attempts").notNull().default(0),
    runAfter: timestamp("run_after", { withTimezone: true }).notNull().defaultNow(),
    lockedBy: text("locked_by"),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    ...ts(),
  },
  (t) => [index("jobs_status_run_after").on(t.status, t.runAfter)],
);

/* ─── 홍보 영상 (docs/09-promo.md) ─── */

export type PromoLang = "en" | "ko";
export type PromoText = Record<PromoLang, string>;
/** 홍보 콘티의 컷 하나. 작업기가 정지 그림(still) → 대표가 고르면(picked) → 움직이는 영상(clip) 순서로 채워요 */
export type PromoShot = {
  id: string;
  kind: "cover" | "character" | "scene";
  characters: string[];
  prompt: string;
  motion: string;
  narration: PromoText;
  highlight: Record<PromoLang, string[]>;
  /** 이 줄을 읽는 말투 (ElevenLabs 지시, 영어. 예: "whispering", "ominous, low") */
  delivery?: string;
  still?: string;
  stillError?: string;
  picked?: boolean;
  clip?: string;
  clipError?: string;
};
/** 영상에 나오는 인물. 웹툰은 잠근 인물 시트(sheet), 웹소설은 홍보용으로 새로 그린 인물 카드(card) */
export type PromoCast = { name: string; look: string; source: "sheet" | "card"; image?: string; sheet?: string; error?: string };
export type PromoMeta = { title: string; description: string; hashtags: string[] };
export type PromoPlan = {
  title: PromoText;
  tagline: PromoText;
  cta: PromoText;
  ctaVoice?: PromoText;
  music: string;
  /** AI가 고른 작품 분위기 (PROMO_MOODS의 키) */
  mood?: string;
  meta: Record<PromoLang, PromoMeta>;
  shots: PromoShot[];
  cast: { name: string; look: string }[];
};
export type PromoOutput = { video: string; small: string; poster: string; seconds: number };
export type PromoState = {
  plan?: PromoPlan;
  cast?: PromoCast[];
  shots?: PromoShot[];
  /** 언어별·줄별(컷 id, "title", "cta") 목소리. hash가 같으면 다시 만들지 않아요 */
  /** "_take"는 한 번에 이어 읽은 전체 녹음 (목소리 id, 분위기와 함께). 나머지는 그걸 줄마다 자른 것 */
  voice?: Partial<Record<PromoLang, Record<string, { text: string; hash: string; key: string; words: [string, number][]; voice?: string; mood?: string }>>>;
  /** 대표가 바꾼 분위기나 목소리 (ElevenLabs 목소리 id). 비우면 AI가 고른 분위기를 따라요 */
  voiceChoice?: { mood?: string; en?: string; ko?: string };
  /** 작품마다 작업기가 그 분위기 목소리 목록에서 고른 목소리 (분위기가 바뀌면 다시 골라요) */
  voicePick?: { mood?: string; en?: string; ko?: string };
  /** 지금 배경음악을 만든 지시. 분위기가 바뀌면 음악도 다시 만들어요 */
  musicFor?: string;
  music?: string | null;
  musicNote?: string;
  outputs?: Partial<Record<PromoLang, PromoOutput>>;
  /** 대표가 승인해 작품 상세 페이지에 보이는 영상. 다시 만드는 동안에도 예전 승인본이 그대로 보여요 */
  published?: Partial<Record<PromoLang, PromoOutput>>;
  /** 지금까지 이 영상에 쓴 돈 (달러). 한도(기본 $8)를 넘으면 작업기가 시작하지 않아요 */
  spent?: number;
};
export const promoStatus = pgEnum("promo_status", ["drafting", "picking", "rendering", "review", "approved", "rejected", "failed"]);

export const promoVideos = pgTable(
  "promo_videos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    seriesId: uuid("series_id")
      .notNull()
      .references(() => series.id, { onDelete: "cascade" }),
    status: promoStatus("status").notNull().default("drafting"),
    // 작업기가 단위(콘티, 인물 카드 한 장, 컷 한 장, 영상 한 컷, 목소리 한 줄)마다 바로 저장해요
    state: jsonb("state").$type<PromoState>().notNull().default({}),
    // 이 영상을 만들 때 쓴 표지. 표지가 바뀌면 화면에서 '다시 만들까요?'를 보여 줘요
    coverKey: text("cover_key").notNull().default(""),
    error: text("error"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    ...ts(),
  },
  (t) => [index("promo_videos_series").on(t.seriesId, t.createdAt)],
);

/* ─── 소재 발굴 (시장 분석 → 소재 후보) ─── */

export const scoutRunStatus = pgEnum("scout_run_status", ["running", "done", "failed"]);

export type MarketReport = {
  summary: string;
  trends: { title: string; detail: string; region: "kr" | "global" | "both" }[];
  hits: { title: string; platform: string; why: string }[];
  /** 지난 실행 대비 바뀐 점 */
  changes: string;
  links: { title: string; url: string }[];
};

export const scoutRuns = pgTable("scout_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  jobId: uuid("job_id").references(() => jobs.id, { onDelete: "set null" }),
  trigger: text("trigger").notNull().default("manual"), // manual | weekly
  focus: text("focus").notNull().default(""),
  status: scoutRunStatus("status").notNull().default("running"),
  report: jsonb("report").$type<MarketReport | null>(),
  error: text("error"),
  ...ts(),
});

export const candidateStatus = pgEnum("candidate_status", ["pending", "adopted", "dismissed"]);

export type CandidateBody = {
  name: string;
  category: (typeof sourceCategory.enumValues)[number];
  era: string;
  summary: string;
  rules: string[];
  visualNotes: string;
  references: string[];
  caution: string;
  overlapWorks: string[];
  whyNow: string;
  evidence: { claim: string; url: string }[];
  similarHits: string[];
  difference: string;
  loglines: string[];
  combo: string;
  genre: string;
  globalAppeal: number;
  score: number;
  factCheck: string[];
};

export const sourceCandidates = pgTable(
  "source_candidates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => scoutRuns.id, { onDelete: "cascade" }),
    status: candidateStatus("status").notNull().default("pending"),
    body: jsonb("body").$type<CandidateBody>().notNull(),
    dismissReason: text("dismiss_reason").notNull().default(""),
    sourceId: uuid("source_id").references(() => sources.id, { onDelete: "set null" }),
    ...ts(),
  },
  (t) => [index("source_candidates_status").on(t.status, t.createdAt)],
);

export const costLedger = pgTable("cost_ledger", {
  id: uuid("id").primaryKey().defaultRandom(),
  seriesId: uuid("series_id").references(() => series.id, { onDelete: "set null" }),
  episodeId: uuid("episode_id").references(() => episodes.id, { onDelete: "set null" }),
  jobId: uuid("job_id").references(() => jobs.id, { onDelete: "set null" }),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  units: jsonb("units").$type<Record<string, number>>().notNull().default({}),
  costUsd: numeric("cost_usd", { precision: 10, scale: 4 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// 대표의 선택·수정·승인 기록. 저작권 기여 증거 (01번 9절)
export const decisionLedger = pgTable("decision_ledger", {
  id: uuid("id").primaryKey().defaultRandom(),
  artifactId: uuid("artifact_id").references(() => artifacts.id, { onDelete: "set null" }),
  seriesId: uuid("series_id").references(() => series.id, { onDelete: "set null" }),
  actor: text("actor").notNull(),
  action: text("action").notNull(), // approve | reject | edit | regenerate | override | restore_guideline
  before: jsonb("before"),
  after: jsonb("after"),
  note: text("note").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/* ─── 작품 크레딧 (07번 4절): 글, 그림, 원작, 저작권자, AI 도구 활용 등 ─── */

export const seriesCredits = pgTable(
  "series_credits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    seriesId: uuid("series_id")
      .notNull()
      .references(() => series.id, { onDelete: "cascade" }),
    // story | art | rights | ai | original | person | style | adapt | storyboard | color | letter | cover | copyedit | reference | translate | custom
    role: text("role").notNull(),
    // 직접 입력한 역할 이름 (role이 custom일 때). 다른 역할은 비워 두면 기본 이름을 써요
    label: text("label").notNull().default(""),
    // 독자에게 보이는 이름 (사람이면 실명이나 필명, 원작이면 '제목 (원저작자)')
    name: text("name").notNull(),
    // company | human | ai | work
    kind: text("kind").notNull().default("company"),
    // AI 도구 활용에 적는 도구 (예: 글 Claude, 그림 이미지 생성 AI)
    aiTool: text("ai_tool").notNull().default(""),
    // 원작 이용 근거: contract | public_domain | own (원작일 때 필수)
    basis: text("basis").notNull().default(""),
    // 근거 메모 (계약 날짜, 원전 출처 등). 독자에게 보이지 않아요
    note: text("note").notNull().default(""),
    // 이 회차부터 적용 (비우면 작품 전체)
    fromEpisode: integer("from_episode"),
    visible: boolean("visible").notNull().default(true),
    sort: integer("sort").notNull().default(0),
    ...ts(),
  },
  (t) => [index("series_credits_series").on(t.seriesId, t.sort)],
);

export const bannedTerms = pgTable("banned_terms", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: text("kind").notNull(), // dialogue_ko | dialogue_en | visual
  term: text("term").notNull(),
  hint: text("hint").notNull().default(""),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/* ─── 독자 회원 (05번 3.1) ─── */

export const readers = pgTable("readers", {
  id: uuid("id").primaryKey().defaultRandom(),
  nickname: text("nickname").notNull(),
  email: text("email"),
  locale: text("locale").notNull().default("ko"),
  // 올리면 이전에 발급한 로그인이 모두 끊겨요 (전체 로그아웃, 탈퇴)
  sessionVersion: integer("session_version").notNull().default(1),
  // 회차 열기 시트에서 '다음부터 묻지 않고 바로 열기'를 골랐는지
  autoUnlock: boolean("auto_unlock").notNull().default(false),
  // 가입 동의 (lib/consent.ts). 약관 버전과 동의 시각, 선택 동의(광고성 정보·야간 알림)의 현재 상태
  termsVersion: text("terms_version"),
  termsAgreedAt: timestamp("terms_agreed_at", { withTimezone: true }),
  marketingAgreedAt: timestamp("marketing_agreed_at", { withTimezone: true }),
  nightPushAgreedAt: timestamp("night_push_agreed_at", { withTimezone: true }),
  // 이용 제한 (운영정책 3항). 이 시각까지 로그인할 수 없어요. 영구 제한은 아주 먼 날짜로 둬요.
  restrictedUntil: timestamp("restricted_until", { withTimezone: true }),
  restrictReason: text("restrict_reason"),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  ...ts(),
});

export const readerIdentities = pgTable(
  "reader_identities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    readerId: uuid("reader_id")
      .notNull()
      .references(() => readers.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(), // kakao | naver | google | apple | dev
    providerUserId: text("provider_user_id").notNull(),
    email: text("email"),
    // 탈퇴 때 로그인 연결을 끊는 토큰 (Apple refresh token). lib/secret-box.ts로 암호화해서 둬요
    revokeToken: text("revoke_token"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("reader_identities_provider_user").on(t.provider, t.providerUserId)],
);

export const bookmarks = pgTable(
  "bookmarks",
  {
    readerId: uuid("reader_id")
      .notNull()
      .references(() => readers.id, { onDelete: "cascade" }),
    seriesId: uuid("series_id")
      .notNull()
      .references(() => series.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.readerId, t.seriesId] })],
);

/** 어디까지 봤는지. 이어보기와 내 서재, 이탈 컷 분석에 써요. */
export const readingProgress = pgTable(
  "reading_progress",
  {
    readerId: uuid("reader_id")
      .notNull()
      .references(() => readers.id, { onDelete: "cascade" }),
    episodeId: uuid("episode_id")
      .notNull()
      .references(() => episodes.id, { onDelete: "cascade" }),
    seriesId: uuid("series_id")
      .notNull()
      .references(() => series.id, { onDelete: "cascade" }),
    maxPanel: integer("max_panel").notNull().default(0),
    panelCount: integer("panel_count").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.readerId, t.episodeId] }), index("reading_progress_reader_updated").on(t.readerId, t.updatedAt)],
);

/* ─── 판매: 등불, 회차 열기, 패스 (01번 4절, 05번 3절) ─── */

/** 등불 충전 상품. 스튜디오에서 등록·수정·삭제해요. 스토어 상품 ID는 App Store Connect·Play Console에 만든 ID와 같게 적어요. */
export const coinProducts = pgTable("coin_products", {
  id: uuid("id").primaryKey().defaultRandom(),
  coins: integer("coins").notNull(),
  bonusCoins: integer("bonus_coins").notNull().default(0),
  priceKrw: integer("price_krw").notNull(),
  appleProductId: text("apple_product_id").notNull().default(""),
  googleProductId: text("google_product_id").notNull().default(""),
  // 웹(Creem) 판매: Creem 일회성 상품 ID(prod_…)와 달러 가격(센트). 비어 있으면 웹에서 팔지 않아요
  creemProductId: text("creem_product_id").notNull().default(""),
  priceUsdCents: integer("price_usd_cents").notNull().default(0),
  badge: text("badge").notNull().default(""),
  sort: integer("sort").notNull().default(0),
  active: boolean("active").notNull().default(true),
  ...ts(),
});

/** 독자 등불 잔액. 충전 등불(paid)과 보너스 등불(free)을 나눠 두고 보너스부터 써요. */
export const coinWallets = pgTable("coin_wallets", {
  readerId: uuid("reader_id")
    .primaryKey()
    .references(() => readers.id, { onDelete: "cascade" }),
  paid: integer("paid").notNull().default(0),
  free: integer("free").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** 등불 장부: 잔액이 바뀔 때마다 한 줄. 같은 요청 키는 한 번만 들어가요 (두 번 눌러도 한 번만 처리). */
export const coinTransactions = pgTable(
  "coin_transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    readerId: uuid("reader_id")
      .notNull()
      .references(() => readers.id, { onDelete: "cascade" }),
    deltaPaid: integer("delta_paid").notNull().default(0),
    deltaFree: integer("delta_free").notNull().default(0),
    reason: text("reason").notNull(), // charge | unlock | refund | event | expire | rental | rental_cancel | pass
    refId: text("ref_id"),
    balanceAfter: integer("balance_after").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("coin_transactions_idem").on(t.readerId, t.idempotencyKey), index("coin_transactions_reader_at").on(t.readerId, t.createdAt)],
);

/** 결제 기록. 탈퇴해도 법정 보관 기간(5년) 동안 남겨야 해서 독자와 끊어도 지우지 않아요. */
export const payments = pgTable(
  "payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    readerId: uuid("reader_id").references(() => readers.id, { onDelete: "set null" }),
    kind: text("kind").notNull(), // coin | pass
    productId: text("product_id").notNull(),
    amountKrw: integer("amount_krw").notNull(),
    // 원화가 아닌 결제(Creem 달러 등)는 통화와 최소 단위 금액(센트)을 따로 적어요. 원화면 amountKrw와 같아요
    currency: text("currency").notNull().default("KRW"),
    amountMinor: integer("amount_minor").notNull().default(0),
    store: text("store").notNull(), // test | app_store | play | web | creem (paddle: 예전 시험 기록)
    storeTransactionId: text("store_transaction_id").notNull(),
    status: text("status").notNull(), // paid | refunded | failed
    raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
    ...ts(),
  },
  (t) => [uniqueIndex("payments_store_tx").on(t.store, t.storeTransactionId)],
);

/**
 * 웹 결제 주문 (토스페이먼츠). 결제창을 열기 전에 금액을 서버에 적어 두고, 돌아온 금액과 맞을 때만 승인해요.
 * 승인되면 payments에 한 줄(store=web, 거래 번호=paymentKey)이 생기고 등불이 들어가요.
 */
export const webOrders = pgTable(
  "web_orders",
  {
    id: uuid("id").primaryKey().defaultRandom(), // 토스 orderId로 그대로 써요
    readerId: uuid("reader_id").references(() => readers.id, { onDelete: "set null" }),
    productId: uuid("product_id").notNull(),
    orderName: text("order_name").notNull(),
    amountKrw: integer("amount_krw").notNull(),
    status: text("status").notNull().default("ready"), // ready | confirming | paid | failed
    paymentKey: text("payment_key"),
    paymentId: uuid("payment_id"),
    failCode: text("fail_code"),
    ...ts(),
  },
  (t) => [index("web_orders_reader").on(t.readerId, t.createdAt)],
);

/** 독자가 연 회차 (영구 소장 또는 기다무·패스로 한 번 열람) */
export const episodeUnlocks = pgTable(
  "episode_unlocks",
  {
    readerId: uuid("reader_id")
      .notNull()
      .references(() => readers.id, { onDelete: "cascade" }),
    episodeId: uuid("episode_id")
      .notNull()
      .references(() => episodes.id, { onDelete: "cascade" }),
    method: text("method").notNull(), // coin | wait_free | event
    coinsSpent: integer("coins_spent").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.readerId, t.episodeId] })],
);

/** 독자가 가진 대여권 수. 한 장으로 회차 하나를 24시간 볼 수 있어요. 기한은 없어요 */
export const rentalWallets = pgTable("rental_wallets", {
  readerId: uuid("reader_id")
    .primaryKey()
    .references(() => readers.id, { onDelete: "cascade" }),
  tickets: integer("tickets").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** 대여권 장부: 사기·쓰기·구매 취소마다 한 줄. 같은 요청 키는 한 번만 들어가요 */
export const rentalTransactions = pgTable(
  "rental_transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    readerId: uuid("reader_id")
      .notNull()
      .references(() => readers.id, { onDelete: "cascade" }),
    delta: integer("delta").notNull(),
    reason: text("reason").notNull(), // buy | use | cancel
    refId: text("ref_id"), // use: 회차 번호(id), cancel: 취소한 구매 줄
    // 살 때 쓴 등불 (구매를 취소하면 이 만큼 그대로 돌려줘요)
    coinsPaid: integer("coins_paid").notNull().default(0),
    coinsFree: integer("coins_free").notNull().default(0),
    balanceAfter: integer("balance_after").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("rental_transactions_idem").on(t.readerId, t.idempotencyKey), index("rental_transactions_reader_at").on(t.readerId, t.createdAt)],
);

/** 빌린 회차. expiresAt이 지나면 다시 잠기고, 다시 빌리면 시각만 새로 적어요 */
export const episodeRentals = pgTable(
  "episode_rentals",
  {
    readerId: uuid("reader_id")
      .notNull()
      .references(() => readers.id, { onDelete: "cascade" }),
    episodeId: uuid("episode_id")
      .notNull()
      .references(() => episodes.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.readerId, t.episodeId] })],
);

/** 기다리면 무료: 작품마다 다음 무료 회차를 열 수 있는 시각 */
export const waitFreeTimers = pgTable(
  "wait_free_timers",
  {
    readerId: uuid("reader_id")
      .notNull()
      .references(() => readers.id, { onDelete: "cascade" }),
    seriesId: uuid("series_id")
      .notNull()
      .references(() => series.id, { onDelete: "cascade" }),
    nextAt: timestamp("next_at", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.readerId, t.seriesId] })],
);

/** NORIVA 패스 (월 구독) */
export const subscriptions = pgTable("subscriptions", {
  readerId: uuid("reader_id")
    .primaryKey()
    .references(() => readers.id, { onDelete: "cascade" }),
  store: text("store").notNull(), // test | app_store | play | web | creem (paddle: 예전 시험 기록)
  status: text("status").notNull(), // active | canceled | expired
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  // 다음 달에 자동으로 갱신되는지. 해지를 예약하면 false이고 expiresAt까지는 그대로 볼 수 있어요
  renews: boolean("renews").notNull().default(true),
  // 결제 회사 쪽 구독·고객 번호 (Creem: sub_..., cust_...)
  externalId: text("external_id"),
  customerId: text("customer_id"),
  ...ts(),
});

/** 회차 반응: 재미있어(fun) / 아쉬워(meh). 댓글은 운영하면서 넣어요. */
export const episodeReactions = pgTable(
  "episode_reactions",
  {
    readerId: uuid("reader_id")
      .notNull()
      .references(() => readers.id, { onDelete: "cascade" }),
    episodeId: uuid("episode_id")
      .notNull()
      .references(() => episodes.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // fun | meh
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.readerId, t.episodeId] }), index("episode_reactions_episode").on(t.episodeId)],
);

/** 회차 조회 (이번 주 순위). 로그인하지 않은 독자도 세요. */
export const viewEvents = pgTable(
  "view_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    seriesId: uuid("series_id")
      .notNull()
      .references(() => series.id, { onDelete: "cascade" }),
    episodeId: uuid("episode_id")
      .notNull()
      .references(() => episodes.id, { onDelete: "cascade" }),
    readerId: uuid("reader_id").references(() => readers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("view_events_at").on(t.createdAt, t.seriesId)],
);

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    readerId: uuid("reader_id")
      .notNull()
      .references(() => readers.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // new_episode | wait_free | notice
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    href: text("href").notNull().default(""),
    readAt: timestamp("read_at", { withTimezone: true }),
    // 앱 푸시를 보낸(또는 보내지 않기로 정한) 시각. 비어 있으면 아직 처리 전 (lib/push.ts)
    pushedAt: timestamp("pushed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("notifications_reader_at").on(t.readerId, t.createdAt), index("notifications_push").on(t.pushedAt, t.createdAt)],
);

/** 앱 푸시를 받을 기기 (Firebase 토큰). 로그아웃·탈퇴하면 지워져요. */
export const pushDevices = pgTable(
  "push_devices",
  {
    token: text("token").primaryKey(),
    readerId: uuid("reader_id")
      .notNull()
      .references(() => readers.id, { onDelete: "cascade" }),
    platform: text("platform").notNull(), // ios | android
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("push_devices_reader").on(t.readerId)],
);

/**
 * 앱 로그인 넘겨주기: 앱은 로그인을 시스템 브라우저에서 하고(구글은 앱 안 화면 로그인을 막아요),
 * 끝나면 한 번만 쓸 수 있는 코드로 앱 화면에 로그인을 넘겨요 (lib/app-login.ts).
 */
export const appLogins = pgTable("app_logins", {
  codeHash: text("code_hash").primaryKey(),
  challenge: text("challenge").notNull(), // 앱이 만든 확인값의 해시 (가로챈 코드만으로는 못 쓰게)
  payload: jsonb("payload").notNull(), // { readerId } 또는 { pending }
  next: text("next").notNull().default("/"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const notificationPrefs = pgTable("notification_prefs", {
  readerId: uuid("reader_id")
    .primaryKey()
    .references(() => readers.id, { onDelete: "cascade" }),
  newEpisode: boolean("new_episode").notNull().default(true),
  waitFree: boolean("wait_free").notNull().default(true),
  events: boolean("events").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** 동의 기록: 언제 무엇에 동의·철회했는지 한 줄씩 남겨요 (정보통신망법·개인정보보호법 입증 자료) */
export const readerConsents = pgTable(
  "reader_consents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    readerId: uuid("reader_id")
      .notNull()
      .references(() => readers.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // age14 | terms | privacy | marketing | night_push
    agreed: boolean("agreed").notNull(),
    version: text("version").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("reader_consents_reader_idx").on(t.readerId, t.createdAt)],
);

/** 공지사항 (점검, 휴재, 약관 변경 등). 공개 시각이 지난 것만 독자에게 보여요. */
export const notices = pgTable(
  "notices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").notNull().default("notice"), // notice | maintenance | policy | event
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    pinned: boolean("pinned").notNull().default(false),
    publishAt: timestamp("publish_at", { withTimezone: true }).notNull().defaultNow(),
    ...ts(),
  },
  (t) => [index("notices_publish").on(t.publishAt)],
);

/** 독자 신고 (회차 오류, 불법 공유, 유해 정보, 기타). 처리하면 결과 메모를 남겨요. */
export const reports = pgTable(
  "reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    readerId: uuid("reader_id").references(() => readers.id, { onDelete: "set null" }),
    kind: text("kind").notNull(), // episode_error | illegal_share | harmful | other
    target: text("target").notNull().default(""), // 작품 주소나 외부 주소
    body: text("body").notNull(),
    contact: text("contact").notNull().default(""),
    status: text("status").notNull().default("open"), // open | done
    note: text("note").notNull().default(""),
    handledAt: timestamp("handled_at", { withTimezone: true }),
    ...ts(),
  },
  (t) => [index("reports_status").on(t.status, t.createdAt)],
);

/** 관리자 작업·회원 정보 열람 기록 (개인정보 안전성 확보조치: 개인정보 처리 기록을 1년 이상 보관) */
export const adminAudit = pgTable(
  "admin_audit",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actor: text("actor").notNull(),
    action: text("action").notNull(), // view_member | search_members | refund | grant_coins | restrict | lift_restriction | reconcile | notice
    target: text("target").notNull().default(""),
    detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("admin_audit_at").on(t.createdAt)],
);

/** 스튜디오 설정 값 (대표 2단계 인증 비밀 키 등) */
export const studioSettings = pgTable("studio_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** 요청 횟수 제한 (로그인, 회차 열기, 충전). 서버가 여러 대여도 같이 세요. */
export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
  count: integer("count").notNull().default(0),
});
