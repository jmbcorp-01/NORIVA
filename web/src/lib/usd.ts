/** 판매 관리에 적는 달러 가격: "3.99" 또는 "$3.99" → 399(센트). 비었으면 0, 형식이 틀리면 -1(입력 검사에서 걸러요) */
export function usdCents(v: unknown): number {
  const s = String(v ?? "").trim().replace(/^\$/, "");
  if (!s) return 0;
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(s)) return -1;
  return Math.round(Number(s) * 100);
}
