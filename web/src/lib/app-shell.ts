import "server-only";
import { headers } from "next/headers";

/** 앱(Capacitor)이 붙이는 표시. app/capacitor.config.ts의 appendUserAgent와 같아야 해요. */
export const APP_UA_MARK = "NORIVAApp";

/**
 * 지금 요청이 iOS·Android 앱에서 왔는지. 앱 안에서는 웹 결제(토스)를 보여주면 스토어 심사에서 거절돼서,
 * 결제 화면이 이 값을 보고 앱 결제만 보여줘요.
 */
export async function isAppRequest(): Promise<boolean> {
  return ((await headers()).get("user-agent") ?? "").includes(APP_UA_MARK);
}
