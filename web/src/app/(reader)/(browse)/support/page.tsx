import Link from "next/link";
import type { Metadata } from "next";
import { PageTitle } from "@/components/reader/parts";
import { businessInfo } from "@/lib/business";
import { DICT, getLocale } from "@/lib/i18n";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Help" };

const FAQ = {
  ko: [
    ["등불은 어떻게 써요?", "유료 회차를 열 때 써요. 보너스 등불을 먼저 쓰고, 그다음 충전 등불을 써요. 1화는 보통 등불 3개, 선공개 회차는 등불 5개예요."],
    ["무료로 볼 수 있는 회차는 몇 화예요?", "작품마다 달라요. 작품 화면 위쪽에 '10화까지 무료'처럼 표시돼 있고, 그 회차까지는 등불 없이 무료로 볼 수 있어요."],
    ["기다리면 무료는 뭐예요?", "작품마다 24시간에 1화씩 무료로 열 수 있어요. 작품 화면에 적힌 최신 회차와 선공개 회차는 빠져요."],
    ["산 회차는 계속 볼 수 있어요?", "네. 등불로 연 회차는 계속 소장돼요. '내 서재 > 소장'에서 볼 수 있어요."],
    ["대여권은 뭐예요?", "등불로 사서, 한 장으로 고른 회차 하나를 24시간 볼 수 있는 이용권이에요. 24시간은 회차를 연 때부터 세고, 지나면 다시 잠겨요. 산 대여권은 기한 없이 남아요. '내 서재 > 대여'에서 빌린 회차와 남은 시간을 볼 수 있어요."],
    ["환불은 어떻게 받아요?", "충전 후 7일 안에 쓰지 않은 충전 등불은 전액 환불돼요. 자세한 내용은 환불 규정을 봐 주세요."],
    ["다른 기기에서도 이어 볼 수 있어요?", "같은 계정으로 로그인하면 웹과 앱 어디서나 읽던 곳부터 이어 봐요."],
    ["웹에서도 등불을 살 수 있어요?", "네. 웹에서는 판매 대행사 Creem 결제로 등불과 패스(월 구독)를 살 수 있어요. 웹 결제는 달러(USD)로 이루어져요. 앱이나 웹에서 충전한 등불은 같은 계정이면 어디서나 써요."],
    ["앱에서 결제한 건 어떻게 환불해요?", "App Store나 Google Play 결제는 각 스토어에 환불을 요청해 주세요. 스토어에서 환불되면 그 등불은 자동으로 회수돼요."],
    ["영수증은 어디서 봐요?", "'내 정보 > 결제 내역'에서 웹 결제 영수증을 볼 수 있어요. 앱 결제 영수증은 스토어 구매 내역에 있어요."],
    ["작품 옆의 12세·15세는 뭐예요?", "작품마다 볼 수 있는 나이를 표시해요. 19세 작품은 본인 인증으로 성인임을 확인한 뒤에 볼 수 있어요."],
    ["탈퇴하면 어떻게 돼요?", "계정, 서재, 등불, 소장 회차가 바로 지워지고 되돌릴 수 없어요. 남은 충전 등불은 탈퇴 전에 환불을 요청해 주세요."],
  ],
  en: [
    ["How do lanterns work?", "Lanterns open paid episodes. Bonus lanterns are used first, then purchased lanterns. Most episodes cost 3 lanterns; early access costs 5."],
    ["How many episodes are free?", "It depends on the series. The series page shows it near the top, like \"First 10 episodes free\", and those episodes need no lanterns."],
    ["What is wait for free?", "Each series lets you open one episode free every 24 hours. The latest episodes shown on the series page and early-access episodes are excluded."],
    ["Do I keep episodes I buy?", "Yes. Episodes you open with lanterns stay in Library > Owned."],
    ["What are rental tickets?", "You buy them with lanterns. One ticket opens one episode of your choice for 24 hours from when you open it, then it locks again. Unused tickets don't expire. See your rentals and time left in Library > Rented."],
    ["How do refunds work?", "Unused purchased lanterns can be fully refunded within 7 days. See the Refund Policy for details."],
    ["Can I continue on another device?", "Log in with the same account on the web or the app to pick up where you left off."],
    ["Can I buy lanterns on the web?", "Yes. On the web you can buy lanterns and the Pass (monthly subscription) through our reseller Creem, paid in US dollars (USD). Lanterns bought in the app or on the web work anywhere with the same account."],
    ["How do I get a refund for an app purchase?", "Request it from App Store or Google Play. When the store refunds, we take back those lanterns automatically."],
    ["Where are my receipts?", "Web receipts are in Me > Payment history. App receipts are in your store purchase history."],
    ["What do 12+ and 15+ mean?", "Each series shows the age it's suitable for. 19+ series need identity verification."],
    ["What happens if I delete my account?", "Your account, library, lanterns and owned episodes are deleted right away for good. Request a refund of unused lanterns before deleting."],
  ],
};

export default async function Support() {
  const locale = await getLocale();
  const t = DICT[locale];
  const email = businessInfo().email;
  return (
    <div className="mx-auto max-w-[720px] px-4 pt-6">
      <PageTitle>{t.support}</PageTitle>
      <h2 className="mt-6 text-[16px] font-bold">{t.faq}</h2>
      <div className="mt-2 border-t border-line">
        {FAQ[locale].map(([q, a]) => (
          <details key={q} className="border-b border-line py-3.5">
            <summary className="cursor-pointer text-[15px] font-semibold">{q}</summary>
            <p className="mt-2 text-[14px] leading-relaxed text-ink-soft">{a}</p>
          </details>
        ))}
      </div>
      <p className="mt-6 flex flex-wrap gap-2 text-[14px]">
        <Link href="/notices" className="rounded-[6px] border border-line px-3 py-2">
          {t.noticesTitle}
        </Link>
        <Link href="/report" className="rounded-[6px] border border-line px-3 py-2">
          {t.reportLink}
        </Link>
        <Link href="/account-deletion" className="rounded-[6px] border border-line px-3 py-2">
          {t.deletionTitle}
        </Link>
      </p>
      <h2 className="mt-8 text-[16px] font-bold">{t.contact}</h2>
      <p className="mt-2 text-[14.5px] text-ink-soft">
        {email ? (
          <a href={`mailto:${email}`} className="text-indigo underline">
            {email}
          </a>
        ) : (
          "등록 예정"
        )}
      </p>
      <p className="mt-6 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-ink-soft">
        <Link href="/legal/refund">{t.refund}</Link>
        <Link href="/legal/terms">{t.terms}</Link>
        <Link href="/legal/privacy">{t.privacy}</Link>
        <Link href="/legal/youth">{t.youth}</Link>
        <Link href="/legal/operations">{t.operations}</Link>
        <Link href="/legal/copyright">{t.copyright}</Link>
      </p>
    </div>
  );
}
