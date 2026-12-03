"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { lastBrowsePath, viewerBackAction } from "@/lib/back-nav";

/**
 * 회차 화면에서 작품 상세로 돌아가는 링크(‹ 뒤로, 목록).
 * 상세에서 들어왔으면 방문 기록을 되돌리고, 아니면 회차 자리를 상세로 바꿔요.
 * 어느 쪽이든 상세에서 뒤로 가면 회차로 다시 들어가지 않아요.
 */
export function SeriesBackLink({ href, className, label, children }: { href: string; className?: string; label?: string; children: ReactNode }) {
  const router = useRouter();
  return (
    <Link
      href={href}
      replace
      aria-label={label}
      className={className}
      onClick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        if (viewerBackAction(lastBrowsePath(), href) === "back") {
          e.preventDefault();
          router.back();
        }
      }}
    >
      {children}
    </Link>
  );
}
