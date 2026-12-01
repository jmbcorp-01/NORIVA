/** 아래 탭의 첫 화면들. 여기서는 뒤로 가기 버튼을 보이지 않아요. */
export const TAB_ROOTS = ["/", "/explore", "/library", "/me"] as const;

/** 이 화면에 뒤로 가기 버튼을 보일지 */
export function showBack(path: string): boolean {
  const p = path.length > 1 ? path.replace(/\/+$/, "") : path;
  return !(TAB_ROOTS as readonly string[]).includes(p);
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
