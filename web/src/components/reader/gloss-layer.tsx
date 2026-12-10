"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

type Anchor = { left: number; right: number; top: number; bottom: number };
type Tip = { term: string; meaning: string; anchor: Anchor };
type Place = { left: number; top: number; below: boolean; arrow: number };

const EDGE = 12; // 화면 가장자리와 띄울 거리
const GAP = 10; // 말과 말풍선 사이 (화살표가 들어가는 자리)

/**
 * 말풍선 자리를 정해요. 말풍선은 늘 화면 안에 있고, 화살표는 누른 말을 가리켜요.
 * 위에 자리가 없으면 아래로 내려요.
 */
export function placeGloss(a: Anchor, w: number, h: number, vw: number, vh: number): Place {
  const cx = (a.left + a.right) / 2;
  const maxLeft = Math.max(EDGE, vw - EDGE - w);
  const left = Math.min(Math.max(cx - w / 2, EDGE), maxLeft);
  const roomAbove = a.top - GAP - EDGE;
  const roomBelow = vh - a.bottom - GAP - EDGE;
  const below = roomAbove < h && roomBelow > roomAbove;
  const top = below ? a.bottom + GAP : a.top - GAP - h;
  // 화살표는 말풍선 모서리(둥근 곳)를 넘지 않게 해요
  const arrow = Math.min(Math.max(cx - left, 14), w - 14);
  return { left, top, below, arrow };
}

/**
 * 어휘 풀이 말풍선. [data-gloss] 말을 누르거나(탭) 길게 누르면 뜻을 그 말 위(또는 아래)에 띄워요.
 * 스크롤하거나 다른 곳을 누르거나 Esc를 누르면 닫혀요.
 */
export function GlossLayer({ closeLabel }: { closeLabel: string }) {
  const [tip, setTip] = useState<Tip | null>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const box = useRef<HTMLDivElement | null>(null);
  const timer = useRef<number | null>(null);

  // 말풍선 크기를 재고 나서 화면 안에 맞춰 놓아요 (그리기 전이라 깜빡이지 않아요)
  useLayoutEffect(() => {
    if (!tip || !box.current) return setPlace(null);
    const { width, height } = box.current.getBoundingClientRect();
    setPlace(placeGloss(tip.anchor, width, height, window.innerWidth, window.innerHeight));
  }, [tip]);

  useEffect(() => {
    const open = (el: HTMLElement) => {
      // 줄이 바뀌며 두 줄로 나뉜 말은 누른 쪽 조각을 가리켜요
      const rects = Array.from(el.getClientRects());
      const r = rects.find((x) => x.width > 0) ?? el.getBoundingClientRect();
      setTip({
        term: el.dataset.term ?? el.textContent ?? "",
        meaning: el.dataset.gloss ?? "",
        anchor: { left: r.left, right: r.right, top: r.top, bottom: r.bottom },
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
      ref={box}
      data-gloss-tip
      role="tooltip"
      className="fixed z-50 w-max max-w-[min(300px,calc(100vw-24px))] rounded-[8px] bg-ink px-3.5 py-2.5 font-sans text-[13.5px] leading-snug text-paper shadow-lg"
      style={{ left: place?.left ?? 0, top: place?.top ?? 0, visibility: place ? "visible" : "hidden" }}
    >
      {place && (
        <span
          aria-hidden
          className="absolute h-2.5 w-2.5 rotate-45 bg-ink"
          style={{ left: place.arrow - 5, ...(place.below ? { top: -5 } : { bottom: -5 }) }}
        />
      )}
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
