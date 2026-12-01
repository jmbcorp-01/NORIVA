import Link from "next/link";
import type { Metadata } from "next";
import { PageTitle } from "@/components/reader/parts";
import { businessInfo } from "@/lib/business";
import { DICT, getLocale } from "@/lib/i18n";

export const metadata: Metadata = { title: "Account deletion" };

/** 로그인하지 않아도 볼 수 있는 계정 삭제 안내 (Google Play '계정 삭제 URL' 요건) */
export default async function AccountDeletion() {
  const locale = await getLocale();
  const t = DICT[locale];
  const email = businessInfo(locale).email;
  return (
    <article className="mx-auto max-w-[640px] px-4 pt-6">
      <PageTitle>{t.deletionTitle}</PageTitle>
      <ol className="mt-5 list-decimal space-y-2 pl-5 text-[14.5px] leading-relaxed">
        {t.deletionSteps.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ol>
      <p className="mt-5 text-[14px] leading-relaxed text-ink-soft">{t.deletionWhat}</p>
      <p className="mt-3 text-[14px] leading-relaxed text-ink-soft">{t.deletionHelp}</p>
      {email ? (
        <p className="mt-2 text-[14px]">
          <a href={`mailto:${email}`} className="text-indigo underline">
            {email}
          </a>
        </p>
      ) : null}
      <p className="mt-6 text-[14px]">
        <Link href="/me/account" className="underline">
          {t.account} ›
        </Link>
      </p>
    </article>
  );
}
