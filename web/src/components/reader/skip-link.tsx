/**
 * 본문 바로가기. 키보드로 처음 Tab을 누르면 화면 왼쪽 위에 나타나고, 누르면 머리막대·메뉴를 건너뛰고 본문(#main)으로 가요.
 * 마우스·터치 독자에게는 보이지 않아요. (KWCAG 반복 영역 건너뛰기, WCAG 2.4.1)
 */
export function SkipLink({ label, target = "main" }: { label: string; target?: string }) {
  return (
    <a
      href={`#${target}`}
      className="sr-only z-[70] rounded-[6px] bg-ink px-4 py-3 text-[14px] font-semibold text-paper focus:not-sr-only focus:fixed focus:left-3 focus:top-[calc(12px+var(--safe-area-inset-top,env(safe-area-inset-top)))]"
    >
      {label}
    </a>
  );
}
