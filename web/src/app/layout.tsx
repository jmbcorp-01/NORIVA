import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { Noto_Serif_KR } from "next/font/google";
import "./globals.css";
import { AppBridge } from "@/components/app/app-bridge";
import { isAppRequest } from "@/lib/app-shell";
import { getLocale } from "@/lib/i18n";
import { currentReader } from "@/lib/reader-auth";

const pretendard = localFont({
  src: "../../node_modules/pretendard/dist/web/variable/woff2/PretendardVariable.woff2",
  variable: "--font-pretendard",
  weight: "45 920",
  display: "swap",
});

const serif = Noto_Serif_KR({
  variable: "--font-serif-kr",
  weight: ["500", "600"],
  subsets: ["latin"],
  display: "swap",
  preload: false,
});

// 노치·홈 막대가 있는 폰과 앱에서 화면을 끝까지 쓰고, 머리·탭 막대는 env(safe-area-inset-*)로 안전 영역만큼 띄워요
export const viewport: Viewport = { viewportFit: "cover" };

export const metadata: Metadata = {
  title: { default: "NORIVA", template: "%s · NORIVA" },
  description: "한국의 옛이야기가 지금의 웹툰이 되는 곳",
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // 앱 안에서만: 로그인 넘겨받기, 푸시 연결
  const app = await isAppRequest();
  const signedIn = app ? Boolean(await currentReader().catch(() => null)) : false;
  return (
    <html lang={await getLocale()} className={`${pretendard.variable} ${serif.variable}`}>
      <body className="min-h-dvh">
        {children}
        {app ? <AppBridge signedIn={signedIn} /> : null}
      </body>
    </html>
  );
}
