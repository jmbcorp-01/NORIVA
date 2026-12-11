/**
 * 웹 결제를 어떻게 할지 (순수 규칙, 시험용으로 따로 둬요. DB는 web-pay-mode.ts가 읽어요).
 *  - "creem": 웹에서 NORIVA 패스와 등불 묶음(Creem 상품 ID·달러 가격을 적은 것만)을 Creem으로 팔아요. Creem 키가 다 있을 때만 켜져요.
 *  - "app": 웹에서는 결제하지 않고 'NORIVA 앱에서 등불 충전'으로 안내해요. 읽기는 웹에서도 그대로 돼요 (같은 계정).
 * 기본은 "app"이에요: Creem 사업 인증이 끝나기 전에는 웹에서 실제 결제가 안 되니까요.
 * 앱 안에서는 이 설정과 상관없이 스토어 결제만 보여요 (애플·구글 규정상 웹 결제나 앱 설치 안내를 하지 않아요).
 */
export type WebPayMode = "creem" | "app";

export const WEB_PAY_KEYS = { mode: "web_pay_mode", ios: "app_ios_url", android: "app_android_url" } as const;

export type WebPaySettings = { mode: WebPayMode; iosUrl: string; androidUrl: string };

/** 저장된 값 + Creem 키 여부 → 실제로 쓸 웹 결제 방식 */
export function resolveWebPayMode(saved: string | null | undefined, creemReady: boolean): WebPayMode {
  return saved === "creem" && creemReady ? "creem" : "app";
}

/** 스토어 주소는 https 주소만 받아요 (그 밖에는 빈 값 → 버튼 대신 '스토어에서 NORIVA 검색' 안내) */
export function cleanStoreUrl(v: unknown): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s || s.length > 300) return "";
  try {
    const u = new URL(s);
    return u.protocol === "https:" ? u.toString() : "";
  } catch {
    return "";
  }
}

/**
 * 패스를 지금 팔고 있는지 (패스 안내·버튼을 보일지).
 * 시험 결제가 켜진 서버는 늘 보여요. 그 밖에는 웹이면서 Creem 결제가 켜졌을 때만이에요 (앱 스토어 구독은 아직 없어요).
 */
export function passOnSale(p: { app: boolean; mode: WebPayMode; testPayments: boolean }): boolean {
  return p.testPayments || (!p.app && p.mode === "creem");
}
