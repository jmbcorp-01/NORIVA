import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { PageTitle } from "@/components/reader/parts";
import { DICT, getLocale } from "@/lib/i18n";
import { currentReader } from "@/lib/reader-auth";
import { paymentHistory } from "@/lib/web-pay";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Payment history" };

/** 원화가 아닌 결제(Paddle 달러 등)는 그 통화로 보여요. 금액은 최소 단위(센트)로 적혀 있어요. */
function amountLabel(r: { amountKrw: number; currency: string; amountMinor: number }, locale: "ko" | "en") {
  if (r.currency === "KRW") return DICT[locale].won(r.amountKrw);
  try {
    const digits = new Intl.NumberFormat("en-US", { style: "currency", currency: r.currency }).resolvedOptions().maximumFractionDigits ?? 2;
    return new Intl.NumberFormat(locale === "ko" ? "ko-KR" : "en-US", { style: "currency", currency: r.currency }).format(r.amountMinor / 10 ** digits);
  } catch {
    return `${r.amountMinor} ${r.currency}`;
  }
}

export default async function Payments() {
  const reader = await currentReader();
  if (!reader) redirect("/login?next=/me/payments");
  const locale = await getLocale();
  const t = DICT[locale];
  const rows = await paymentHistory(reader.id);
  const fmt = new Intl.DateTimeFormat(locale === "ko" ? "ko-KR" : "en-US", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" });
  return (
    <div className="mx-auto max-w-[640px] px-4 pt-5">
      <PageTitle>{t.payments}</PageTitle>
      {rows.length ? (
        <ul className="mt-4 border-t border-line">
          {rows.map((r) => {
            const receipt = typeof r.raw?.receiptUrl === "string" && r.raw.receiptUrl.startsWith("https://") ? r.raw.receiptUrl : null;
            return (
              <li key={r.id} className="flex items-center justify-between gap-3 border-b border-line py-3">
                <span className="min-w-0">
                  <span className="block text-[14.5px] font-semibold">
                    {amountLabel(r, locale)} <span className="text-[12.5px] font-normal text-ink-faint">· {t.payStore[r.store] ?? r.store}</span>
                  </span>
                  <span className="block text-[12px] text-ink-faint">{fmt.format(r.createdAt)}</span>
                </span>
                <span className="flex-none text-right text-[13px]">
                  <span className={`block font-semibold ${r.status === "paid" ? "text-pine" : "text-ink-soft"}`}>{t.payStatus[r.status] ?? r.status}</span>
                  {receipt ? (
                    <a href={receipt} target="_blank" rel="noopener noreferrer" className="block text-[12px] text-ink-faint underline">
                      {t.receipt}
                    </a>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="py-8 text-[13.5px] text-ink-faint">{t.noPayments}</p>
      )}
      <p className="mt-5 text-[12px] leading-relaxed text-ink-faint">
        {t.refundAsk}{" "}
        <Link href="/legal/refund" className="underline">
          {t.refund}
        </Link>
      </p>
    </div>
  );
}
