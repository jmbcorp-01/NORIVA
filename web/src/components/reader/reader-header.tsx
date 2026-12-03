"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { noteBrowsePath, pageTitle, showBack, subTitleKey } from "@/lib/back-nav";
import { IconBack, IconHome } from "./icons";

// 이 사이트 안에서 화면을 옮긴 적이 있는지. 링크로 바로 들어온 첫 화면에서는 뒤로 대신 홈으로 가요.
let moves = -1;

/**
 * 독자 머리막대. 네이버 웹툰처럼 휴대폰·앱에서는
 *  - 아래 탭 첫 화면(홈·탐색·서재·내 정보): 로고·검색·알림이 있는 큰 머리막대
 *  - 안쪽 화면: ‹ 뒤로 + 화면 이름 + 홈
 * 태블릿·PC는 늘 큰 머리막대예요.
 */
export function ReaderHeader({ full, labels }: { full: ReactNode; labels: Record<string, string> }) {
  const path = usePathname();
  const router = useRouter();
  const sub = showBack(path);
  const key = subTitleKey(path);
  const [docTitle, setDocTitle] = useState("");
  useEffect(() => {
    moves += 1;
    noteBrowsePath(path);
  }, [path]);
  useEffect(() => {
    // 작품·약관처럼 이름이 화면마다 다른 곳은 문서 제목을 써요 (화면이 바뀌면 제목도 늦게 바뀌어서 지켜봐요)
    const read = () => setDocTitle(pageTitle(document.title));
    read();
    const el = document.querySelector("title");
    if (!el) return;
    const ob = new MutationObserver(read);
    ob.observe(el, { childList: true, characterData: true, subtree: true });
    return () => ob.disconnect();
  }, [path]);
  const title = key ? labels[key] : docTitle;
  return (
    <header className="sticky top-0 z-20 border-b border-line bg-paper/95 pt-[var(--safe-area-inset-top,env(safe-area-inset-top))] backdrop-blur-sm">
      <div className={sub ? "hidden md:block" : undefined}>{full}</div>
      {sub ? (
        <div className="flex h-[52px] items-center gap-1 px-1 md:hidden">
          <button
            type="button"
            aria-label={labels.back}
            onClick={() => (moves > 0 ? router.back() : router.push("/"))}
            className="grid h-11 w-11 shrink-0 place-items-center text-ink"
          >
            <IconBack />
          </button>
          <h1 className="min-w-0 flex-1 truncate text-[16px] font-bold text-ink">{title}</h1>
          <Link href="/" aria-label={labels.home} className="grid h-11 w-11 shrink-0 place-items-center text-ink">
            <IconHome />
          </Link>
        </div>
      ) : null}
    </header>
  );
}
