/**
 * 뷰어에서 "이 컷(문단)을 봤다"고 셀지 정하는 규칙.
 * 컷의 절반이 화면에 들어오면 봤다고 쳐요. 다만 화면보다 두 배 넘게 긴 세로 컷은 절반이 한꺼번에
 * 화면에 들어올 수 없어서, 화면 높이의 절반 이상을 채우면 봤다고 쳐요.
 */
export function seenEnough(visibleHeight: number, elementHeight: number, viewportHeight: number): boolean {
  if (elementHeight <= 0 || viewportHeight <= 0) return false;
  return visibleHeight >= Math.min(elementHeight, viewportHeight) * 0.5;
}

/** 관찰 단계: 아주 긴 컷도 화면에 들어오는 만큼 다시 알려 주도록 촘촘하게 둬요 */
export const SEEN_THRESHOLDS = Array.from({ length: 21 }, (_, i) => i / 20);

/** 더 읽은 뒤 이만큼(ms) 멈추면 바로 저장해요. 다 읽고 바로 서재로 가도 기록이 먼저 남게 해요. */
export const SAVE_DELAY_MS = 800;
