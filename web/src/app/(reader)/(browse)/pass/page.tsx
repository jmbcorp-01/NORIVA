import Link from "next/link";
import type { Metadata } from "next";
import { btn, PageTitle } from "@/components/reader/parts";
import { PaddleCheckout, PassPendingRefresh } from "@/components/reader/paddle-checkout";
import { cancelPassAction, startPassAction } from "@/app/commerce-actions";
import { isAppRequest } from "@/lib/app-shell";
import { passInfo, testPaymentsEnabled } from "@/lib/commerce";
import { DICT, getLocale } from "@/lib/i18n";
import { paddleConfigured, paddleEnv, readerTag } from "@/lib/paddle";
import { currentReader } from "@/lib/reader-auth";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "NORIVA Pass" };

export default async function Pass({ searchParams }: { searchParams: Promise<{ paid?: string; error?: string }> }) {
  const reader = await currentReader();
  // 로그인하지 않아도 가격과 혜택, 약관은 보여요 (결제 회사 심사와 손님 안내용). 시작 버튼만 로그인으로 보내요
  const locale = await getLocale();
  const t = DICT[locale];
  const sp = await searchParams;
  const p = reader ? await passInfo(reader.id) : null;
  const app = await isAppRequest();
  // 웹: Paddle 결제 (키가 다 있을 때만) / 앱: 스토어 구독을 붙이기 전까지는 시험 결제만 (애플·구글 규정상 웹 결제 안내는 하지 않아요)
  const mode = !app && paddleConfigured() ? "paddle" : testPaymentsEnabled() ? "test" : "off";
  const fmt = new Intl.DateTimeFormat(locale === "ko" ? "ko-KR" : "en-US", { timeZone: "Asia/Seoul", year: "numeric", month: "long", day: "numeric" });
  const active = p && p.status === "active";
  return (
    <div className="mx-auto max-w-[560px] px-4 pt-5">
      <PageTitle>{t.pass}</PageTitle>
      {sp.error ? (
        <p role="alert" className="mt-4 rounded-[6px] bg-plum-soft px-3 py-2.5 text-[13px] text-plum">
          {t.payErrors[sp.error] ?? t.errorSub}
        </p>
      ) : null}
      {sp.paid && !active ? (
        <p role="status" className="mt-4 rounded-[6px] bg-pine-soft px-3 py-2.5 text-[13px] text-pine">
          {t.passPending}
          <PassPendingRefresh />
        </p>
      ) : null}
      <div className="mt-4 rounded-[10px] bg-[#1f2830] p-6 text-[#efe9dd]">
        <p className="text-[13px] opacity-70">{t.passPrice}</p>
        <p className="mt-1 font-serif text-[24px] font-semibold">{t.passPitch}</p>
        <ul className="mt-4 space-y-2 text-[14px]">
          {t.passPerks.map((x) => (
            <li key={x} className="flex gap-2">
              <span aria-hidden="true">✓</span>
              {x}
            </li>
          ))}
        </ul>
      </div>
      {active ? (
        <div className="mt-4 rounded-[8px] border border-line bg-paper-raised p-4">
          <p className="text-[15px] font-bold">{p.renews ? t.passActive(fmt.format(p.expiresAt)) : t.passEnding(fmt.format(p.expiresAt))}</p>
          {p.renews && p.store !== "app_store" && p.store !== "play" ? (
            <form action={cancelPassAction} className="mt-3">
              <button type="submit" className={`${btn.small} border border-line-strong bg-paper text-ink`}>
                {t.passCancel}
              </button>
            </form>
          ) : null}
          {p.store === "app_store" || p.store === "play" ? <p className="mt-2 text-[12.5px] text-ink-soft">{t.passStoreManaged}</p> : null}
        </div>
      ) : !reader ? (
        <Link href="/login?next=/pass" className={`${btn.seal} mt-4 flex w-full items-center justify-center`}>
          {t.passStart} · {t.passTrial}
        </Link>
      ) : mode === "paddle" ? (
        <div className="mt-4">
          <PaddleCheckout
            token={process.env.PADDLE_CLIENT_TOKEN ?? ""}
            env={paddleEnv()}
            priceId={process.env.PADDLE_PASS_PRICE_ID ?? ""}
            custom={readerTag(reader.id, process.env.PADDLE_WEBHOOK_SECRET ?? "")}
            email={reader.email}
            locale={locale}
            label={`${t.passStart} · ${t.passTrial}`}
            failMsg={t.passCheckoutFail}
            className={`${btn.seal} w-full disabled:opacity-50`}
          />
          <p className="mt-2 text-[12px] leading-relaxed text-ink-soft">{t.passPaddleNote}</p>
        </div>
      ) : (
        <form action={startPassAction} className="mt-4">
          <button type="submit" disabled={mode === "off"} className={`${btn.seal} w-full disabled:opacity-50`}>
            {t.passStart} · {t.passTrial}
          </button>
          {mode === "test" ? <p className="mt-2 text-[12px] text-ochre">{t.testPayNote}</p> : null}
        </form>
      )}
      <p className="mt-4 text-[11.5px] leading-relaxed text-ink-faint">{mode === "paddle" ? t.passFootWeb : t.passFoot}</p>
      <p className="mt-2 flex gap-3 text-[11.5px] text-ink-faint">
        <Link href="/legal/terms" className="underline">
          {t.terms}
        </Link>
        <Link href="/legal/refund" className="underline">
          {t.refund}
        </Link>
      </p>
    </div>
  );
}
