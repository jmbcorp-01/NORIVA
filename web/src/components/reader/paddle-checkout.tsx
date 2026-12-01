"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

/**
 * 웹 패스 결제 버튼 (Paddle 결제 창).
 * 결제 결과는 Paddle 알림(webhook)으로만 패스를 켜요. 여기서는 결제 창을 열고, 끝나면 확인 중 화면으로 보내기만 해요.
 */

type PaddleJs = {
  Environment: { set: (env: string) => void };
  Initialize: (o: { token: string; eventCallback?: (e: { name?: string }) => void }) => void;
  Checkout: { open: (o: Record<string, unknown>) => void };
};

declare global {
  interface Window {
    Paddle?: PaddleJs;
  }
}

const SRC = "https://cdn.paddle.com/paddle/v2/paddle.js";
let loading: Promise<PaddleJs> | null = null;

function loadPaddle(): Promise<PaddleJs> {
  if (window.Paddle) return Promise.resolve(window.Paddle);
  loading ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SRC;
    s.async = true;
    s.onload = () => (window.Paddle ? resolve(window.Paddle) : reject(new Error("paddle")));
    s.onerror = () => {
      loading = null;
      reject(new Error("paddle"));
    };
    document.head.appendChild(s);
  });
  return loading;
}

export function PaddleCheckout({
  token,
  env,
  priceId,
  custom,
  email,
  locale,
  label,
  failMsg,
  className,
}: {
  token: string;
  env: "sandbox" | "production";
  priceId: string;
  custom: { readerId: string; sig: string };
  email?: string | null;
  locale: "ko" | "en";
  label: string;
  failMsg: string;
  className?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(false);
  const ready = useRef(false);

  useEffect(() => {
    // 미리 불러 두면 버튼을 눌렀을 때 결제 창이 바로 떠요
    loadPaddle().catch(() => undefined);
  }, []);

  async function open() {
    setBusy(true);
    setErr(false);
    try {
      const P = await loadPaddle();
      if (!ready.current) {
        if (env === "sandbox") P.Environment.set("sandbox");
        P.Initialize({
          token,
          eventCallback: (e) => {
            if (e.name === "checkout.completed") router.push("/pass?paid=1");
            if (e.name === "checkout.closed") setBusy(false);
          },
        });
        ready.current = true;
      }
      P.Checkout.open({
        items: [{ priceId, quantity: 1 }],
        customData: custom,
        ...(email ? { customer: { email } } : {}),
        settings: { displayMode: "overlay", locale, theme: "light", allowLogout: false },
      });
    } catch {
      setErr(true);
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" onClick={open} disabled={busy} className={className}>
        {label}
      </button>
      {err ? (
        <p role="alert" className="mt-2 text-[12.5px] text-plum">
          {failMsg}
        </p>
      ) : null}
    </>
  );
}

/** 결제 직후: 알림이 도착해 패스가 켜질 때까지 몇 초마다 새로 고쳐요 (최대 1분) */
export function PassPendingRefresh() {
  const router = useRouter();
  useEffect(() => {
    let n = 0;
    const id = setInterval(() => {
      n += 1;
      if (n > 20) clearInterval(id);
      else router.refresh();
    }, 3000);
    return () => clearInterval(id);
  }, [router]);
  return null;
}
