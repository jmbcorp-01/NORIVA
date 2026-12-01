/**
 * 앱(iOS·Android) 흐름 시험. 진짜 앱 대신 앱 표시(NORIVAApp)를 단 브라우저로 시험해요. 돈이 드는 호출은 없어요.
 *   1) 웹:   DATABASE_URL=... READER_DEV_LOGIN=1 SESSION_SECRET=... FCM_API_BASE=http://localhost:3198/v1 PUSH_SWEEP_MS=2000 npx next dev -p 3100
 *   2) 시험: DATABASE_URL=... node e2e/app-flow.mjs
 * 확인: 시스템 브라우저 로그인 → 한 번용 코드로 앱에 넘겨줌(가로챈 코드만으로는 못 씀, 두 번 못 씀) /
 *       앱 안 충전 화면은 스토어 결제만 / 새 알림이 푸시로 나가고 한 번만 / 로그아웃하면 이 기기 푸시 해제 / 스토어 알림 주소 보호
 */
import http from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import pg from "pg";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL ?? "postgres://postgres@localhost:5432/noriva" });
const q = (text, values) => db.query(text, values).then((r) => r.rows);
const check = (ok, what) => {
  if (!ok) throw new Error(`실패: ${what}`);
  console.log(`  ✓ ${what}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pair = () => {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
};

// 가짜 FCM: 받은 푸시를 모아요
const pushes = [];
const fcm = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    if (req.url === "/v1/messages:send") pushes.push(JSON.parse(body).message);
    res.writeHead(200, { "content-type": "application/json" });
    res.end("{}");
  });
});

async function main() {
  await new Promise((r) => fcm.listen(3198, r));
  const browser = await chromium.launch();
  const ua = `Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126 Mobile Safari/537.36 NORIVAApp`;
  const sys = await browser.newContext({ locale: "ko-KR" }); // 시스템 브라우저
  const app = await browser.newContext({ locale: "ko-KR", userAgent: ua }); // 앱 화면
  const page = await app.newPage();
  const token = `e2e-push-${randomBytes(8).toString("hex")}`;
  try {
    // 동의를 마친 시험 계정이 있게 해 둬요
    await page.goto(`${BASE}/auth/dev?next=/library`);
    if (new URL(page.url()).pathname === "/signup") {
      await page.getByLabel("모두 동의해요 (선택 항목 포함)").check();
      await Promise.all([page.waitForURL(`${BASE}/library`), page.getByRole("button", { name: "동의하고 시작하기" }).click()]);
    }
    const [{ reader_id: readerId }] = await q(`select reader_id from reader_identities where provider = 'dev' and provider_user_id = 'local-dev'`);
    await app.clearCookies();

    // 1) 시스템 브라우저에서 로그인 → 앱으로 돌아가기 화면
    const sysPage = await sys.newPage();
    const getCode = async (challenge) => {
      await sysPage.goto(`${BASE}/auth/dev?app=${challenge}&next=/coins`);
      const href = await sysPage.getByRole("link", { name: /앱으로 돌아가기/ }).getAttribute("href");
      return new URL(href).searchParams.get("code");
    };
    const a = pair();
    const code = await getCode(a.challenge);
    check(new URL(sysPage.url()).pathname === "/auth/app/return" && Boolean(code), "시스템 브라우저 로그인 뒤 앱으로 돌아가기 화면");
    check(!(await sys.cookies()).some((c) => c.name === "noriva_reader"), "시스템 브라우저에는 로그인 쿠키를 남기지 않음");

    // 가로챈 코드만으로는 못 씀
    const b = pair();
    const stolen = await getCode(b.challenge);
    await page.goto(`${BASE}/auth/app?code=${stolen}&verifier=${pair().verifier}`);
    check(page.url().includes("/login?error=expired"), "확인값이 다르면 코드를 써도 로그인되지 않음");

    // 앱이 가진 확인값으로 넘겨받기
    await page.goto(`${BASE}/auth/app?code=${code}&verifier=${a.verifier}`);
    check(new URL(page.url()).pathname === "/coins", "앱 화면에 로그인이 넘어오고 가려던 곳(충전)으로");
    await app.clearCookies();
    await page.goto(`${BASE}/auth/app?code=${code}&verifier=${a.verifier}`);
    check(page.url().includes("/login?error=expired"), "같은 코드는 두 번 못 씀");
    await page.goto(`${BASE}/auth/app?code=${(await getCode(a.challenge))}&verifier=${a.verifier}`);

    // 2) 앱 안 충전 화면: 스토어 결제만, 웹 결제 안내 없음
    await page.goto(`${BASE}/coins`);
    check(await page.getByText("App Store·Google Play 결제로 충전해요").isVisible(), "앱 안에서는 스토어 결제 안내");
    check((await page.getByText("토스페이먼츠").count()) === 0 && (await page.getByText("k-noriva.com").count()) === 0, "앱 안에서는 웹 결제·웹 주소를 안내하지 않음");
    check((await page.locator("main form button[type=submit]").count()) === 0, "앱 안 금액 버튼은 웹 결제로 보내지 않음");

    // 3) 푸시: 기기 등록 → 새 알림이 한 번만 나감
    const reg = await page.evaluate(async (t) => (await fetch("/api/push/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: t, platform: "android" }) })).status, token);
    check(reg === 200, "앱이 푸시 토큰을 등록함");
    await q(`update readers set night_push_agreed_at = now() where id = $1`, [readerId]); // 시험 시각이 밤이어도 나가게
    const [n] = await q(`insert into notifications (reader_id, kind, title, body, href) values ($1, 'new_episode', '시험 작품 3화가 올라왔어요', '3화 제목', '/series/x/3') returning id`, [readerId]);
    for (let i = 0; i < 30 && !pushes.some((p) => p.token === token); i++) await sleep(500);
    const mine = pushes.filter((p) => p.token === token);
    check(mine.length === 1 && mine[0].notification.title === "시험 작품 3화가 올라왔어요" && mine[0].data.href === "/series/x/3", "새 알림이 푸시로 나감 (누르면 그 회차로)");
    const [pn] = await q(`select pushed_at from notifications where id = $1`, [n.id]);
    check(pn.pushed_at !== null, "보낸 알림은 표시해 둠");
    await sleep(4500);
    check(pushes.filter((p) => p.token === token).length === 1, "같은 알림은 다시 보내지 않음");

    // 광고성 알림은 동의가 없으면 보내지 않음
    await q(`update readers set marketing_agreed_at = null where id = $1`, [readerId]);
    const [ad] = await q(`insert into notifications (reader_id, kind, title, body, href) values ($1, 'event', '코인 2배', '', '/coins') returning id`, [readerId]);
    for (let i = 0; i < 20; i++) {
      const [x] = await q(`select pushed_at from notifications where id = $1`, [ad.id]);
      if (x.pushed_at) break;
      await sleep(500);
    }
    check(!pushes.some((p) => p.token === token && /코인 2배/.test(p.notification.title)), "광고성 정보 동의가 없으면 광고 푸시를 보내지 않음");

    // 4) 로그아웃하면 이 기기 푸시 해제
    await page.goto(`${BASE}/me/account`);
    await page.getByRole("button", { name: "로그아웃" }).first().click();
    await page.waitForLoadState("networkidle");
    const left = await q(`select 1 from push_devices where token = $1`, [token]);
    check(left.length === 0, "로그아웃하면 이 기기로 푸시를 보내지 않음");

    // 5) 스토어 알림 주소: 이상한 알림은 무시, 구글 주소는 비밀 토큰 없이 못 부름
    const apple = await fetch(`${BASE}/api/iap/apple`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ signedPayload: "x.y.z" }) }).then((r) => r.json());
    check(apple.result === "ignored", "애플 알림 주소: 읽을 수 없는 알림은 무시");
    const google = await fetch(`${BASE}/api/iap/google`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    check(google.status === 403, "구글 알림 주소: 비밀 토큰이 없으면 거절");
  } finally {
    await q(`delete from push_devices where token = $1`, [token]).catch(() => {});
    await q(`delete from notifications where href in ('/series/x/3', '/coins') and title in ('시험 작품 3화가 올라왔어요', '코인 2배')`).catch(() => {});
    await browser.close();
    fcm.close();
    await db.end();
  }
}

main().then(
  () => console.log("앱 흐름 시험 통과"),
  (e) => {
    console.error(e.message);
    process.exit(1);
  },
);
