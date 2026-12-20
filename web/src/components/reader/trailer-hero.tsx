"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type TrailerLabels = { watch: string; soundOn: string; soundOff: string; close: string; pause: string; play: string };

/**
 * 넷플릭스처럼: 처음엔 표지를 보여 주다가, 잠시 뒤 예고편이 소리 없이 저절로 재생돼요.
 * 오른쪽 아래 스피커로 소리를 켜고, '예고편 보기'를 누르면 화면 가득 처음부터 소리와 함께 봐요.
 * 화면 밖으로 나가면 멈추고, 움직임 줄이기·데이터 절약을 켠 독자에게는 저절로 재생하지 않아요.
 * 저절로 도는 영상은 멈춤 버튼으로 언제든 멈출 수 있어요 (접근성: 5초 넘게 움직이는 화면은 멈출 수 있어야 해요).
 */
export function TrailerHero({
  video,
  poster,
  cover,
  labels,
  variant,
  className = "",
}: {
  video: string;
  poster: string;
  cover: string;
  labels: TrailerLabels;
  /** band: 휴대폰 위쪽 넓은 띠. card: 태블릿·PC의 3:4 표지 자리 */
  variant: "band" | "card";
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const vid = useRef<HTMLVideoElement>(null);
  const [auto, setAuto] = useState(false); // 저절로 재생해도 되는지 (마운트 뒤 정해요)
  const [shown, setShown] = useState(false); // 영상이 실제로 재생돼 표지를 가렸는지
  const [muted, setMuted] = useState(true);
  const [full, setFull] = useState(false);
  const [paused, setPaused] = useState(false); // 독자가 멈춤 버튼으로 멈췄는지

  useEffect(() => {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    const slow = !!conn?.saveData || /(^|-)2g$/.test(conn?.effectiveType ?? "");
    if (reduce || slow) return;
    // 휴대폰용·PC용 중 화면에 보이는 것만 영상을 받아요 (숨은 쪽은 받지 않아요)
    const t = window.setTimeout(() => {
      if (box.current?.getClientRects().length) setAuto(true);
    }, 1200);
    return () => window.clearTimeout(t);
  }, []);

  // 화면 밖이거나 전체 화면으로 볼 때는 멈춰요
  useEffect(() => {
    const v = vid.current;
    const el = box.current;
    if (!auto || !v || !el) return;
    let visible = true;
    const sync = () => {
      if (visible && !full && !document.hidden && !paused) v.play().catch(() => setAuto(false));
      else v.pause();
    };
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      sync();
    }, { threshold: 0.25 });
    io.observe(el);
    document.addEventListener("visibilitychange", sync);
    sync();
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", sync);
    };
  }, [auto, full, paused]);

  const toggleSound = useCallback(() => {
    const v = vid.current;
    if (!v) return;
    v.muted = !v.muted;
    setMuted(v.muted);
    if (!v.muted && v.paused) {
      setPaused(false);
      v.play().catch(() => {});
    }
  }, []);

  const band = variant === "band";
  return (
    <div ref={box} className={`relative overflow-hidden bg-[#1d2327] ${className}`}>
      {auto ? (
        <video
          ref={vid}
          src={video}
          muted
          loop
          playsInline
          autoPlay
          preload="auto"
          aria-hidden="true"
          onPlaying={() => setShown(true)}
          className={`absolute inset-0 h-full w-full object-cover ${band ? "object-[50%_38%]" : "object-top"} transition-opacity duration-700 ${shown ? "opacity-100" : "opacity-0"}`}
        />
      ) : null}
      {cover ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={cover}
          alt=""
          className={`absolute inset-0 h-full w-full object-cover ${band ? "object-[50%_30%]" : "object-[50%_18%]"} transition-opacity duration-700 ${shown ? "opacity-0" : "opacity-100"}`}
        />
      ) : null}
      {band ? <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,rgba(0,0,0,.28)_0%,rgba(0,0,0,0)_22%,rgba(0,0,0,0)_50%,var(--paper)_98%)]" /> : null}
      {!band ? <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/3 bg-[linear-gradient(180deg,rgba(0,0,0,0),rgba(0,0,0,.55))]" /> : null}

      <div className={`absolute flex items-center justify-between gap-2 ${band ? "inset-x-4 bottom-[84px]" : "inset-x-3 bottom-3"}`}>
        <button
          type="button"
          onClick={() => setFull(true)}
          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[rgba(18,22,26,.62)] pl-3 pr-3.5 text-[13px] font-semibold text-white backdrop-blur-sm"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M7 4.5v15l13-7.5z" />
          </svg>
          {labels.watch}
        </button>
        {shown ? (
          <span className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPaused((x) => !x)}
            aria-label={paused ? labels.play : labels.pause}
            title={paused ? labels.play : labels.pause}
            className="grid h-9 w-9 place-items-center rounded-full border border-white/60 bg-[rgba(18,22,26,.45)] text-white backdrop-blur-sm"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              {paused ? <path d="M7 4.5v15l13-7.5z" /> : <path d="M6.5 5h4v14h-4zM13.5 5h4v14h-4z" />}
            </svg>
          </button>
          <button
            type="button"
            onClick={toggleSound}
            aria-label={muted ? labels.soundOn : labels.soundOff}
            title={muted ? labels.soundOn : labels.soundOff}
            className="grid h-9 w-9 place-items-center rounded-full border border-white/60 bg-[rgba(18,22,26,.45)] text-white backdrop-blur-sm"
          >
            <SpeakerIcon muted={muted} />
          </button>
          </span>
        ) : null}
      </div>

      {full ? <FullTrailer video={video} poster={poster} labels={labels} onClose={() => setFull(false)} /> : null}
    </div>
  );
}

/** 화면 가득 세로 예고편 (소리와 함께, 처음부터) */
function FullTrailer({ video, poster, labels, onClose }: { video: string; poster: string; labels: TrailerLabels; onClose: () => void }) {
  const closeBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeBtn.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-label={labels.watch} className="fixed inset-0 z-[60] flex items-center justify-center bg-black/95" onClick={onClose}>
      <video
        src={video}
        poster={poster}
        controls
        autoPlay
        playsInline
        className="max-h-full w-full max-w-[min(100vw,calc(100dvh*9/16))] bg-black"
        onClick={(e) => e.stopPropagation()}
        onEnded={onClose}
      />
      <button
        ref={closeBtn}
        type="button"
        onClick={onClose}
        aria-label={labels.close}
        className="absolute right-3 top-[max(12px,env(safe-area-inset-top))] grid h-10 w-10 place-items-center rounded-full bg-white/15 text-white"
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
  );
}

function SpeakerIcon({ muted }: { muted: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor" />
      {muted ? <path d="M16 9.5l5 5M21 9.5l-5 5" /> : <path d="M16 9a4.5 4.5 0 010 6M18.5 6.5a8 8 0 010 11" />}
    </svg>
  );
}
