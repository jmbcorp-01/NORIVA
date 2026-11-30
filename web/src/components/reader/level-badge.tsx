import type { Dict, Locale } from "@/lib/i18n";
import { LEVEL_SHORT } from "@/lib/voice";

/** 작품 상세의 읽기 난이도 배지: ●●○○○ 쉬움 */
export function LevelBadge({ level, locale, t }: { level: number; locale: Locale; t: Dict }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-0.5 text-[12px] text-ink-soft" title={t.readLevelHelp(level)}>
      <span className="sr-only">{t.readLevel}: {t.readLevelHelp(level)}, </span>
      <span aria-hidden="true">{t.readLevel}</span>
      <span aria-hidden="true" className="tracking-[0.08em] text-ink">
        {"●".repeat(level)}
        <span className="text-line-strong">{"●".repeat(5 - level)}</span>
      </span>
      <span>{LEVEL_SHORT[locale][level]}</span>
    </span>
  );
}
