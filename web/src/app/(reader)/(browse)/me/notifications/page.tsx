import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import { btn, PageTitle } from "@/components/reader/parts";
import { saveNotifPrefs } from "@/app/reader-actions";
import { db, schema } from "@/db";
import { DICT, getLocale } from "@/lib/i18n";
import { currentReader } from "@/lib/reader-auth";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Notification settings" };

export default async function NotifSettings({ searchParams }: { searchParams: Promise<{ saved?: string; changed?: string }> }) {
  const reader = await currentReader();
  if (!reader) redirect("/login?next=/me/notifications");
  const locale = await getLocale();
  const t = DICT[locale];
  const [p] = await db.select().from(schema.notificationPrefs).where(eq(schema.notificationPrefs.readerId, reader.id));
  const sp = await searchParams;
  const v = { newEpisode: p?.newEpisode ?? true, waitFree: p?.waitFree ?? true, events: Boolean(reader.marketingAgreedAt), nightPush: Boolean(reader.nightPushAgreedAt) };
  const date = new Intl.DateTimeFormat(locale === "ko" ? "ko-KR" : "en-US", { timeZone: "Asia/Seoul", year: "numeric", month: "long", day: "numeric" });
  // 광고성 정보 수신 동의·철회 결과를 날짜와 함께 알려요
  const notices = (sp.changed ?? "")
    .split(",")
    .filter((c) => /^[mn][01]$/.test(c))
    .map((c) => t.consentChanged(c[0] === "m" ? t.marketingName : t.nightName, c[1] === "1", date.format(new Date())));
  const rows = [
    { name: "newEpisode", label: t.notifNew, sub: t.notifNewSub },
    { name: "waitFree", label: t.notifWait, sub: t.notifWaitSub },
    { name: "events", label: t.notifEvents, sub: t.notifEventsSub },
    { name: "nightPush", label: t.notifNight, sub: t.notifNightSub },
  ] as const;
  return (
    <div className="mx-auto max-w-[640px] px-4 pt-5">
      <PageTitle>{t.notifSettings}</PageTitle>
      {sp.saved ? <p className="mt-3 text-[13px] text-pine">✓</p> : null}
      {notices.map((n) => (
        <p key={n} role="status" className="mt-2 rounded-[6px] bg-pine-soft px-3 py-2.5 text-[13px] text-pine">
          {n}
        </p>
      ))}
      <form action={saveNotifPrefs} className="mt-4">
        <ul className="border-t border-line">
          {rows.map((r) => (
            <li key={r.name} className="border-b border-line">
              <label className="flex items-center gap-3 py-4">
                <span className="flex-1">
                  <span className="block text-[15px] font-semibold">{r.label}</span>
                  <span className="block text-[12.5px] text-ink-faint">{r.sub}</span>
                </span>
                <input type="checkbox" name={r.name} defaultChecked={v[r.name]} className="h-5 w-5 accent-[var(--ink)]" />
              </label>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-[12px] text-ink-faint">{t.notifEventsLegal}</p>
        <p className="mt-1 text-[12px] text-ink-faint">{t.pushLater}</p>
        <button type="submit" className={`${btn.ink} mt-5 w-full`}>
          {t.save}
        </button>
      </form>
    </div>
  );
}
