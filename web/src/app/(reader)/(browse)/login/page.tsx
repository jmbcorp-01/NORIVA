import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { LoginButton } from "@/components/app/app-login-button";
import { LogoMark } from "@/components/logo";
import { LoginLogo } from "@/components/reader/login-logos";
import { DICT, getLocale } from "@/lib/i18n";
import { needsConsent } from "@/lib/consent";
import { enabledProviders, safeNext, signedInReader } from "@/lib/reader-auth";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Log in" };

// 제공자마다 정해진 버튼 색 (각 회사 로그인 버튼 안내에 맞춤)
const STYLE: Record<string, string> = {
  kakao: "bg-[#FEE500] text-[#191919]",
  naver: "bg-[#03C75A] text-white",
  google: "border border-line-strong bg-white text-[#1f1f1f]",
  apple: "bg-black text-white",
  dev: "border border-dashed border-line-strong bg-paper-raised text-ink-soft",
};

export default async function Login({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const { next, error } = await searchParams;
  const dest = safeNext(next);
  const signed = await signedInReader();
  if (signed) redirect(needsConsent(signed) ? `/signup?next=${encodeURIComponent(dest)}` : dest);
  const locale = await getLocale();
  const t = DICT[locale];
  const providers = enabledProviders();
  return (
    <section className="mx-auto max-w-[400px] px-4 pt-12">
      <LogoMark size={40} />
      <h1 className="mt-6 font-serif text-[22px] font-semibold">{t.loginTitle}</h1>
      <p className="mt-2 text-[14px] leading-relaxed text-ink-soft">{t.loginSub}</p>
      {error ? (
        <p role="alert" className="mt-4 rounded-[5px] bg-plum-soft px-3 py-2 text-[13px] text-plum">
          {t.loginErrors[error] ?? t.loginErrors.failed}
        </p>
      ) : null}
      <ul className="mt-8 space-y-2.5">
        {providers.length === 0 ? <li className="text-[13px] text-ink-faint">{t.loginNone}</li> : null}
        {providers.map((p) => (
          <li key={p}>
            {/* 웹: 제공자 화면으로 가는 일반 링크(자바스크립트 없이도 동작) / 앱: 시스템 브라우저로 열어요 */}
            <LoginButton provider={p} next={dest} className={`relative flex h-12 items-center justify-center rounded-[6px] text-[15px] font-semibold ${STYLE[p]}`}>
              {/* 로고는 왼쪽 끝, 글자는 가운데 (각 회사 버튼 안내 모양) */}
              <span className="absolute left-4 grid place-items-center">
                <LoginLogo provider={p} size={p === "google" ? 18 : 20} />
              </span>
              {t.loginWith[p]}
            </LoginButton>
          </li>
        ))}
      </ul>
      <p className="mt-6 text-[12px] leading-relaxed text-ink-faint">{t.loginTerms}</p>
    </section>
  );
}
