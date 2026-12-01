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
