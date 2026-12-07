"use client";

import { useEffect, useRef, useState } from "react";

type Tip = { term: string; meaning: string; x: number; y: number; below: boolean };

/**
 * 어휘 풀이 말풍선. [data-gloss] 말을 누르거나(탭) 길게 누르면 뜻을 그 말 위(또는 아래)에 띄워요.
 * 스크롤하거나 다른 곳을 누르거나 Esc를 누르면 닫혀요.
 */
export function GlossLayer({ closeLabel }: { closeLabel: string }) {
  const [tip, setTip] = useState<Tip | null>(null);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    const open = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      const below = r.top < 120;
      setTip({
        term: el.dataset.term ?? el.textContent ?? "",
        meaning: el.dataset.gloss ?? "",
        x: Math.min(Math.max(r.left + r.width / 2, 120), window.innerWidth - 120),
        y: below ? r.bottom + 8 : r.top - 8,
        below,
      });
    };
    const target = (e: Event) => (e.target as HTMLElement | null)?.closest?.("[data-gloss]") as HTMLElement | null;
    const onDown = (e: PointerEvent) => {
      const el = target(e);
      if (!el) return;
      // 길게 누르기: 0.45초 누르고 있으면 띄워요 (손을 떼기 전에)
      timer.current = window.setTimeout(() => open(el), 450);
    };
    const cancel = () => {
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = null;
    };
    const onClick = (e: MouseEvent) => {
      const el = target(e);
      cancel();
      if (el) {
        e.preventDefault();
        open(el);
      } else if (!(e.target as HTMLElement | null)?.closest?.("[data-gloss-tip]")) setTip(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setTip(null);
      const el = target(e);
      if (el && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        open(el);
      }
    };
    const onScroll = () => setTip(null);
    // 길게 누를 때 휴대폰의 글 선택·메뉴가 뜨지 않게 해요
    const onMenu = (e: Event) => {
      if (target(e)) e.preventDefault();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("pointerup", cancel);
    document.addEventListener("pointercancel", cancel);
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    document.addEventListener("contextmenu", onMenu);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancel();
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("pointerup", cancel);
      document.removeEventListener("pointercancel", cancel);
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("contextmenu", onMenu);
      window.removeEventListener("scroll", onScroll);
    };
  }, []);

  if (!tip) return null;
  return (
    <div
      data-gloss-tip
      role="tooltip"
      className="fixed z-50 w-max max-w-[min(300px,calc(100vw-32px))] rounded-[8px] bg-ink px-3.5 py-2.5 font-sans text-[13.5px] leading-snug text-paper shadow-lg"
      style={{ left: tip.x, top: tip.y, transform: `translate(-50%, ${tip.below ? "0" : "-100%"})` }}
    >
      <p className="flex items-start gap-3">
        <span>
          {/* 풀이가 길어도(1~3문장) 읽기 쉽게 용어를 첫 줄에 따로 둬요 */}
          <b className="mb-0.5 block">{tip.term}</b>
          {tip.meaning}
        </span>
        <button type="button" onClick={() => setTip(null)} aria-label={closeLabel} className="-mr-1 -mt-0.5 h-6 w-6 flex-none text-paper/70">
          ×
        </button>
      </p>
    </div>
  );
}
