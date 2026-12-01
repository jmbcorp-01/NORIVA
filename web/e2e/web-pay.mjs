/**
 * 웹 결제(토스페이먼츠) 흐름 시험. 진짜 토스 대신 이 파일이 띄우는 가짜 토스 서버를 써요. 돈이 드는 호출은 없어요.
 *   1) 웹:   DATABASE_URL=... READER_DEV_LOGIN=1 SESSION_SECRET=... TOSS_CLIENT_KEY=test_ck_x TOSS_SECRET_KEY=test_sk_x TOSS_API_BASE=http://localhost:3199/v1 npx next dev -p 3100
 *   2) 시험: DATABASE_URL=... node e2e/web-pay.mjs
 * 확인: 주문 금액과 다르면 승인하지 않음 / 승인되면 코인이 한 번만 들어감 / 새로고침해도 두 번 안 들어감 /
 *       서버가 승인 뒤 꺼져도 웹훅으로 코인이 들어감 / 토스에서 전액 취소되면 코인을 회수함
 */
import http from "node:http";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import pg from "pg";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL ?? "postgres://postgres@localhost:5432/noriva" });
const q = (text, values) => db.query(text, values).then((r) => r.rows);
const visible = (loc) => loc.first().waitFor({ timeout: 10000 }).then(() => true, () => false);
const check = (ok, what) => {
  if (!ok) throw new Error(`실패: ${what}`);
  console.log(`  ✓ ${what}`);
};

// 가짜 토스: 승인한 결제를 기억하고, 조회·취소에 답해요
const pays = new Map();
const run = randomUUID().slice(0, 8); // 결제 번호가 이전 실행과 겹치지 않게
let confirmCalls = 0;
const toss = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const send = (code, obj) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(obj));
    };
    const b = body ? JSON.parse(body) : {};
    if (req.url === "/v1/payments/confirm") {
      confirmCalls++;
      if (pays.has(b.paymentKey)) return send(400, { code: "ALREADY_PROCESSED_PAYMENT", message: "이미 처리된 결제" });
      const p = { paymentKey: b.paymentKey, orderId: b.orderId, status: "DONE", method: "카드", totalAmount: b.amount, balanceAmount: b.amount, approvedAt: new Date().toISOString(), receipt: { url: "https://dashboard.tosspayments.com/receipt/x" } };
      pays.set(b.paymentKey, p);
      return send(200, p);
    }
    const m = req.url.match(/^\/v1\/payments\/([^/]+)(\/cancel)?$/);
    if (m && pays.has(decodeURIComponent(m[1]))) {
      const p = pays.get(decodeURIComponent(m[1]));
      if (m[2]) {
        const amt = b.cancelAmount ?? p.balanceAmount;
        p.balanceAmount -= amt;
        p.status = p.balanceAmount === 0 ? "CANCELED" : "PARTIAL_CANCELED";
      }
      return send(200, p);
    }
    send(404, { code: "NOT_FOUND_PAYMENT", message: "없음" });
  });
});

async function main() {
  await new Promise((r) => toss.listen(3199, r));
  const browser = await chromium.launch();
  const page = await browser.newPage({ locale: "ko-KR" });
  try {
    // 동의를 마친 시험 계정으로 로그인
    await page.goto(`${BASE}/auth/dev?next=/coins`);
    if (new URL(page.url()).pathname === "/signup") {
      await page.getByLabel("모두 동의해요 (선택 항목 포함)").check();
      await Promise.all([page.waitForURL(`${BASE}/coins`), page.getByRole("button", { name: "동의하고 시작하기" }).click()]);
    }
    const [{ reader_id: readerId }] = await q(`select reader_id from reader_identities where provider = 'dev' and provider_user_id = 'local-dev'`);
    await q(`delete from coin_wallets where reader_id = $1`, [readerId]);
    await q(`delete from web_orders where reader_id = $1`, [readerId]);
    const [prod] = await q(`select id, coins, bonus_coins, price_krw from coin_products where active order by price_krw limit 1`);
    check(Boolean(prod), "충전 상품이 있음");
    check(await visible(page.getByText("토스페이먼츠 결제 창이 열려요")), "웹에서는 토스 결제 안내가 보임");

    // 금액 버튼 → 주문 → 결제 화면
    await page.getByRole("button", { name: `${prod.price_krw.toLocaleString("ko-KR")}원` }).first().click();
    await page.waitForURL(/\/coins\/checkout\//);
    const orderId = page.url().match(/checkout\/([0-9a-f-]{36})/)[1];
    const [order] = await q(`select amount_krw, status from web_orders where id = $1`, [orderId]);
    check(order.amount_krw === prod.price_krw && order.status === "ready", "서버가 상품 가격으로 주문을 만듦");
    check(await visible(page.getByRole("button", { name: /결제하기/ })), "결제 화면에 결제 버튼");

    // 금액을 바꿔서 돌아오면 승인하지 않음
    await page.goto(`${BASE}/pay/toss/success?paymentKey=pk_bad_${run}&orderId=${orderId}&amount=${prod.price_krw - 100}`);
    check(page.url().includes("error=pay_amount") && confirmCalls === 0, "금액이 다르면 토스 승인을 부르지 않음");

    // 새 주문으로 정상 결제
    await page.goto(`${BASE}/coins`);
    await page.getByRole("button", { name: `${prod.price_krw.toLocaleString("ko-KR")}원` }).first().click();
    await page.waitForURL(/\/coins\/checkout\//);
    const order2 = page.url().match(/checkout\/([0-9a-f-]{36})/)[1];
    const ok = `${BASE}/pay/toss/success?paymentKey=pk_ok_${run}&orderId=${order2}&amount=${prod.price_krw}`;
    await page.goto(ok);
    const total = prod.coins + prod.bonus_coins;
    check(page.url().includes(`charged=${total}`), "결제 승인 후 코인 충전 안내");
    await page.goto(ok);
    const [w] = await q(`select paid, free from coin_wallets where reader_id = $1`, [readerId]);
    check(w.paid === prod.coins && w.free === prod.bonus_coins, "새로고침해도 코인이 한 번만 들어감");
    await page.goto(`${BASE}/me/payments`);
    check(await visible(page.getByText("결제 완료")), "결제 내역에 보임");
    check(await visible(page.getByRole("link", { name: "영수증" })), "영수증 링크");

    // 승인은 됐는데 서버가 코인을 넣기 전에 꺼진 경우 → 웹훅으로 마무리
    const [o3] = await q(`insert into web_orders (reader_id, product_id, order_name, amount_krw, status, payment_key) values ($1, $2, '시험', $3, 'confirming', $4) returning id`, [readerId, prod.id, prod.price_krw, `pk_lost_${run}`]);
    pays.set(`pk_lost_${run}`, { paymentKey: `pk_lost_${run}`, orderId: o3.id, status: "DONE", method: "카드", totalAmount: prod.price_krw, balanceAmount: prod.price_krw, receipt: null });
    const hook = (key) => fetch(`${BASE}/api/toss/webhook`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ eventType: "PAYMENT_STATUS_CHANGED", data: { paymentKey: key, status: "DONE" } }) }).then((r) => r.json());
    check((await hook(`pk_lost_${run}`)).result === "credited", "웹훅이 끊긴 결제의 코인을 넣음");
    check((await hook(`pk_lost_${run}`)).result === "nothing", "같은 웹훅이 다시 와도 한 번만");

    // 토스 화면에서 전액 취소 → 코인 회수
    const before = (await q(`select paid from coin_wallets where reader_id = $1`, [readerId]))[0].paid;
    pays.get(`pk_lost_${run}`).status = "CANCELED";
    check((await hook(`pk_lost_${run}`)).result === "refunded", "토스에서 취소되면 웹훅으로 코인 회수");
    const after = (await q(`select paid from coin_wallets where reader_id = $1`, [readerId]))[0].paid;
    check(before - after === prod.coins, "회수한 충전 코인이 묶음 수와 같음");
  } finally {
    await browser.close();
    toss.close();
    await db.end();
  }
}

main().then(
  () => console.log("웹 결제 시험 통과"),
  (e) => {
    console.error(e.message);
    process.exit(1);
  },
);
