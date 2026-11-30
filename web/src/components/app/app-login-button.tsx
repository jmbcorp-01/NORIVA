"use client";

import { LOGIN_VERIFIER_KEY, newLoginChallenge, plugin } from "@/lib/native";

/**
 * 로그인 버튼. 앱 안에서는 시스템 브라우저(사파리·크롬)로 로그인 화면을 열어요. 구글은 앱 안 화면 로그인을 막기 때문이에요.
 * 웹에서는 평소처럼 링크로 이동해요.
 */
export function LoginButton({ provider, next, className, children }: { provider: string; next: string; className: string; children: React.ReactNode }) {
  const href = `/auth/${provider}?next=${encodeURIComponent(next)}`;
  async function onClick(e: React.MouseEvent) {
    const Browser = plugin("Browser");
    if (!Browser) return; // 웹: 링크 그대로
    e.preventDefault();
    const { verifier, challenge } = await newLoginChallenge();
    try {
      localStorage.setItem(LOGIN_VERIFIER_KEY, verifier);
    } catch {}
    await Browser.open({ url: `${window.location.origin}${href}&app=${challenge}` });
  }
  return (
    <a href={href} onClick={onClick} className={className}>
      {children}
    </a>
  );
}
