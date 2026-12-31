/** 대여권 묶음 가격 (판매 관리에서 바꿔요). DB를 읽지 않는 순수 규칙이에요 */
export const RENTAL_SIZES = [1, 5, 10] as const;
export type RentalSize = (typeof RENTAL_SIZES)[number];
export type RentalPack = { size: RentalSize; price: number };

/** 처음 가격 (등불). 10회권은 등불 115개 묶음 하나로 살 수 있어요 */
export const RENTAL_DEFAULT: Record<RentalSize, number> = { 1: 15, 5: 55, 10: 105 };
export const rentalPriceKey = (n: RentalSize) => `rental_price_${n}`;
export const RENTAL_NEW_KEY = "rental_new_series";

export function parsePacks(got: Map<string, string>): RentalPack[] {
  return RENTAL_SIZES.map((size) => {
    const n = Number(got.get(rentalPriceKey(size)));
    return { size, price: Number.isInteger(n) && n >= 1 && n <= 10000 ? n : RENTAL_DEFAULT[size] };
  });
}

/** 많이 살수록 한 장 값이 싸야 해요. 어긋나면 알려 줄 말 */
export function packWarning(packs: RentalPack[]): string | null {
  for (let i = 1; i < packs.length; i++) {
    const [a, b] = [packs[i - 1], packs[i]];
    if (b.price / b.size > a.price / a.size) return `${b.size}회권의 한 장 값이 ${a.size}회권보다 비싸요. 가격을 다시 확인해 주세요.`;
  }
  return null;
}

/** 남은 대여 시간 (올림: 방금 빌리면 24시간 0분) */
export function rentalLeft(until: Date, now = new Date()): { h: number; m: number } {
  const min = Math.max(0, Math.ceil((until.getTime() - now.getTime()) / 60000));
  return { h: Math.floor(min / 60), m: min % 60 };
}
