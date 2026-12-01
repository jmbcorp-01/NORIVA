import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { DICT, getLocale } from "@/lib/i18n";
import { publishedNotice } from "@/lib/notices";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Notice" };

export default async function NoticePage({ params }: { params: Promise<{ id: string }> }) {
  const n = await publishedNotice((await params).id);
  if (!n) notFound();
  const locale = await getLocale();
  const t = DICT[locale];
  const fmt = new Intl.DateTimeFormat(locale === "ko" ? "ko-KR" : "en-US", { timeZone: "Asia/Seoul", dateStyle: "long" });
  return (
    <article className="mx-auto max-w-[720px] px-4 pt-6">
      <p className="text-[12.5px] font-semibold text-seal">{t.noticeKind[n.kind] ?? n.kind}</p>
      <h1 className="mt-1 text-[22px] font-bold md:text-[26px]">{n.title}</h1>
      <p className="mt-1 text-[12.5px] text-ink-faint">{fmt.format(n.publishAt)}</p>
      <div className="mt-6 whitespace-pre-line text-[14.5px] leading-[1.8] text-ink-soft">{n.body}</div>
      <p className="mt-8 text-[14px]">
        <Link href="/notices" className="underline">
          {t.noticesTitle} ›
        </Link>
      </p>
    </article>
  );
}
