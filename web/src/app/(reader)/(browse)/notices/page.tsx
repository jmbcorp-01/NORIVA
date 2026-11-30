import Link from "next/link";
import type { Metadata } from "next";
import { PageTitle } from "@/components/reader/parts";
import { DICT, getLocale } from "@/lib/i18n";
import { publishedNotices } from "@/lib/notices";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Notices" };

export default async function Notices() {
  const locale = await getLocale();
  const t = DICT[locale];
  const rows = await publishedNotices();
  const fmt = new Intl.DateTimeFormat(locale === "ko" ? "ko-KR" : "en-US", { timeZone: "Asia/Seoul", dateStyle: "medium" });
  return (
    <div className="mx-auto max-w-[720px] px-4 pt-5">
      <PageTitle>{t.noticesTitle}</PageTitle>
      {rows.length ? (
        <ul className="mt-4 border-t border-line">
          {rows.map((n) => (
            <li key={n.id} className="border-b border-line">
              <Link href={`/notices/${n.id}`} className="block py-3.5 hover:bg-paper-sunk">
                <span className="text-[12px] font-semibold text-seal">
                  {n.pinned ? "📌 " : ""}
                  {t.noticeKind[n.kind] ?? n.kind}
                </span>
                <span className="mt-0.5 block text-[15px] font-semibold">{n.title}</span>
                <span className="block text-[12px] text-ink-faint">{fmt.format(n.publishAt)}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-8 text-[13.5px] text-ink-faint">{t.noNotices}</p>
      )}
    </div>
  );
}
