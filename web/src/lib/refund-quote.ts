/**
 * 코인 환불 금액 계산 (환불 규정 1항). 돈이 오가는 계산이라 화면·서버 어디서나 이 함수 하나만 써요.
 *
 * 지갑은 묶음별로 나뉘어 있지 않아서, '이 결제로 받은 코인 중 남은 것'은 지갑의 충전 코인 잔액과 묶음 코인 수 중 작은 쪽으로 봐요.
 * - 7일 안에 묶음 코인이 그대로 남아 있으면 전액
 * - 그 밖에는 남은 코인 값에서 수수료(10%, 최소 1,000원)를 빼요. 남은 금액이 수수료 이하면 환불할 수 없어요
 * - 회사 잘못이면 수수료 없이 남은 코인 값 전부(그대로 남았으면 전액)
 * 보너스 코인은 돈으로 돌려주지 않고, 그 묶음에 딸린 만큼 함께 회수해요.
 */
export const REFUND_FULL_DAYS = 7;
export const REFUND_FEE_RATE = 0.1;
export const REFUND_FEE_MIN = 1000;

export type RefundInput = {
  priceKrw: number;
  coins: number;
  bonusCoins: number;
  paidAt: Date;
  now: Date;
  walletPaid: number;
  walletFree: number;
  ourFault?: boolean;
};

export type RefundQuote = { ok: true; amountKrw: number; feeKrw: number; takePaid: number; takeFree: number; full: boolean } | { ok: false; reason: "nothing_left" | "below_fee" };

export function refundQuote(i: RefundInput): RefundQuote {
  const takePaid = Math.max(0, Math.min(i.walletPaid, i.coins));
  const takeFree = Math.max(0, Math.min(i.walletFree, i.bonusCoins));
  if (takePaid === 0 || i.coins <= 0) return { ok: false, reason: "nothing_left" };
  const untouched = takePaid === i.coins;
  const within = i.now.getTime() - i.paidAt.getTime() <= REFUND_FULL_DAYS * 24 * 3600 * 1000;
  if (untouched && (within || i.ourFault)) return { ok: true, amountKrw: i.priceKrw, feeKrw: 0, takePaid, takeFree, full: true };
  const gross = Math.floor((i.priceKrw * takePaid) / i.coins);
  if (i.ourFault) return { ok: true, amountKrw: gross, feeKrw: 0, takePaid, takeFree, full: false };
  const fee = Math.max(Math.ceil(gross * REFUND_FEE_RATE), REFUND_FEE_MIN);
  if (gross <= fee) return { ok: false, reason: "below_fee" };
  return { ok: true, amountKrw: gross - fee, feeKrw: fee, takePaid, takeFree, full: false };
}
