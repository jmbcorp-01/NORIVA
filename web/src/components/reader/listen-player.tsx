"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { nextRate } from "@/lib/listen";
import {
  listenState,
  listenSupported,
  pauseListen,
  resumeListen,
  setListenPrefs,
  startListen,
  stepListen,
  stopListen,
  subscribeListen,
  type ListenState,
} from "@/lib/listen-player";

export type ListenLabels = {
  listen: string;
  listenNow: string;
  listenLoading: string;
  listenPlay: string;
  listenPause: string;
  listenBack: string;
  listenFwd: string;
  listenRate: string;
  listenClose: string;
  listenGo: string;
  listenEp: string;
  listenLocked: string;
  listenFailed: string;
};

const IDLE = listenState();
const subscribe = (cb: () => void) => subscribeListen(cb);
function useListen(): ListenState {
  return useSyncExternalStore(subscribe, listenState, () => IDLE);
}

const noSubscribe = () => () => {};

/** 화면 위쪽에 보이는 첫 문단 번호. 듣기를 누르면 지금 보고 있는 곳부터 읽어요 */
function visiblePara(): number {
  const top = 72;
  for (const el of document.querySelectorAll<HTMLElement>("article [data-panel]")) {
    if (el.getBoundingClientRect().bottom > top) return Number(el.dataset.panel) || 1;
  }
  return 1;
}

/** 뷰어 위 막대의 '듣기' 버튼 (웹소설만) */
export function ListenButton({ slug, ep, label }: { slug: string; ep: number; label: string }) {
  const ok = useSyncExternalStore(noSubscribe, listenSupported, () => false);
  if (!ok) return null;
  return (
    <button
      type="button"
      onClick={() => void startListen(slug, ep, window.scrollY < 120 ? 1 : visiblePara())}
      className="flex h-11 items-center gap-1.5 rounded-full px-3 text-[14px] font-semibold text-ink hover:bg-paper-sunk"
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
        <path d="M3 10v4M7 7v10M11 4v16M15 8v8M19 11v2" />
      </svg>
      {label}
    </button>
  );
}

/**
 * 듣는 중 막대. 지금 읽는 문단에 표시를 하고 그 문단으로 화면을 옮겨요.
 * 화면을 꺼 둔 사이 다음 화로 넘어갔으면, 화면을 다시 켰을 때 그 회차로 옮겨 줘요.
 * ?listen=1 로 들어오면 바로 읽기 시작해요 (이어 듣기 링크).
 */
export function ListenBar({ slug, ep, labels }: { slug: string; ep: number; labels: ListenLabels }) {
  const s = useListen();
  const router = useRouter();
  const params = useSearchParams();
  const started = useRef(false);
  const lastPara = useRef<number | null>(null);

  useEffect(() => {
    if (started.current || params.get("listen") !== "1" || !listenSupported()) return;
    started.current = true;
    void startListen(slug, ep, Number(params.get("at")) || 1);
  }, [params, slug, ep]);

  const e = s.episode;
  const here = !!e && e.slug === slug && e.ep === ep;
  const para = here ? (e.items[s.index]?.para ?? 0) : null;

  // 지금 읽는 문단 표시 + 화면 따라가기
  useEffect(() => {
    document.querySelectorAll("[data-listen-now]").forEach((el) => el.removeAttribute("data-listen-now"));
    if (para === null || para === 0 || s.status === "idle") return;
    const el = document.querySelector<HTMLElement>(`article [data-panel="${para}"]`);
    if (!el) return;
    el.setAttribute("data-listen-now", "");
    if (lastPara.current !== para && document.visibilityState === "visible") el.scrollIntoView({ block: "center", behavior: "smooth" });
    lastPara.current = para;
  }, [para, s.status]);

  // 다음 화로 넘어가 읽는 중이면 화면도 그 회차로
  useEffect(() => {
    if (!e || e.slug !== slug || e.ep === ep || (s.status !== "playing" && s.status !== "paused")) return;
    const go = () => {
      if (document.visibilityState === "visible") router.replace(`/series/${e.slug}/${e.ep}`);
    };
    go();
    document.addEventListener("visibilitychange", go);
    return () => document.removeEventListener("visibilitychange", go);
  }, [e, slug, ep, s.status, router]);

  if (s.status === "idle") return null;
  const total = e?.items.length ?? 0;
  const pct = total > 1 ? Math.round((s.index / (total - 1)) * 100) : 0;
  const msg =
    s.status === "locked" ? labels.listenLocked : s.status === "failed" ? labels.listenFailed : s.status === "loading" ? labels.listenLoading : null;
  const btn = "grid h-12 w-12 flex-none place-items-center rounded-full hover:bg-white/10";

  return (
    <div
      role="region"
      aria-label={labels.listenNow}
      className="fixed inset-x-3 bottom-[calc(72px+var(--safe-area-inset-bottom,env(safe-area-inset-bottom)))] z-30 mx-auto max-w-[560px] rounded-[16px] bg-ink px-3 py-2.5 text-paper shadow-[0_8px_28px_rgba(0,0,0,.28)]"
    >
      <div className="flex items-center gap-1">
        <div className="min-w-0 flex-1 px-1">
          {msg ? null : <p className="truncate text-[11.5px] text-paper/70">{e ? `${labels.listenNow} · ${e.seriesTitle}` : labels.listenNow}</p>}
          <p className={msg ? "text-[13.5px] leading-snug" : "truncate text-[14.5px] font-semibold"}>
            {msg ?? (e ? `${labels.listenEp.replace("{n}", String(e.ep))} ${e.title}` : "")}
          </p>
        </div>
        {e && !here && (s.status === "playing" || s.status === "paused") ? (
          <Link href={`/series/${e.slug}/${e.ep}`} replace className="flex h-10 flex-none items-center rounded-full border border-white/30 px-3 text-[13px] font-semibold">
            {labels.listenGo}
          </Link>
        ) : null}
        {s.status === "playing" || s.status === "paused" ? (
          <>
            <button type="button" aria-label={labels.listenBack} className={btn} onClick={() => stepListen(-1)}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M11 6l-6 6 6 6M19 6l-6 6 6 6" />
              </svg>
            </button>
            <button
              type="button"
              aria-label={s.status === "playing" ? labels.listenPause : labels.listenPlay}
              className="grid h-12 w-12 flex-none place-items-center rounded-full bg-paper text-ink"
              onClick={() => (s.status === "playing" ? pauseListen() : resumeListen())}
            >
              {s.status === "playing" ? (
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <rect x="6" y="5" width="4" height="14" rx="1" />
                  <rect x="14" y="5" width="4" height="14" rx="1" />
                </svg>
              ) : (
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M8 5v14l11-7z" />
                </svg>
              )}
            </button>
            <button type="button" aria-label={labels.listenFwd} className={btn} onClick={() => stepListen(1)}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M13 6l6 6-6 6M5 6l6 6-6 6" />
              </svg>
            </button>
            <button
              type="button"
              aria-label={labels.listenRate}
              className="h-12 min-w-12 flex-none rounded-full px-2 text-[13.5px] font-bold hover:bg-white/10"
              onClick={() => setListenPrefs({ rate: nextRate(s.prefs.rate) })}
            >
              {s.prefs.rate}×
            </button>
          </>
        ) : null}
        <button type="button" aria-label={labels.listenClose} className={btn} onClick={() => stopListen()}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
      {e && (s.status === "playing" || s.status === "paused") ? (
        <div className="mx-1 mt-2 h-[3px] rounded-full bg-white/20">
          <div className="h-full rounded-full bg-seal" style={{ width: `${pct}%` }} />
        </div>
      ) : null}
    </div>
  );
}
