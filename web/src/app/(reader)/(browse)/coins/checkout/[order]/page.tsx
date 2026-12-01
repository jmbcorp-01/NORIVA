import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { PageTitle } from "@/components/reader/parts";
import { TossCheckout } from "@/components/reader/toss-checkout";
import { isAppRequest } from "@/lib/app-shell";
import { DICT, getLocale } from "@/lib/i18n";
import { currentReader, safeNext } from "@/lib/reader-auth";
import { tossClientKey, tossConfigured, tossTestMode } from "@/lib/toss";
import { webOrder } from "@/lib/web-pay";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Checkout" };

function appUrl() {
  return (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
}

export default async function Checkout({ params, searchParams }: { params: Promise<{ order: string }>; searchParams: Promise<{ next?: string }> }) {
  const reader = await currentReader();
  const { order: orderId } = await params;
  if (!reader) redirect("/login?next=/coins");
  if (!tossConfigured() || (await isAppRequest())) redirect("/coins?error=disabled");
  const order = await webOrder(reader.id, orderId);
  if (!order) notFound();
  if (order.status !== "ready") redirect(order.status === "paid" ? "/me/payments" : "/coins");
  const next = safeNext((await searchParams).next);
  const t = DICT[await getLocale()];
  const back = `next=${encodeURIComponent(next)}`;
  return (
    <div className="mx-auto max-w-[480px] px-4 pt-6">
      <PageTitle>{t.checkoutTitle}</PageTitle>
      <div className="mt-5 rounded-[10px] border border-line bg-paper-raised p-5">
        <p className="text-[15.5px] font-bold">{order.orderName}</p>
        <p className="mt-2 text-[24px] font-bold">{t.won(order.amountKrw)}</p>
      </div>
      <p className="mt-4 text-[13px] leading-relaxed text-ink-soft">{t.checkoutNote}</p>
      {tossTestMode() ? <p className="mt-2 text-[12.5px] text-ochre">{t.checkoutTest}</p> : null}
      <div className="mt-5">
        <TossCheckout
          clientKey={tossClientKey()}
          customerKey={reader.id}
          orderId={order.id}
          orderName={order.orderName}
          amount={order.amountKrw}
          successUrl={`${appUrl()}/pay/toss/success?${back}`}
          failUrl={`${appUrl()}/pay/toss/fail?${back}`}
          email={reader.email}
          label={t.checkoutPay(t.won(order.amountKrw))}
          loadFail={t.checkoutLoadFail}
        />
      </div>
      <p className="mt-4 text-[11.5px] leading-relaxed text-ink-faint">{t.coinFoot}</p>
    </div>
  );
}
