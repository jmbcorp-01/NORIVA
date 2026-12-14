"use client";

import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { platform, plugin } from "@/lib/native";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Msg = { failed: string; canceled: string; unavailable: string; noProduct: string };

async function verify(body: object): Promise<{ credited?: number; amount?: number; error?: string }> {
  const res = await fetch("/api/iap/verify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return res.json().catch(() => ({ error: "failed" }));
}

const noSubscribe = () => () => {};

/**
 * 앱 결제 버튼: 스토어 결제 창 → 서버가 스토어에 직접 확인한 뒤 등불을 넣어요.
 * appAccountToken에 회원 번호를 넣어서, 앱이 확인 전에 꺼져도 스토어 알림으로 등불이 들어가요 (/api/iap/apple, /api/iap/google).
 */
export function AppBuyButton({ ios, android, readerId, label, msg, className, priceClassName, children }: { ios: string; android: string; readerId: string; label: string; msg: Msg; className: string; priceClassName: string; children?: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // 앱인지는 화면이 뜬 뒤(브라우저)에서만 알 수 있어요. 그리는 중에 바로 계산하면 서버가 그린 '누를 수 없음' 상태가
  // 그대로 남아서 버튼이 영영 안 눌려요 (처음 연 화면에서 결제 창이 안 뜨던 문제). 그래서 뜬 뒤에 정해요.
  const os = useSyncExternalStore(noSubscribe, platform, () => null);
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
      const why = String(e?.message ?? e?.code ?? "");
      // 스토어가 상품을 못 찾으면(상품 준비 전, 계약 반영 전) 결제 창이 아예 안 떠요. 그 경우를 따로 알려 줘요.
      setError(/cancel/i.test(why) ? msg.canceled : /cannot find product|not found|invalid product/i.test(why) ? msg.noProduct : msg.failed);
      setBusy(false);
    }
  }

  // 줄 전체가 하나의 버튼이에요 (금액 칸만 누를 수 있으면 독자가 알아채지 못해요)
  return (
    <div>
      <button type="button" onClick={buy} disabled={busy || !productId} aria-busy={busy} className={`${className} w-full text-left disabled:cursor-wait`}>
        {children}
        <span className={`${priceClassName} ${busy ? "opacity-60" : ""}`}>{label}</span>
      </button>
      {error ? (
        <p role="alert" className="mt-1 text-right text-[11.5px] text-plum">
          {error}
        </p>
      ) : null}
    </div>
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
