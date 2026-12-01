import "server-only";

/**
 * 토스페이먼츠 (웹 결제). 결제창은 브라우저에서 열고, 승인·조회·취소는 서버에서 비밀 키로 해요.
 * 필요한 설정 (AWS Secrets Manager의 APP_SECRETS 묶음): TOSS_CLIENT_KEY, TOSS_SECRET_KEY
 * 시험 키(test_ck_ / test_sk_)를 넣으면 실제 돈이 나가지 않는 시험 결제가 돼요.
 */
// 시험(e2e)에서만 가짜 토스 서버로 바꿀 수 있어요. 운영에서는 항상 토스 주소예요.
const API = (process.env.NODE_ENV !== "production" && process.env.TOSS_API_BASE) || "https://api.tosspayments.com/v1";

export class TossError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 0,
  ) {
    super(message);
  }
}

export type TossPayment = {
  paymentKey: string;
  orderId: string;
  orderName?: string;
  status: string; // READY | IN_PROGRESS | WAITING_FOR_DEPOSIT | DONE | CANCELED | PARTIAL_CANCELED | ABORTED | EXPIRED
  method?: string | null;
  totalAmount: number;
  balanceAmount?: number;
  approvedAt?: string | null;
  receipt?: { url?: string } | null;
  cancels?: { cancelAmount: number; canceledAt: string; cancelReason?: string }[] | null;
};

export function tossConfigured(): boolean {
  return Boolean(process.env.TOSS_CLIENT_KEY && process.env.TOSS_SECRET_KEY);
}

export function tossClientKey(): string {
  return process.env.TOSS_CLIENT_KEY ?? "";
}

/** 시험 키인지 (화면에 '시험 결제' 표시용) */
export function tossTestMode(): boolean {
  return (process.env.TOSS_CLIENT_KEY ?? "").startsWith("test_");
}

async function call<T>(path: string, init: { method: "GET" | "POST"; body?: unknown; idempotencyKey?: string }): Promise<T> {
  const key = process.env.TOSS_SECRET_KEY;
  if (!key) throw new TossError("NOT_CONFIGURED", "토스페이먼츠 키가 없어요");
  const res = await fetch(`${API}${path}`, {
    method: init.method,
    headers: {
      Authorization: `Basic ${Buffer.from(`${key}:`).toString("base64")}`,
      "Content-Type": "application/json",
      ...(init.idempotencyKey ? { "Idempotency-Key": init.idempotencyKey } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new TossError(String(json.code ?? "UNKNOWN"), String(json.message ?? `토스페이먼츠 오류 (${res.status})`), res.status);
  return json as T;
}

/** 결제 승인. 결제창에서 돌아온 값(paymentKey, orderId, amount)을 서버가 확인한 뒤 불러요. */
export function confirmPayment(paymentKey: string, orderId: string, amount: number) {
  return call<TossPayment>("/payments/confirm", { method: "POST", body: { paymentKey, orderId, amount }, idempotencyKey: `confirm:${orderId}` });
}

export function getPayment(paymentKey: string) {
  return call<TossPayment>(`/payments/${encodeURIComponent(paymentKey)}`, { method: "GET" });
}

/** 결제 취소. cancelAmount가 없으면 전액. 같은 idempotencyKey로 다시 불러도 한 번만 취소돼요. */
export function cancelPayment(paymentKey: string, reason: string, idempotencyKey: string, cancelAmount?: number) {
  return call<TossPayment>(`/payments/${encodeURIComponent(paymentKey)}/cancel`, {
    method: "POST",
    body: { cancelReason: reason.slice(0, 200), ...(cancelAmount ? { cancelAmount } : {}) },
    idempotencyKey,
  });
}

/** 장부에 남길 만큼만 (카드 번호 같은 건 애초에 오지 않지만, 필요한 칸만 골라 둬요) */
export function slimPayment(p: TossPayment) {
  return {
    paymentKey: p.paymentKey,
    orderId: p.orderId,
    status: p.status,
    method: p.method ?? null,
    totalAmount: p.totalAmount,
    balanceAmount: p.balanceAmount ?? null,
    approvedAt: p.approvedAt ?? null,
    receiptUrl: p.receipt?.url ?? null,
  };
}

/** 다시 해도 안 되는 오류 (CLAUDE.md 1-2: 재시도하지 않고 바로 멈춰요) */
export function tossFinal(code: string) {
  return ["REJECT_CARD_PAYMENT", "INVALID_CARD_NUMBER", "EXCEED_MAX_DAILY_PAYMENT_COUNT", "NOT_AVAILABLE_PAYMENT", "UNAUTHORIZED_KEY", "INVALID_API_KEY", "NOT_FOUND_PAYMENT_SESSION", "REJECT_ACCOUNT_PAYMENT", "INVALID_STOPPED_CARD", "NOT_CONFIGURED"].includes(code);
}
