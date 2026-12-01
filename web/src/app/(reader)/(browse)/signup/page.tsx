import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { AgreeAll } from "@/components/reader/agree-all";
import { btn, PageTitle } from "@/components/reader/parts";
import { signupAction } from "@/app/reader-actions";
import { needsConsent } from "@/lib/consent";
import { DICT, getLocale } from "@/lib/i18n";
import { pendingSignup, safeNext, signedInReader } from "@/lib/reader-auth";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Sign up" };

/** 처음 가입하는 사람(가입 대기)이나, 약관이 바뀌어 다시 동의해야 하는 회원이 오는 화면이에요. */
export default async function Signup({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const { next, error } = await searchParams;
  const dest = safeNext(next);
  const [pending, member] = await Promise.all([pendingSignup(), signedInReader()]);
  if (member && !needsConsent(member)) redirect(dest);
  if (!member && !pending) redirect(`/login?error=expired&next=${encodeURIComponent(dest)}`);
  const t = DICT[await getLocale()];
  const name = member?.nickname ?? (pending?.name || "");

  const row = (field: string, label: string, req: boolean, href?: string) => (
    <label className="flex items-center gap-3 py-2.5 text-[14.5px]">
      <input type="checkbox" name={field} data-consent required={req} className="h-5 w-5 flex-none accent-[var(--ink)]" />
      <span className="flex-1">
        <span className={req ? "font-semibold text-seal" : "text-ink-faint"}>[{req ? t.required : t.optional}]</span> {label}
      </span>
      {href ? (
        <Link href={href} target="_blank" className="text-[12.5px] text-ink-faint underline">
          {t.viewDoc}
        </Link>
      ) : null}
    </label>
  );

  return (
    <section className="mx-auto max-w-[480px] px-4 pt-8">
      <PageTitle>{t.signupTitle}</PageTitle>
      <p className="mt-2 text-[14px] leading-relaxed text-ink-soft">{member ? t.signupAgain : t.signupSub(name || "")}</p>
      {error ? (
        <p role="alert" className="mt-4 rounded-[5px] bg-plum-soft px-3 py-2 text-[13px] text-plum">
          {t.signupRequired}
        </p>
      ) : null}
      <form action={signupAction} className="mt-6">
        <input type="hidden" name="next" value={dest} />
        <AgreeAll label={t.agreeAll} />
        <div className="mt-3 px-1">
          {row("age14", t.agreeAge, true)}
          {row("terms", t.agreeTerms, true, "/legal/terms")}
          {row("privacy", t.agreePrivacy, true, "/legal/privacy")}
          <dl className="mb-2 ml-8 rounded-[6px] bg-paper-sunk px-3 py-2.5 text-[12px] leading-relaxed text-ink-soft">
            {t.privacySummary.map(([k, v]) => (
              <div key={k} className="flex gap-2">
                <dt className="w-[72px] flex-none font-semibold">{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
            <p className="mt-1 text-ink-faint">{t.privacyRefuse}</p>
          </dl>
          {row("marketing", t.agreeMarketing, false)}
          <p className="mb-1 ml-8 text-[12px] leading-relaxed text-ink-faint">{t.marketingSummary}</p>
          {row("nightPush", t.agreeNight, false)}
        </div>
        <button type="submit" className={`${btn.ink} mt-6 w-full`}>
          {t.signupStart}
        </button>
      </form>
    </section>
  );
}
