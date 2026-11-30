/**
 * 관리자 회원·결제 시험: 회원 찾기 → 웹 결제 환불(가짜 토스) → 코인 지급 → 이용 제한하면 로그인 막힘 → 해제.
 *   웹: web-pay.mjs와 같은 설정 + STUDIO_OWNER_EMAIL=owner@e2e.test STUDIO_OWNER_PASSWORD_HASH=<'e2e-owner-password' 해시>
 *   시험: DATABASE_URL=... node e2e/admin-members.mjs
 */
import http from "node:http";
import { createRequire } from "node:module";
import pg from "pg";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL ?? "postgres://postgres@localhost:5432/noriva" });
const q = (text, values) => db.query(text, values).then((r) => r.rows);
const visible = (loc) => loc.first().waitFor({ timeout: 10000 }).then(() => true, () => false);
// 같은 화면으로 돌아오는 폼: 주소가 바뀔 때까지 기다려요
async function submit(page, button) {
  const before = page.url();
  await button.click();
  await page.waitForURL((u) => u.href !== before && u.href.includes("done="));
}
const check = (ok, what) => {
  if (!ok) throw new Error(`실패: ${what}`);
  console.log(`  ✓ ${what}`);
};

const cancels = [];
const toss = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const b = body ? JSON.parse(body) : {};
    if (req.url.endsWith("/cancel")) {
      cancels.push({ key: req.headers["idempotency-key"], amount: b.cancelAmount ?? null });
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ paymentKey: "pk_admin", orderId: "x", status: b.cancelAmount ? "PARTIAL_CANCELED" : "CANCELED", totalAmount: 11000, balanceAmount: 0 }));
    }
    res.writeHead(404);
    res.end("{}");
  });
});

async function main() {
  await new Promise((r) => toss.listen(3199, r));
  const browser = await chromium.launch();
  const reader = await browser.newPage({ locale: "ko-KR" });
  const studio = await browser.newPage({ locale: "ko-KR" });
  try {
    await reader.goto(`${BASE}/auth/dev?next=/me`);
    if (new URL(reader.url()).pathname === "/signup") {
      await reader.getByLabel("모두 동의해요 (선택 항목 포함)").check();
      await Promise.all([reader.waitForURL(`${BASE}/me`), reader.getByRole("button", { name: "동의하고 시작하기" }).click()]);
    }
    const [{ reader_id: id }] = await q(`select reader_id from reader_identities where provider = 'dev' and provider_user_id = 'local-dev'`);
    // 시험 상태: 지갑 100+15, 오늘 웹 결제 1건 (100코인+15 보너스, 11,000원)
    await q(`delete from coin_wallets where reader_id = $1`, [id]);
    await q(`insert into coin_wallets (reader_id, paid, free) values ($1, 100, 15)`, [id]);
    const [prod] = await q(`select id from coin_products where coins = 100 limit 1`);
    await q(`delete from payments where store = 'web' and store_transaction_id = 'pk_admin'`);
    const [pay] = await q(`insert into payments (reader_id, kind, product_id, amount_krw, store, store_transaction_id, status) values ($1, 'coin', $2, 11000, 'web', 'pk_admin', 'paid') returning id`, [id, prod.id]);

    await studio.goto(`${BASE}/studio/login`);
    await studio.getByLabel(/이메일/).fill("owner@e2e.test");
    await studio.getByLabel(/비밀번호/).fill("e2e-owner-password");
    await Promise.all([studio.waitForURL(`${BASE}/studio`), studio.getByRole("button", { name: "들어가기" }).click()]);

    await studio.goto(`${BASE}/studio/members?q=pk_admin`);
    check(await visible(studio.getByRole("link", { name: /시험 독자/ })), "결제 번호로 회원 찾기");
    await studio.getByRole("link", { name: /시험 독자/ }).first().click();
    await studio.waitForURL(/\/studio\/members\//);
    check(await visible(studio.getByRole("button", { name: "규정대로 11,000원 환불" })), "7일 안 미사용이면 전액 환불 금액을 보여줌");
    await submit(studio, studio.getByRole("button", { name: "규정대로 11,000원 환불" }));
    check(cancels.length === 1 && cancels[0].amount === null && cancels[0].key === `refund:${pay.id}`, "토스에 전액 취소를 한 번 요청 (같은 키)");
    const [w] = await q(`select paid, free from coin_wallets where reader_id = $1`, [id]);
    check(w.paid === 0 && w.free === 0, "충전 100·보너스 15 회수");
    const [p2] = await q(`select status from payments where id = $1`, [pay.id]);
    check(p2.status === "refunded", "결제가 환불로 바뀜");

    await studio.getByLabel("코인 수").fill("5");
    await studio.getByLabel("사유", { exact: true }).fill("e2e 보상");
    await submit(studio, studio.getByRole("button", { name: "반영하기" }));
    const [w2] = await q(`select free from coin_wallets where reader_id = $1`, [id]);
    check(w2.free === 5, "보너스 코인 5 지급");

    await studio.getByLabel("사유 (회원에게 알릴 내용)").fill("유료 회차 공유");
    await submit(studio, studio.getByRole("button", { name: "적용하기" }));
    await reader.goto(`${BASE}/me`);
    check(new URL(reader.url()).pathname === "/login", "제한하면 바로 로그아웃");
    await reader.goto(`${BASE}/auth/dev?next=/me`);
    check(reader.url().includes("error=restricted"), "제한 중에는 로그인 막힘");

    await studio.getByLabel("기간").selectOption("0");
    await submit(studio, studio.getByRole("button", { name: "적용하기" }));
    await reader.goto(`${BASE}/auth/dev?next=/me`);
    check(new URL(reader.url()).pathname === "/me", "제한을 풀면 다시 로그인");
    const logs = await q(`select action from admin_audit where target in ($1, $2) order by created_at`, [id, pay.id]);
    const acts = logs.map((l) => l.action);
    check(["view_member", "refund", "grant_coins", "restrict", "lift_restriction"].every((a) => acts.includes(a)), "열람·환불·지급·제한 기록이 남음");
  } finally {
    await browser.close();
    toss.close();
    await db.end();
  }
}

main().then(
  () => console.log("관리자 회원·결제 시험 통과"),
  (e) => {
    console.error(e.message);
    process.exit(1);
  },
);
