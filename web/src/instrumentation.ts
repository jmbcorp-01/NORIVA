// 웹 서버가 켜질 때 한 번: 기본 지침·금지 표현·소재가 DB에 없으면 넣어요.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { applyAppSecrets } = await import("./lib/app-secrets");
    applyAppSecrets();
  }
  if (process.env.NEXT_RUNTIME !== "nodejs" || !(process.env.DATABASE_URL || process.env.DB_HOST)) return;
  try {
    const { db } = await import("./db");
    const { ensureDefaults } = await import("./db/defaults");
    const r = await ensureDefaults(db);
    console.log(`defaults: guidelines +${r.added} ~${r.updated}, banned +${r.banned}, sources +${r.sources}`);
  } catch (e) {
    console.error("defaults failed", e);
  }
  // 앱 푸시: 알림함에 쌓인 알림을 1분마다 보내요 (FCM 키가 있을 때만)
  const { startPushLoop } = await import("./lib/push");
  startPushLoop();
}

/**
 * 화면·API에서 처리하지 못한 서버 오류를 한 줄로 남겨요. 'crashed'가 들어간 줄은 CloudWatch 경보(AppErrors)가 세요.
 * 비밀 값이 섞이지 않게 주소(검색어 제외)와 오류 메시지만 적어요.
 */
export function onRequestError(err: unknown, request: { path: string; method: string }, context: { routePath?: string; routeType?: string }) {
  const e = err as { message?: string; digest?: string };
  const path = request.path.split("?")[0];
  console.error(`crashed ${request.method} ${path} route=${context.routePath ?? "-"} type=${context.routeType ?? "-"} digest=${e.digest ?? "-"}: ${e.message ?? String(err)}`);
}
