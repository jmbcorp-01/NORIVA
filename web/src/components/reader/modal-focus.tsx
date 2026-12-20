"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * 주소로 여닫는 대화상자(회차 열기 시트 등)의 키보드 처리.
 * - 열리면 제목(titleId)으로 초점을 옮겨 화면낭독기가 대화상자 제목부터 읽어요.
 * - Tab·Shift+Tab은 대화상자 안에서만 돌아요. 뒤 화면으로 초점이 새지 않아요.
 * - Esc를 누르면 closeHref로 닫아요. 닫히면 열기 전에 초점이 있던 곳으로 되돌려요.
 * 자바스크립트가 없어도 대화상자 자체는 그대로 보이고 동작해요 (이 부품은 키보드 편의만 더해요).
 */
export function ModalFocus({ titleId, closeHref, className, children }: { titleId: string; closeHref: string; className?: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const router = useRouter();
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const title = document.getElementById(titleId);
    if (title) {
      title.setAttribute("tabindex", "-1");
      title.focus({ preventScroll: true });
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        router.replace(closeHref, { scroll: false });
        return;
      }
      if (e.key !== "Tab" || !box.current) return;
      const items = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      const inside = box.current.contains(document.activeElement);
      if (e.shiftKey && (document.activeElement === first || !inside || document.activeElement === title)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !inside)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (before && before !== document.body && document.contains(before)) before.focus({ preventScroll: true });
    };
  }, [titleId, closeHref, router]);
  return (
    <div ref={box} className={className}>
      {children}
    </div>
  );
}
