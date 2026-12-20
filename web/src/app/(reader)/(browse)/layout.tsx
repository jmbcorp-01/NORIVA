import Link from "next/link";
import { Suspense } from "react";
import { Logo } from "@/components/logo";
import { SkipLink } from "@/components/reader/skip-link";
import { HeaderTools } from "@/components/reader/header-tools";
import { IconSearch } from "@/components/reader/icons";
import { LangToggle } from "@/components/reader/lang-toggle";
import { ReaderHeader } from "@/components/reader/reader-header";
import { TabBar } from "@/components/reader/tab-bar";
import { businessInfo, COMPANY_EN } from "@/lib/business";
import { DICT, getLocale } from "@/lib/i18n";
import { chromeData } from "@/lib/reader-chrome";
import { currentReader } from "@/lib/reader-auth";

/** 독자 화면 바깥 틀. 휴대폰·앱은 아래 탭, 태블릿·PC는 위쪽 메뉴와 검색창을 써요. */
export default async function BrowseLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const locale = await getLocale();
  const t = DICT[locale];
  const b = businessInfo(locale);
  const reader = await currentReader();
  const { coins, unread } = await chromeData(reader);
  const nav = [
    { href: "/", label: t.home },
    { href: "/explore", label: t.explore },
    { href: "/library", label: t.library },
    { href: "/me", label: t.me },
  ];
  // 안쪽 화면 머리막대 이름 (lib/back-nav.ts의 SUB_TITLES 키)
  const headerLabels = Object.fromEntries(
    Object.entries(t).filter(([, v]) => typeof v === "string"),
  ) as Record<string, string>;
  return (
    <div className="hanji min-h-dvh pb-[calc(84px+var(--safe-area-inset-bottom,env(safe-area-inset-bottom)))] md:pb-0">
      <SkipLink label={t.skipToMain} />
      <ReaderHeader
        labels={headerLabels}
        full={
          <div className="mx-auto flex h-[56px] max-w-[1200px] items-center gap-3 pl-4 pr-2 md:h-[64px] md:px-6">
            <Link href="/" aria-label="NORIVA" className="flex items-center">
              <Logo height={22} />
            </Link>
            <nav
              aria-label={t.mainMenu}
              className="ml-6 hidden items-center gap-6 text-[15px] md:flex"
            >
              {nav.map((n) => (
                <Link
                  key={n.href}
                  href={n.href}
                  className="text-ink-soft hover:text-ink"
                >
                  {n.label}
                </Link>
              ))}
            </nav>
            <form
              action="/search"
              className="ml-auto hidden h-10 w-[280px] items-center gap-2 rounded-[8px] bg-paper-sunk px-3 text-ink-faint lg:flex"
            >
              <IconSearch size={18} />
              <input
                name="q"
                placeholder={t.searchPh}
                aria-label={t.search}
                className="min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-faint"
              />
            </form>
            <div className="ml-auto flex items-center lg:ml-2">
              <Suspense>
                <LangToggle locale={locale} label={t.langLabel} />
              </Suspense>
              <HeaderTools t={t} coins={coins} unread={unread} />
            </div>
          </div>
        }
      />
      <main id="main" tabIndex={-1} className="mx-auto max-w-[1200px] outline-none md:px-2">{children}</main>
      <footer className="mx-auto max-w-[1200px] px-4 pb-8 pt-12 text-[11.5px] leading-relaxed text-ink-faint md:px-6">
        <nav aria-label={t.footerMenu} className="flex flex-wrap gap-x-4 text-ink-soft [&>a]:inline-flex [&>a]:min-h-8 [&>a]:items-center">
          <Link href="/legal/terms">{t.terms}</Link>
          <Link href="/legal/privacy" className="font-semibold">
            {t.privacy}
          </Link>
          <Link href="/legal/refund">{t.refund}</Link>
          <Link href="/legal/youth">{t.youth}</Link>
          <Link href="/legal/operations">{t.operations}</Link>
          <Link href="/legal/copyright">{t.copyright}</Link>
          <Link href="/legal/business">{t.business}</Link>
          <Link href="/notices">{t.noticesTitle}</Link>
          <Link href="/support">{t.support}</Link>
          <Link href="/report">{t.reportLink}</Link>
        </nav>
        <p className="mt-3">
          {[b.company, b.ceo, b.regNo, b.salesNo, b.address, b.email]
            .filter(Boolean)
            .join(" · ")}
        </p>
        <p className="mt-1">{t.aiNote}</p>
        <p className="mt-1">{t.copyrightLine}</p>
        <p className="mt-1">© {COMPANY_EN}</p>
      </footer>
      <TabBar
        labels={{
          home: t.home,
          explore: t.explore,
          library: t.library,
          me: t.me,
        }}
        menuLabel={t.mainMenu}
      />
    </div>
  );
}
