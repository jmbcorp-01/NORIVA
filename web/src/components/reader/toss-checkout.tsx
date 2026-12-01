"use client";

import { useEffect, useRef, useState } from "react";

type TossPaymentsFn = (clientKey: string) => {
  payment: (o: { customerKey: string }) => {
    requestPayment: (o: Record<string, unknown>) => Promise<void>;
  };
};

const SDK = "https://js.tosspayments.com/v2/standard";

/** 토스페이먼츠 결제창 (v2 표준). 결제가 끝나면 토스가 successUrl/failUrl로 보내요. 금액 확인과 승인은 서버가 해요. */
export function TossCheckout(p: { clientKey: string; customerKey: string; orderId: string; orderName: string; amount: number; successUrl: string; failUrl: string; email: string | null; label: string; loadFail: string }) {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    const w = window as unknown as { TossPayments?: TossPaymentsFn };
    if (w.TossPayments) {
      queueMicrotask(() => setReady(true));
      return;
    }
    const s = document.createElement("script");
    s.src = SDK;
    s.onload = () => setReady(true);
    s.onerror = () => setError(true);
    document.head.appendChild(s);
  }, []);

  async function pay() {
    const T = (window as unknown as { TossPayments?: TossPaymentsFn }).TossPayments;
    if (!T) return setError(true);
    started.current = true;
    try {
      await T(p.clientKey)
        .payment({ customerKey: p.customerKey })
        .requestPayment({
          method: "CARD",
          amount: { currency: "KRW", value: p.amount },
          orderId: p.orderId,
          orderName: p.orderName,
          successUrl: p.successUrl,
          failUrl: p.failUrl,
          ...(p.email ? { customerEmail: p.email } : {}),
          card: { useEscrow: false, flowMode: "DEFAULT", useCardPoint: false, useAppCardOnly: false },
        });
    } catch (e) {
      // 사용자가 창을 닫으면 여기로 와요 (PC). 실패 화면으로 보내 주문을 정리해요.
      const code = (e as { code?: string })?.code ?? "PAY_PROCESS_CANCELED";
      window.location.href = `${p.failUrl}${p.failUrl.includes("?") ? "&" : "?"}code=${encodeURIComponent(code)}&orderId=${encodeURIComponent(p.orderId)}`;
    }
  }

  return (
    <div>
      <button
        type="button"
        onClick={pay}
        disabled={!ready}
        className="inline-flex h-12 w-full items-center justify-center rounded-[6px] bg-[#211f1c] px-4 text-[15px] font-bold text-[#f6f2ea] hover:bg-black disabled:opacity-50 dark:bg-ink dark:text-paper"
      >
        {p.label}
      </button>
      {error ? (
        <p role="alert" className="mt-3 text-[13px] text-plum">
          {p.loadFail}
        </p>
      ) : null}
    </div>
  );
}
