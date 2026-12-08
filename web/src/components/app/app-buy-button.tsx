"use client";

import { useEffect, useState } from "react";
import { platform, plugin } from "@/lib/native";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Msg = { failed: string; canceled: string; unavailable: string };

async function verify(body: object): Promise<{ credited?: number; amount?: number; error?: string }> {
  const res = await fetch("/api/iap/verify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return res.json().catch(() => ({ error: "failed" }));
}

/**
 * 앱 결제 버튼: 스토어 결제 창 → 서버가 스토어에 직접 확인한 뒤 등불을 넣어요.
 * appAccountToken에 회원 번호를 넣어서, 앱이 확인 전에 꺼져도 스토어 알림으로 등불이 들어가요 (/api/iap/apple, /api/iap/google).
 */
export function AppBuyButton({ ios, android, readerId, label, msg, className }: { ios: string; android: string; readerId: string; label: string; msg: Msg; className: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const os = typeof window === "undefined" ? null : platform();
  const productId = os === "ios" ? ios : os === "android" ? android : "";

  async function buy() {
    const NP = plugin("NativePurchases");
    if (!NP || !productId) return setError(msg.unavailable);
    setBusy(true);
    setError("");
    try {
      const t = await NP.purchaseProduct({ productIdentifier: productId, productType: "inapp", quantity: 1, appAccountToken: readerId, isConsumable: false });
      const r =
        os === "ios" ? await verify({ store: "app_store", transactionId: String(t.transactionId) }) : await verify({ store: "play", productId, purchaseToken: String(t.purchaseToken ?? "") });
      if (r.error) throw new Error(r.error);
      // 스토어 알림이 먼저 도착해 이미 넣었으면 credited는 0이에요. 방금 산 상품의 등불 수(amount)를 보여 줘요.
      window.location.href = `/coins?charged=${r.credited || r.amount || 0}`;
    } catch (e: any) {
      setError(/cancel/i.test(String(e?.message ?? e?.code ?? "")) ? msg.canceled : msg.failed);
      setBusy(false);
    }
  }

  return (
    <span className="flex flex-col items-end gap-1">
      <button type="button" onClick={buy} disabled={busy || !productId} className={className}>
        {label}
      </button>
      {error ? (
        <span role="alert" className="text-[11.5px] text-plum">
          {error}
        </span>
      ) : null}
    </span>
  );
}

/**
 * Android: 결제는 됐는데 확인 전에 앱이 꺼진 구매가 남아 있으면 다시 확인해요 (같은 구매는 한 번만 들어가요).
 * iOS는 애플 서버 알림으로 처리해요.
 */
export function AppPurchaseRecovery({ readerId }: { readerId: string }) {
  useEffect(() => {
    const NP = plugin("NativePurchases");
    if (!NP || platform() !== "android") return;
    (async () => {
      const { purchases } = await NP.getPurchases({ productType: "inapp", appAccountToken: readerId });
      let credited = 0;
      for (const p of purchases ?? []) {
        if (!p.purchaseToken || !p.productIdentifier) continue;
        const r = await verify({ store: "play", productId: p.productIdentifier, purchaseToken: p.purchaseToken });
        credited += r.credited ?? 0;
      }
      if (credited > 0) window.location.href = `/coins?charged=${credited}`;
    })().catch(() => {});
  }, [readerId]);
  return null;
}
