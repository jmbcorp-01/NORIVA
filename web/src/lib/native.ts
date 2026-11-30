/**
 * 앱(Capacitor) 기능 부르기. 앱은 웹 화면을 그대로 여는데, 그 화면에서 window.Capacitor로 앱 기능(결제, 브라우저, 푸시)을 써요.
 * 웹 브라우저에서는 모두 null이라 아무 일도 하지 않아요. 앱에 넣는 플러그인은 app/package.json에 있어요.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
type Cap = { isNativePlatform?: () => boolean; getPlatform?: () => string; Plugins?: Record<string, any> };

export function capacitor(): Cap | null {
  if (typeof window === "undefined") return null;
  const c = (window as unknown as { Capacitor?: Cap }).Capacitor;
  return c?.isNativePlatform?.() ? c : null;
}

export function plugin<T = any>(name: string): T | null {
  return (capacitor()?.Plugins?.[name] as T | undefined) ?? null;
}

export function platform(): "ios" | "android" | null {
  const p = capacitor()?.getPlatform?.();
  return p === "ios" || p === "android" ? p : null;
}

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** 앱 로그인 확인값: verifier는 앱에만 두고, 해시(challenge)만 로그인 주소에 실어 보내요 */
export async function newLoginChallenge(): Promise<{ verifier: string; challenge: string }> {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  return { verifier, challenge };
}

export const LOGIN_VERIFIER_KEY = "noriva_app_login";
