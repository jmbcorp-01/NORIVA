import type { Metadata } from "next";
import { Chip, FormatTabs, LinkTabs, PageTitle, SeriesGrid } from "@/components/reader/parts";
import { SearchBox } from "@/components/reader/search-box";
import { DAY_KEYS, DAY_LABEL, DICT, genreLabel, getLocale, ROOT_CATEGORY, tagLabel, todayKey } from "@/lib/i18n";
import { TAG_KEYS } from "@/lib/labels";
import { LEVEL_GROUPS, levelGroup, listSeries, weeklyRanking, type LevelGroup } from "@/lib/reader";
import { formatParam, parseFormat } from "@/lib/reader-format";
import { visibleFormats } from "@/lib/reader-visibility";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Explore" };

const TABS = ["day", "popular", "new", "done"] as const;
type Tab = (typeof TABS)[number];

export default async function Explore({ searchParams }: { searchParams: Promise<{ genre?: string; root?: string; tag?: string; tab?: string; day?: string; f?: string; lv?: string }> }) {
  const locale = await getLocale();
  const t = DICT[locale];
  const sp = await searchParams;
  const tab: Tab = TABS.includes(sp.tab as Tab) ? (sp.tab as Tab) : "day";
  const day = DAY_KEYS.includes(sp.day as (typeof DAY_KEYS)[number]) ? sp.day! : todayKey();
  const formats = await visibleFormats();
  const format = parseFormat(sp.f, formats);
  const all = (await listSeries(locale)).filter((s) => s.format === format);
  const genres = [...new Set(all.map((s) => s.genre))];
  const roots = [...new Set(all.flatMap((s) => s.roots.map((r) => r.category)))];
  // 태그: 작품에 붙은 것만, 정해 둔 순서대로 보여요
  const tag = sp.tag && TAG_KEYS.includes(sp.tag) ? sp.tag : undefined;
  const tags = TAG_KEYS.filter((k) => all.some((s) => s.tags.includes(k)));
  // 읽기 난이도: 작품 문체 프로필을 정한 작품만 묶음에 들어가요
  const lv = LEVEL_GROUPS.includes(sp.lv as LevelGroup) ? (sp.lv as LevelGroup) : undefined;
  const levels = LEVEL_GROUPS.filter((g) => all.some((s) => levelGroup(s.level) === g));
  const filtered = all.filter(
    (s) => (!sp.genre || s.genre === sp.genre) && (!sp.root || s.roots.some((r) => r.category === sp.root)) && (!tag || s.tags.includes(tag)) && (!lv || levelGroup(s.level) === lv),
  );

  let items = filtered;
  if (tab === "day") items = filtered.filter((s) => s.days.includes(day));
  else if (tab === "popular") items = await weeklyRanking(filtered, filtered.length);
  else if (tab === "new") items = [...filtered].sort((a, b) => (b.latestAt?.getTime() ?? 0) - (a.latestAt?.getTime() ?? 0));
  else items = filtered.filter((s) => s.status === "completed");

  const href = (p: Partial<{ genre: string; root: string; tag: string; tab: string; day: string; f: string; lv: string }>) => {
    const q = new URLSearchParams();
    const v = { f: formatParam(format), genre: sp.genre, root: sp.root, tag, lv, tab: tab === "day" ? undefined : tab, day: sp.day, ...p };
    for (const [k, x] of Object.entries(v)) if (x) q.set(k, x);
    const s = q.toString();
    return s ? `/explore?${s}` : "/explore";
  };

  return (
    <div className="px-4 pt-5">
      <PageTitle>{t.explore}</PageTitle>
      <div className="mt-3">
        <FormatTabs base="/explore" current={format} formats={formats} t={t} keep={{ tab: tab === "day" ? undefined : tab, day: sp.day }} />
      </div>
      <div className="mt-3 lg:hidden">
        <SearchBox t={t} />
      </div>
      <div className="-mx-4 mt-4 flex gap-1.5 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0">
        <Chip href={href({ genre: "" })} active={!sp.genre}>
          {t.all}
        </Chip>
        {genres.map((g) => (
          <Chip key={g} href={href({ genre: g })} active={sp.genre === g}>
            {genreLabel(g, locale)}
          </Chip>
        ))}
      </div>
      {roots.length ? (
        <div className="-mx-4 mt-2 flex gap-1.5 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0">
          {roots.map((r) => (
            <Chip key={r} href={href({ root: sp.root === r ? "" : r })} active={sp.root === r}>
              {ROOT_CATEGORY[locale][r]}
            </Chip>
          ))}
        </div>
      ) : null}
      {tags.length ? (
        <div role="group" aria-label={t.tags} className="-mx-4 mt-2 flex gap-1.5 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0">
          {tags.map((k) => (
            <Chip key={k} href={href({ tag: tag === k ? "" : k })} active={tag === k}>
              #{tagLabel(k, locale)}
            </Chip>
          ))}
        </div>
      ) : null}
      {levels.length ? (
        <div role="group" aria-label={t.readLevel} className="-mx-4 mt-2 flex items-center gap-1.5 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0">
          <span className="flex-none pr-0.5 text-[12px] text-ink-faint">{t.readLevel}</span>
          {levels.map((g) => (
            <Chip key={g} href={href({ lv: lv === g ? "" : g })} active={lv === g}>
              {t.levelGroup[g]}
            </Chip>
          ))}
        </div>
      ) : null}
      <LinkTabs
        className="mt-4"
        items={[
          { href: href({ tab: "" }), label: t.tabByDay, active: tab === "day" },
          { href: href({ tab: "popular" }), label: t.tabPopular, active: tab === "popular" },
          { href: href({ tab: "new" }), label: t.tabNew, active: tab === "new" },
          { href: href({ tab: "done" }), label: t.tabDone, active: tab === "done" },
        ]}
      />
      {tab === "day" ? (
        <nav aria-label={t.tabByDay} className="mt-3 flex justify-between md:justify-start md:gap-2">
          {DAY_KEYS.map((d) => (
            <a
              key={d}
              href={href({ day: d })}
              aria-current={d === day ? "page" : undefined}
              className={`grid h-9 min-w-9 place-items-center rounded-full px-2 text-[13.5px] ${d === day ? "bg-ink font-bold text-paper" : "text-ink-faint hover:text-ink"}`}
            >
              {DAY_LABEL[locale][d]}
            </a>
          ))}
        </nav>
      ) : null}
      <div className="pt-5">{items.length ? <SeriesGrid items={items} locale={locale} t={t} /> : <p className="py-8 text-[13px] text-ink-faint">{t.noMatch}</p>}</div>
    </div>
  );
}
