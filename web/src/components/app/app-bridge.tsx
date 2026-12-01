"use client";

import { useEffect } from "react";
import { APP_SCHEME } from "@/lib/app-login-core";
import { backAction } from "@/lib/back-nav";
import { LOGIN_VERIFIER_KEY, platform, plugin } from "@/lib/native";

/* eslint-disable @typescript-eslint/no-explicit-any */
const store = {
  get: (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  del: (k: string) => {
    try {
      localStorage.removeItem(k);
    } catch {}
  },
};

/**
 * 앱 안에서만 쓰는 연결 (레이아웃에 한 번):
 *  - 시스템 브라우저 로그인이 끝나 앱이 다시 열리면(kr.noriva.app://auth?code=...) 로그인을 넘겨받아요.
 *  - 안드로이드 뒤로 버튼·제스처: 이전 화면 → (없으면) 홈 → 홈이면 앱 닫기.
 *  - 로그인한 독자는 푸시 토큰을 서버에 알려요. 알림을 누르면 그 화면으로 가요.
 */
export function AppBridge({ signedIn }: { signedIn: boolean }) {
  useEffect(() => {
    const App = plugin("App");
    if (!App) return;
    const handles: Promise<{ remove: () => void }>[] = [];
    handles.push(
      App.addListener("appUrlOpen", ({ url }: { url: string }) => {
        if (!url?.startsWith(`${APP_SCHEME}://auth`)) return;
        const code = new URL(url).searchParams.get("code") ?? "";
        const verifier = store.get(LOGIN_VERIFIER_KEY) ?? "";
        store.del(LOGIN_VERIFIER_KEY);
        plugin("Browser")?.close?.().catch?.(() => {});
        window.location.href = `/auth/app?code=${encodeURIComponent(code)}&verifier=${encodeURIComponent(verifier)}`;
      }),
    );
    handles.push(
      App.addListener("backButton", ({ canGoBack }: { canGoBack: boolean }) => {
        const act = backAction(canGoBack, window.location.pathname);
        if (act === "back") window.history.back();
        else if (act === "home") window.location.href = "/";
        else App.exitApp?.();
      }),
    );
    const Push = plugin("FirebaseMessaging");
    if (Push) {
      handles.push(
        Push.addListener("notificationActionPerformed", (e: any) => {
          const href = e?.notification?.data?.href;
          if (typeof href === "string" && href.startsWith("/") && !href.startsWith("//")) window.location.href = href;
        }),
      );
    }
    return () => {
      for (const h of handles) h.then((x) => x.remove()).catch(() => {});
    };
  }, []);

  useEffect(() => {
    const Push = plugin("FirebaseMessaging");
    const os = platform();
    if (!signedIn || !Push || !os) return;
    // 앱을 켤 때마다 한 번만 알려요
    try {
      if (sessionStorage.getItem("noriva_push_sent")) return;
    } catch {}
    (async () => {
      let perm = (await Push.checkPermissions()).receive;
      if (perm === "prompt" || perm === "prompt-with-rationale") perm = (await Push.requestPermissions()).receive;
      if (perm !== "granted") return;
      const { token } = await Push.getToken();
      if (!token) return;
      const res = await fetch("/api/push/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token, platform: os }) });
      if (res.ok)
        try {
          sessionStorage.setItem("noriva_push_sent", "1");
        } catch {}
    })().catch(() => {});
  }, [signedIn]);

  return null;
}
