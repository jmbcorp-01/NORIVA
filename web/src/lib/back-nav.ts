/** 아래 탭의 첫 화면들. 여기서는 큰 머리막대(로고·검색·알림)를 보이고, 뒤로 가기는 없어요. */
export const TAB_ROOTS = ["/", "/explore", "/library", "/me"] as const;

const norm = (path: string) => (path.length > 1 ? path.replace(/\/+$/, "") : path);

/** 이 화면이 안쪽 화면(‹ 뒤로 + 화면 이름 머리막대)인지 */
export function showBack(path: string): boolean {
  return !(TAB_ROOTS as readonly string[]).includes(norm(path));
}

/** 안쪽 화면 머리막대에 쓸 이름(DICT 키). 목록에 없으면 null이고, 그때는 문서 제목(작품명 등)을 써요. 긴 주소부터 맞춰요. */
const SUB_TITLES: [string, string][] = [
  ["/coins/checkout", "checkoutTitle"],
  ["/coins", "coins"],
  ["/me/account", "account"],
  ["/me/purchases", "purchases"],
  ["/me/coins", "coinHistory"],
  ["/me/payments", "payments"],
  ["/me/notifications", "notifSettings"],
  ["/notifications", "notifications"],
  ["/notices", "noticesTitle"],
  ["/search", "search"],
  ["/support", "support"],
  ["/report", "reportLink"],
  ["/login", "login"],
  ["/signup", "signupTitle"],
  ["/pass", "pass"],
  ["/account-deletion", "deleteAccount"],
  ["/legal/business", "business"],
];

export function subTitleKey(path: string): string | null {
  const p = norm(path);
  for (const [prefix, key] of SUB_TITLES) if (p === prefix || p.startsWith(`${prefix}/`)) return key;
  return null;
}

/** 문서 제목에서 뒤에 붙는 ' · NORIVA'를 떼요 */
export function pageTitle(docTitle: string): string {
  const t = docTitle.replace(/\s*·\s*NORIVA$/, "").trim();
  return t === "NORIVA" ? "" : t;
}

/**
 * 앱의 뒤로 가기(안드로이드 뒤로 버튼·제스처)를 눌렀을 때 할 일.
 *  - 이전 화면이 있으면 그리로
 *  - 없는데 첫 화면이 아니면 홈으로 (알림·링크로 바로 열린 화면)
 *  - 홈이면 앱을 닫아요
 */
export function backAction(canGoBack: boolean, path: string): "back" | "home" | "exit" {
  if (canGoBack) return "back";
  return path === "/" ? "exit" : "home";
}

/*
 * 회차 화면의 뒤로·목록 버튼.
 * 회차 화면에 들어오기 직전에 보던 독자 화면(머리막대가 있는 화면)을 기억해 두고,
 * 그게 이 작품 상세면 방문 기록을 한 칸 되돌려요. 상세를 새로 쌓으면
 * "상세 → 회차 → 상세"가 되어 상세에서 뒤로 가면 다시 회차로 들어가 버려요.
 * 다른 곳(홈의 이어 보기, 서재, 알림, 링크)에서 왔으면 회차 자리를 상세로 바꿔요.
 */
let lastBrowse: string | null = null;

/** 머리막대가 있는 독자 화면에 들어올 때마다 불러요 (components/reader/reader-header.tsx) */
export function noteBrowsePath(path: string) {
  lastBrowse = norm(path);
}

export function lastBrowsePath(): string | null {
  return lastBrowse;
}

/** 회차 화면에서 작품 상세(seriesHref)로 돌아갈 때: 바로 앞이 그 상세면 되돌리기, 아니면 바꿔 넣기 */
export function viewerBackAction(last: string | null, seriesHref: string): "back" | "replace" {
  return last !== null && last === norm(seriesHref) ? "back" : "replace";
}
