import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { AppBuyButton, AppPurchaseRecovery } from "@/components/app/app-buy-button";
import { AppGetCard } from "@/components/reader/app-get-card";
import { LanternIcon } from "@/components/reader/icons";
import { btn, PageTitle } from "@/components/reader/parts";
import { startWebCoinAction, startWebPayAction, testChargeAction } from "@/app/commerce-actions";
import { PassPendingRefresh } from "@/components/reader/pass-pending";
import { RowSubmit } from "@/components/reader/row-submit";
import { RentalPacks } from "@/components/reader/rental-packs";
import { rentalOnSale, rentalPacks, ticketCount } from "@/lib/rental";
import { isAppRequest } from "@/lib/app-shell";
import { tossConfigured } from "@/lib/toss";
import { activeProducts, testPaymentsEnabled, wallet, webCoinProducts } from "@/lib/commerce";
import { DICT, getLocale } from "@/lib/i18n";
import { currentReader } from "@/lib/reader-auth";
import { passOnSale, webPaySettings } from "@/lib/web-pay-mode";
import { webtoonOnReader } from "@/lib/reader-visibility";
import { webPassOffer } from "@/lib/web-pass-offer";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Lanterns" };

export default async function Coins({ searchParams }: { searchParams: Promise<{ charged?: string; next?: string; error?: string; webpaid?: string; rented?: string }> }) {
  const reader = await currentReader();
  if (!reader) redirect("/login?next=/coins");
  const locale = await getLocale();
  const t = DICT[locale];
  const sp = await searchParams;
  const [w, allProducts, webProducts, webPay, offer, webtoonOn] = await Promise.all([
    wallet(reader.id),
    activeProducts(),
    webCoinProducts(),
    webPaySettings(),
    webPassOffer(),
    webtoonOnReader(),
  ]);
  // 대여권: 대여권 작품을 팔고 있거나 이미 가진 사람에게만 보여요. 등불로 사니 앱과 웹이 같아요
  const [rentOn, tickets, packs] = await Promise.all([rentalOnSale(), ticketCount(reader.id), rentalPacks()]);
  // 앱 안: 스토어 결제(애플·구글 규정상 웹 결제나 앱 설치 안내는 하지 않아요)
  // 웹: 토스 결제 → Creem 결제(판매 관리에서 켜고, Creem 상품 ID·달러 가격을 적은 묶음만) → 시험 결제(개발·시험 서버만) → 그 밖에는 앱에서 충전하도록 안내
  const app = await isAppRequest();
  const webPass = !app && webPay.mode === "creem";
  const mode = app ? "app" : tossConfigured() ? "toss" : webPass && webProducts.length > 0 ? "creem" : testPaymentsEnabled() ? "test" : "appOnly";
  const products = mode === "creem" ? webProducts : allProducts;
  const test = mode === "test";
  const next = sp.next && sp.next.startsWith("/series/") ? sp.next : "/coins";

  return (
    <div className="mx-auto max-w-[560px] px-4 pt-5">
      <PageTitle>{t.coinShop}</PageTitle>
      {sp.charged ? (
        <p role="status" className="mt-4 rounded-[6px] bg-pine-soft px-3 py-2.5 text-[13px] text-pine">
          {t.charged(Number(sp.charged) || 0)}
        </p>
      ) : null}
      {sp.rented ? (
        <p role="status" className="mt-4 rounded-[6px] bg-pine-soft px-3 py-2.5 text-[13px] text-pine">
          {t.rentBought(Number(sp.rented) || 0)}
        </p>
      ) : null}
      {sp.webpaid ? (
        <p role="status" className="mt-4 rounded-[6px] bg-pine-soft px-3 py-2.5 text-[13px] text-pine">
          {t.coinPending}
          <PassPendingRefresh />
        </p>
      ) : null}
      {sp.error ? (
        <p role="alert" className="mt-4 rounded-[6px] bg-plum-soft px-3 py-2.5 text-[13px] text-plum">
          {t.payErrors[sp.error] ?? t.unlockErrors[sp.error] ?? t.errorSub}
        </p>
      ) : null}
      <div className="mt-4 rounded-[10px] bg-[#1f2830] p-5 text-[#efe9dd]">
        <p className="text-[12.5px] opacity-70">{t.balance}</p>
        <p className="mt-1.5 flex items-center gap-2 text-[30px] font-bold">
          <LanternIcon size={26} /> {w.total.toLocaleString()}
        </p>
        <p className="mt-2 text-[12.5px] opacity-70">{t.balanceSplit(w.paid, w.free)}</p>
      </div>

      <h2 className="mt-6 text-[16px] font-bold">{t.charge}</h2>
      <p className="mt-0.5 text-[12px] text-ink-faint">{rentOn ? t.coinRuleRent : webtoonOn ? t.coinRule : t.coinRuleNovel}</p>
      {mode === "appOnly" ? (
        <AppGetCard t={t} iosUrl={webPay.iosUrl} androidUrl={webPay.androidUrl} className="mt-3" />
      ) : (
      <ul className="mt-3 space-y-2">
        {products.map((p) => (
          <li key={p.id}>
            {mode === "app" ? (
              <AppBuyButton
                ios={p.appleProductId}
                android={p.googleProductId}
                readerId={reader.id}
                label={t.won(p.priceKrw)}
                msg={t.appPay}
                className={rowClass(p.badge)}
                priceClassName={priceClass}
              >
                <CoinRowLabel p={p} t={t} />
              </AppBuyButton>
            ) : (
              <form action={mode === "toss" ? startWebPayAction : mode === "creem" ? startWebCoinAction : testChargeAction}>
                <input type="hidden" name="productId" value={p.id} />
                <input type="hidden" name="next" value={next} />
                {/* 줄 어디를 눌러도 결제 창이 열려요 (금액 칸만 누를 수 있으면 독자가 알아채지 못해요) */}
                <RowSubmit price={mode === "creem" ? t.usd(p.priceUsdCents) : t.won(p.priceKrw)} pendingLabel={t.payOpening} className={rowClass(p.badge)}>
                  <CoinRowLabel p={p} t={t} />
                </RowSubmit>
              </form>
            )}
          </li>
        ))}
      </ul>
      )}
      {mode === "app" ? <AppPurchaseRecovery readerId={reader.id} /> : null}
      {test ? <p className="mt-2 text-[12px] text-ochre">{t.testPayNote}</p> : null}
      <p className="mt-2 text-[12px] leading-relaxed text-ink-soft">{mode === "toss" ? t.coinPayWeb : mode === "creem" ? t.coinPayCreem : mode === "app" ? t.coinPayApp : mode === "appOnly" && webPass ? t.coinPayAppOnly : null}</p>

      {rentOn || tickets ? (
        <section aria-labelledby="rent" className="mt-7">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="rent" className="text-[16px] font-bold">
              {t.rentTitle}
            </h2>
            <span className="text-[13px] font-semibold text-indigo">{t.rentHave(tickets)}</span>
          </div>
          <p className="mb-3 mt-0.5 text-[12px] leading-relaxed text-ink-faint">{t.rentRule}</p>
          {rentOn ? <RentalPacks t={t} packs={packs} coins={w.total} back="/coins" /> : null}
          <p className="mt-2 text-[11.5px] leading-relaxed text-ink-faint">{t.rentBuyRefund}</p>
        </section>
      ) : null}

      {/* 패스: 웹은 Creem 결제가 켜졌을 때, 그 밖에는 시험 결제가 켜진 서버에서만 보여요 */}
      {passOnSale({ app, mode: webPay.mode, testPayments: testPaymentsEnabled() }) ? (
      <Link href="/pass" className="mt-4 flex items-center gap-3 rounded-[8px] border border-[#d8c5bf] bg-seal-soft p-3.5">
        <div className="flex-1">
          <p className="text-[14.5px] font-bold text-seal">
            {t.pass} · {webPass ? t.passPriceWeb(offer.usd) : t.passPrice}
          </p>
          <p className="mt-0.5 text-[12px] text-seal/80">{t.passPerks[0]}</p>
        </div>
        <span className={`${btn.small} bg-seal text-white`}>{t.passLearn}</span>
      </Link>
      ) : null}
      <p className="mt-4 text-[11.5px] leading-relaxed text-ink-faint">
        {t.coinFoot}{" "}
        <Link href="/legal/refund" className="underline">
          {t.refund}
        </Link>
      </p>
    </div>
  );
}

/** 등불 묶음 한 줄 (웹·앱 같은 모양). 줄 전체가 버튼이에요 */
function rowClass(badge: string | null) {
  return `group flex items-center gap-3 rounded-[8px] bg-paper-raised p-3.5 transition-colors hover:bg-paper-sunk ${badge === "많이 사요" ? "border-[1.5px] border-ink" : "border border-line hover:border-line-strong"}`;
}
const priceClass = "shrink-0 rounded-[6px] border border-line-strong bg-paper px-3 py-1.5 text-[13.5px] font-semibold text-ink group-hover:bg-paper-sunk";

/** 등불 묶음 줄의 왼쪽 (등불 아이콘, 개수, 보너스, 배지) */
function CoinRowLabel({ p, t }: { p: { coins: number; bonusCoins: number; badge: string | null }; t: (typeof DICT)[keyof typeof DICT] }) {
  return (
    <>
      <LanternIcon size={24} />
      <span className="flex flex-1 flex-wrap items-center gap-x-2 text-[16px] font-bold">
        {t.coinUnit(p.coins)}
        {p.bonusCoins ? <span className="text-[13px] text-seal">{t.bonus(p.bonusCoins)}</span> : null}
        {p.badge ? <span className="rounded-[3px] bg-ink px-1.5 py-0.5 text-[10.5px] text-paper">{p.badge}</span> : null}
      </span>
    </>
  );
}
