"use client";

import { useEffect } from "react";
import { SAVE_DELAY_MS, SEEN_THRESHOLDS, seenEnough } from "@/lib/reading-progress";

/**
 * 뷰어에서 화면에 들어온 가장 아래 컷(문단) 번호를 저장해요.
 * 더 읽으면 잠깐 뒤 바로 저장하고, 화면을 떠나거나 앱·탭을 바꿀 때도 저장해요.
 * (예전에는 5초마다만 저장해서, 읽고 바로 내 서재로 가면 기록이 아직 없어 서재가 비어 보였어요)
 */
export function ProgressTracker({ slug, ep, panelCount }: { slug: string; ep: number; panelCount: number }) {
  useEffect(() => {
    let max = 0;
    let sent = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const send = (beacon = false) => {
      if (timer) clearTimeout(timer);
      timer = null;
      if (max <= sent) return;
      sent = max;
      const body = JSON.stringify({ slug, ep, maxPanel: max, panelCount });
      if (beacon && navigator.sendBeacon) navigator.sendBeacon("/api/progress", new Blob([body], { type: "application/json" }));
      else fetch("/api/progress", { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true }).catch(() => {});
    };
    const io = new IntersectionObserver(
      (entries) => {
        let moved = false;
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          const viewH = e.rootBounds?.height ?? window.innerHeight;
          if (!seenEnough(e.intersectionRect.height, e.boundingClientRect.height, viewH)) continue;
          const n = Number((e.target as HTMLElement).dataset.panel);
          if (n > max) {
            max = n;
            moved = true;
          }
        }
        if (moved) {
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => send(), SAVE_DELAY_MS);
        }
      },
      { threshold: SEEN_THRESHOLDS },
    );
    document.querySelectorAll<HTMLElement>("[data-panel]").forEach((el) => io.observe(el));
    const leave = () => send(true);
    const hidden = () => {
      if (document.visibilityState === "hidden") send(true);
    };
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      io.disconnect();
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", hidden);
      send(true);
    };
  }, [slug, ep, panelCount]);
  return null;
}
