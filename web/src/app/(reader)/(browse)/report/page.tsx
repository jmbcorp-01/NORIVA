import type { Metadata } from "next";
import { btn, PageTitle } from "@/components/reader/parts";
import { reportAction } from "@/app/reader-actions";
import { DICT, getLocale } from "@/lib/i18n";
import { REPORT_KINDS } from "@/lib/notices";

export const metadata: Metadata = { title: "Report" };

/** 신고 (로그인하지 않아도 할 수 있어요) */
export default async function Report({ searchParams }: { searchParams: Promise<{ kind?: string; target?: string; done?: string; error?: string }> }) {
  const sp = await searchParams;
  const t = DICT[await getLocale()];
  const kind = REPORT_KINDS.includes(sp.kind as (typeof REPORT_KINDS)[number]) ? sp.kind : "other";
  const field = "mt-1.5 w-full rounded-[5px] border border-line bg-paper-raised px-3 text-[15px]";
  return (
    <div className="mx-auto max-w-[560px] px-4 pt-5">
      <PageTitle>{t.reportTitle}</PageTitle>
      <p className="mt-2 text-[13.5px] leading-relaxed text-ink-soft">{t.reportSub}</p>
      {sp.done ? (
        <p role="status" className="mt-4 rounded-[6px] bg-pine-soft px-3 py-2.5 text-[13px] text-pine">
          {t.reportDone}
        </p>
      ) : (
        <form action={reportAction} className="mt-5 space-y-4">
          {sp.error ? (
            <p role="alert" className="rounded-[5px] bg-plum-soft px-3 py-2 text-[13px] text-plum">
              {t.reportError}
            </p>
          ) : null}
          <label className="block text-[13px] font-medium text-ink-soft">
            {t.reportKind}
            <select name="kind" defaultValue={kind} className={`${field} h-11`}>
              {REPORT_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t.reportKinds[k]}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-[13px] font-medium text-ink-soft">
            {t.reportTarget}
            <input name="target" defaultValue={sp.target?.slice(0, 300) ?? ""} maxLength={300} className={`${field} h-11`} />
          </label>
          <label className="block text-[13px] font-medium text-ink-soft">
            {t.reportBody}
            <textarea name="body" required minLength={10} maxLength={2000} rows={6} className={`${field} py-2`} />
          </label>
          <label className="block text-[13px] font-medium text-ink-soft">
            {t.reportContact}
            <input name="contact" type="email" maxLength={200} className={`${field} h-11`} />
          </label>
          <button type="submit" className={`${btn.ink} w-full`}>
            {t.reportSend}
          </button>
        </form>
      )}
    </div>
  );
}
