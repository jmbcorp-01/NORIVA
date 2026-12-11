export const SOURCE_CATEGORY: Record<string, string> = {
  folktale: "설화·신화",
  history_event: "역사 사건",
  history_person: "역사 인물",
  folk_belief: "민속 신앙",
  creature: "요괴·신",
  place: "장소",
  custom: "풍속",
};

export const AGENT_LABEL: Record<string, string> = {
  planner: "기획",
  story: "스토리",
  character: "캐릭터",
  art_director: "작화 디렉터",
  storyboard: "콘티",
  artist: "작화",
  letterer: "레터링",
  translator_en: "영어 대사",
  reviewer: "검수",
  novelist: "웹소설 작가",
  copyeditor: "퇴고·교정",
};

export const SCOPE_LABEL: Record<string, string> = {
  global: "전체",
  genre: "장르",
  series: "작품",
  episode: "회차",
};

// docs/02-content-story-guideline.md 2장. 장르마다 작업기 genre.py(분위기·중심 질문), promo GENRE_MOODS(예고편 분위기),
// seed-data GENRE_RULES(장르 지침), i18n GENRE_EN(영어 이름)이 같이 있어야 해요 (시험이 확인해요)
export const GENRES = [
  "로맨스",
  "로맨틱 코미디",
  "로맨스 판타지",
  "사극 로맨스",
  "판타지·신화",
  "현대 판타지",
  "헌터·성장 판타지",
  "무협·액션",
  "회귀·빙의 사극",
  "대체역사",
  "드라마",
  "일상·힐링",
  "코믹",
  "미스터리·스릴러",
  "오컬트·호러",
];

/** 글(소재 발굴 후보 등)에 적힌 장르를 목록에서 찾아요. 같은 이름, 그다음 글에 든 가장 긴 장르 이름('사극 로맨스'가 '로맨스'보다 먼저), 그다음 장르 낱말 하나 */
export function matchGenre(text: string): string | undefined {
  const t = text.trim();
  if (!t) return undefined;
  if (GENRES.includes(t)) return t;
  const byLen = [...GENRES].sort((a, b) => b.length - a.length);
  return byLen.find((g) => t.includes(g)) ?? byLen.find((g) => g.split("·").some((w) => t.includes(w)));
}

/**
 * 태그: 장르 위에 얹는 이야기 설정 (회귀, 계약결혼 등). 작품마다 3개까지 골라요.
 * 저장은 key로 하고, 글 단계 규칙은 작업기 genre.py TAG_RULES가 같은 key로 가져요 (시험이 확인해요).
 */
export const TAGS: { key: string; ko: string; en: string; hint: string }[] = [
  { key: "regression", ko: "회귀", en: "Regression", hint: "과거로 돌아가 두 번째 삶을 산다" },
  { key: "possession", ko: "빙의", en: "Transmigration", hint: "다른 사람의 몸에 들어간다" },
  { key: "reincarnation", ko: "환생", en: "Reincarnation", hint: "죽은 뒤 새 삶으로 다시 태어난다" },
  { key: "villainess", ko: "악녀", en: "Villainess", hint: "악녀로 알려진 인물이 몰락을 피한다" },
  { key: "contract_marriage", ko: "계약결혼", en: "Contract Marriage", hint: "계약으로 시작한 관계" },
  { key: "revenge", ko: "복수", en: "Revenge", hint: "큰 잘못을 한 상대에게 되갚는다" },
  { key: "academy", ko: "아카데미", en: "Academy", hint: "능력·술법을 배우는 학교" },
  { key: "school", ko: "학원", en: "School Life", hint: "지금의 학교와 청춘" },
  { key: "system", ko: "시스템", en: "System", hint: "주인공에게만 보이는 상태창과 퀘스트" },
];
export const TAG_KEYS = TAGS.map((t) => t.key);
export const MAX_TAGS = 3;

/** 폼에서 온 태그 값을 아는 key만, 중복 없이, 3개까지 남겨요 */
export function cleanTags(values: unknown[]): string[] {
  return [...new Set(values.map(String).filter((v) => TAG_KEYS.includes(v)))].slice(0, MAX_TAGS);
}

export const AGE_RATING: Record<string, string> = { all: "전체", "12": "12세", "15": "15세", "18": "18세" };

export const SERIES_STATUS: Record<string, string> = {
  planning: "기획",
  production: "제작",
  serializing: "연재 중",
  hiatus: "휴재",
  completed: "완결",
};

export const JOB_STATUS: Record<string, string> = {
  queued: "대기",
  running: "실행 중",
  done: "완료",
  failed: "실패",
  canceled: "취소",
};
