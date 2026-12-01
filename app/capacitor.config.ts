import type { CapacitorConfig } from "@capacitor/cli";

/**
 * 앱은 웹 서비스 주소를 그대로 열어요. 코드는 웹 하나만 고치면 앱에도 반영돼요.
 * NORIVA_URL에 실제 서비스 주소(예: https://k-noriva.com)를 넣고 `npx cap sync`를 실행해요.
 */
const url = process.env.NORIVA_URL;
if (!url) throw new Error("NORIVA_URL 환경 변수에 서비스 주소를 넣어 주세요 (예: https://k-noriva.com)");

const config: CapacitorConfig = {
  appId: "kr.noriva.app",
  appName: "NORIVA",
  webDir: "www",
  // 웹이 앱 안인지 알아보는 표시 (web/src/lib/app-shell.ts). 앱 안에서는 웹 결제를 숨겨요.
  appendUserAgent: "NORIVAApp",
  server: { url, cleartext: false, allowNavigation: [new URL(url).host] },
  ios: { contentInset: "never" },
  // Android 15 이상은 앱이 상태 표시줄·내비게이션 막대 밑까지 그려져요. 그 막대만큼 웹 화면을 띄워 겹치지 않게 해요.
  android: { allowMixedContent: false, adjustMarginsForEdgeToEdge: "auto" },
};

export default config;
