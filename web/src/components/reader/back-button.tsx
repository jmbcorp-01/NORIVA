"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { showBack } from "@/lib/back-nav";
import { IconBack } from "./icons";

// 이 사이트 안에서 화면을 옮긴 적이 있는지. 링크로 바로 들어온 첫 화면에서는 뒤로 대신 홈으로 가요.
let moves = -1;

/** 휴대폰·앱 머리막대 왼쪽 뒤로 가기. 아래 탭 첫 화면에서는 보이지 않아요. */
export function BackButton({ label }: { label: string }) {
  const path = usePathname();
  const router = useRouter();
  useEffect(() => {
    moves += 1;
  }, [path]);
  if (!showBack(path)) return null;
  return (
    <button
      type="button"
      aria-label={label}
      onClick={() => (moves > 0 ? router.back() : router.push("/"))}
      className="-ml-2 grid h-11 w-9 place-items-center text-ink md:hidden"
    >
      <IconBack />
    </button>
  );
}
