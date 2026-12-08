// 줄거리 장부 (docs/02 8장). 작업기(worker/noriva_worker/story_ledger.py)가 회차 플롯을 승인할 때마다 한 줄씩 써요.
// 여기는 화면에서 읽는 모양과 순수 함수만 둬요.

export type LedgerThread = { name: string; planted?: number | null; due?: number | null; note?: string };
export type LedgerEntry = {
  /** 이번 회차에 일어난 일 2~3문장 */
  summary?: string;
  /** 1화부터 지금까지의 압축 줄거리 */
  story_so_far?: string;
  /** 이번 회차 절단 유형: 폭로, 위기, 대사, 등장, 선택, 설렘, 웃음, 기타 */
  cut?: string;
  /** 고구마(주인공이 답답하게 당함), 사이다(통쾌한 반격), 보통 */
  flow?: string;
  big_event?: boolean;
  open_threads?: LedgerThread[];
  closed_threads?: string[];
  relations?: { a: string; b: string; call?: string; speech?: string; state?: string }[];
  characters?: { name: string; state: string }[];
  facts?: string[];
};

/** 다음 회차(next)까지 회수하기로 한 열린 떡밥 */
export function openThreadsDue(e: LedgerEntry, next: number): LedgerThread[] {
  return (e.open_threads ?? []).filter((t) => typeof t.due === "number" && t.due <= next);
}
