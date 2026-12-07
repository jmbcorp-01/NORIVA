import type { AuthorMatch } from "@/db/schema";
import { MATCH_LABEL, matchTone } from "@/lib/author";
import { cx } from "@/components/ui";

const TONE = { good: "text-pine", mid: "text-ochre", low: "text-plum" } as const;
const BAR = { good: "bg-pine", mid: "bg-ochre", low: "bg-plum" } as const;

/** 문체 일치도: 결과 글을 코드로 재서 작가 스타일 설계서와 얼마나 맞는지 (100점, 돈이 들지 않아요) */
export function AuthorMatchCard({ m, compact }: { m: AuthorMatch; compact?: boolean }) {
  const tone = matchTone(m.total);
  const tics = Object.entries(m.tics ?? {});
  return (
    <details className={cx("rounded-[5px] border border-line text-[12.5px]", compact ? "mt-2 px-3 py-2" : "mb-3 px-4 py-3")}>
      <summary className="cursor-pointer">
        <span className="font-medium">문체 일치도 </span>
        <span className={cx("font-semibold tabular-nums", TONE[tone])}>{m.total}점</span>
        <span className="text-ink-soft"> · {MATCH_LABEL[tone]}</span>
        {!compact ? <span className="text-ink-faint"> · 작가 스타일 &lsquo;{m.author}&rsquo; 기준</span> : null}
      </summary>
      <ul className="mt-2 space-y-1.5">
        {m.items.map((i) => {
          const t = matchTone((i.score / i.max) * 100);
          return (
            <li key={i.key} className="grid grid-cols-[64px_1fr_auto] items-center gap-2">
              <span className="text-ink-soft">{i.label}</span>
              <span className="min-w-0">
                <span className="block h-1.5 overflow-hidden rounded-full bg-paper-sunk">
                  <span className={cx("block h-full rounded-full", BAR[t])} style={{ width: `${Math.max(4, (i.score / i.max) * 100)}%` }} />
                </span>
                <span className="mt-0.5 block truncate text-[11.5px] text-ink-faint" title={i.note}>
                  {i.note}
                </span>
              </span>
              <span className="tabular-nums text-ink-soft">
                {i.score}/{i.max}
              </span>
            </li>
          );
        })}
      </ul>
      {tics.length ? (
        <p className="mt-2 text-[11.5px] text-ochre">
          다른 작품에도 자주 나온 표현: {tics.map(([k, n]) => `${k} ${n}번`).join(", ")} (한 회에 두 번까지 권해요)
        </p>
      ) : null}
    </details>
  );
}
