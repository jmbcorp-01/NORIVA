import { APP_SCHEME } from "@/lib/app-login-core";

/**
 * 시스템 브라우저에서 로그인이 끝난 뒤 보이는 화면: 앱을 다시 열어 로그인을 넘겨요.
 * 바로 열리지 않는 브라우저를 위해 버튼도 함께 보여줘요.
 */
export function GET(req: Request) {
  const code = new URL(req.url).searchParams.get("code") ?? "";
  const target = `${APP_SCHEME}://auth?code=${encodeURIComponent(code)}`;
  const esc = target.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="0;url=${esc}"><title>NORIVA</title>
<style>body{font-family:system-ui,sans-serif;background:#f4efe6;color:#1f2830;display:flex;min-height:100dvh;align-items:center;justify-content:center;margin:0;text-align:center}a{display:inline-block;margin-top:16px;padding:14px 24px;border-radius:6px;background:#1f2830;color:#f4efe6;text-decoration:none;font-weight:700}</style>
</head><body><main><p>로그인했어요. 앱으로 돌아가요.</p><p style="font-size:13px;opacity:.7">Signed in. Returning to the app.</p><a href="${esc}">앱으로 돌아가기 · Open app</a></main></body></html>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" } });
}
