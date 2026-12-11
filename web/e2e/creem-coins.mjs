/**
 * 웹 등불 결제(Creem) 흐름 시험. 진짜 Creem 대신 이 파일이 띄우는 가짜 Creem API를 써요. 돈이 드는 호출은 없어요.
 *   1) 웹:   DATABASE_URL=... READER_DEV_LOGIN=1 SESSION_SECRET=... CREEM_API_KEY=x CREEM_PRODUCT_ID=prod_pass \
 *            CREEM_WEBHOOK_SECRET=whsec_dGVzdC1zZWNyZXQ= CREEM_API_BASE=http://localhost:3197 npx next dev -p 3100
 *   2) 시험: DATABASE_URL=... CREEM_WEBHOOK_SECRET=whsec_dGVzdC1zZWNyZXQ= node e2e/creem-coins.mjs
 * 확인: 판매 관리에 Creem 상품 ID·달러 가격을 적은 묶음만 웹에서 달러로 보임 / 금액을 누르면 그 상품의 Creem 결제 창으로 감 /
 *       결제 완료 알림이 오면 등불이 한 번만 들어감 / 서명이 틀린 알림은 거절 / 모르는 상품은 500(다시 보내기) /
 *       전액 환불 알림이 오면 등불을 거둠 / 패스 가격·체험을 Creem 상품에서 읽음 / 앱 안에서는 웹 결제를 보여 주지 않음
 */
import http from "node:http";
import { createHmac, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import pg from "pg";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const SECRET = process.env.CREEM_WEBHOOK_SECRET ?? "whsec_dGVzdC1zZWNyZXQ=";
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL ?? "postgres://postgres@localhost:5432/noriva" });
const q = (text, values) => db.query(text, values).then((r) => r.rows);
const visible = (loc) => loc.first().waitFor({ timeout: 10000 }).then(() => true, () => false);
const check = (ok, what) => {
  if (!ok) throw new Error(`실패: ${what}`);
  console.log(`  ✓ ${what}`);
};
const run = randomUUID().slice(0, 8);

// 가짜 Creem: 결제 창 요청을 기억하고 결제 페이지 주소를 돌려줘요
const checkouts = [];
const creem = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    if (req.url === "/v1/checkouts") {
      const b = JSON.parse(body);
      checkouts.push(b);
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ id: `ch_${checkouts.length}`, checkout_url: `https://checkout.creem.test/${b.product_id}` }));
    }
    if (req.url.startsWith("/v1/products?product_id=prod_pass")) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ id: "prod_pass", price: 999, currency: "USD", billing_type: "recurring", trial_period_days: 3 }));
    }
    res.writeHead(404);
    res.end("{}");
  });
});

/** Creem과 같은 방식(Standard Webhooks)으로 서명한 알림 보내기 */
async function hook(event, secret = SECRET) {
  const raw = JSON.stringify(event);
  const id = `msg_${randomUUID()}`;
  const ts = String(Math.floor(Date.now() / 1000));
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const sig = createHmac("sha256", key).update(`${id}.${ts}.${raw}`).digest("base64");
  const r = await fetch(`${BASE}/api/creem/webhook`, { method: "POST", headers: { "content-type": "application/json", "webhook-id": id, "webhook-timestamp": ts, "webhook-signature": `v1,${sig}` }, body: raw });
  return { status: r.status, body: await r.json() };
}

async function main() {
  await new Promise((r) => creem.listen(3197, r));
  const browser = await chromium.launch();
  const page = await browser.newPage({ locale: "ko-KR" });
  try {
    await page.goto(`${BASE}/auth/dev?next=/coins`);
    if (new URL(page.url()).pathname === "/signup") {
      await page.getByLabel("모두 동의해요 (선택 항목 포함)").check();
      await Promise.all([page.waitForURL(`${BASE}/coins`), page.getByRole("button", { name: "동의하고 시작하기" }).click()]);
    }
    const [{ reader_id: readerId }] = await q(`select reader_id from reader_identities where provider = 'dev' and provider_user_id = 'local-dev'`);
    await q(`delete from coin_wallets where reader_id = $1`, [readerId]);

    // 판매 관리: 웹 결제 Creem, 55·115개 묶음만 웹 판매 (10개 묶음은 비워 둠)
    await q(`insert into studio_settings (key, value) values ('web_pay_mode', 'creem') on conflict (key) do update set value = 'creem'`);
    await q(`update coin_products set creem_product_id = '', price_usd_cents = 0`);
    const [p50] = await q(`update coin_products set creem_product_id = $1, price_usd_cents = 399 where coins = 50 returning id, coins, bonus_coins`, [`prod_c50${run}`]);
    await q(`update coin_products set creem_product_id = $1, price_usd_cents = 749 where coins = 100`, [`prod_c100${run}`]);

    await page.goto(`${BASE}/coins`);
    check(await visible(page.getByRole("button", { name: "US$3.99" })), "웹에서 55개 묶음이 달러 가격으로 보임");
    check(await visible(page.getByRole("button", { name: "US$7.49" })), "115개 묶음도 보임");
    check((await page.getByRole("button", { name: "1,200원" }).count()) === 0, "Creem 상품 ID가 없는 10개 묶음은 웹에서 안 보임");
    check(await visible(page.getByText("Creem이 달러(USD)로 처리해요")), "달러 결제 안내가 보임");

    // 줄의 글자(금액 칸이 아닌 곳)를 눌러도 그 상품의 Creem 결제 창
    await page.route("https://checkout.creem.test/**", (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<p>fake creem checkout</p>" }));
    const row = page.getByRole("button", { name: "US$3.99" });
    check((await row.evaluate((el) => getComputedStyle(el).cursor)) === "pointer", "등불 줄 위에서 손가락 커서");
    await row.getByText("보너스 +5").click();
    await page.waitForURL(/checkout\.creem\.test/);
    const ch = checkouts.at(-1);
    check(ch.product_id === `prod_c50${run}` && ch.metadata?.readerId === readerId && ch.success_url.endsWith("/coins?webpaid=1"), "고른 묶음의 Creem 상품으로 결제 창을 만듦");
    check(ch.request_id !== readerId, "결제마다 새 요청 번호를 씀");

    // 결제 완료 알림 → 등불
    const meta = ch.metadata;
    const done = (product, tran) => ({ eventType: "checkout.completed", object: { id: `ch_${tran}`, order: { id: `ord_${tran}`, transaction: `tran_${tran}`, product, amount: 399, currency: "USD", status: "paid", type: "onetime" }, metadata: meta } });
    const bad = await hook(done(`prod_c50${run}`, `bad${run}`), "whsec_" + Buffer.from("wrong").toString("base64"));
    check(bad.status === 401, "서명이 틀린 알림은 거절");
    const first = await hook(done(`prod_c50${run}`, `a${run}`));
    check(first.status === 200 && first.body.result === "ok", "결제 완료 알림으로 등불을 넣음");
    const again = await hook(done(`prod_c50${run}`, `a${run}`));
    check(again.body.result === "duplicate", "같은 알림이 다시 와도 한 번만");
    const [w] = await q(`select paid, free from coin_wallets where reader_id = $1`, [readerId]);
    check(w.paid === p50.coins && w.free === p50.bonus_coins, `등불 ${p50.coins}+보너스 ${p50.bonus_coins}이 한 번만 들어감`);
    const [pay] = await q(`select kind, store, currency, amount_minor, amount_krw, status from payments where store_transaction_id = $1`, [`tran_a${run}`]);
    check(pay.kind === "coin" && pay.store === "creem" && pay.currency === "USD" && pay.amount_minor === 399 && pay.amount_krw === 0, "결제 기록이 달러 금액으로 남음");
    const unknown = await hook(done(`prod_nope${run}`, `u${run}`));
    check(unknown.status === 500, "판매 관리에 없는 Creem 상품은 500으로 다시 보내게 함");

    await page.goto(`${BASE}/coins?webpaid=1`);
    check(await visible(page.getByText("등불을 넣는 중이에요")), "결제 뒤 돌아오면 안내가 보임");
    await page.goto(`${BASE}/me/payments`);
    check(await visible(page.getByText("US$3.99").or(page.getByText("$3.99"))), "결제 내역에 달러 금액이 보임");

    // 전액 환불 → 등불 회수
    const refund = await hook({ eventType: "refund.created", object: { id: `ref_${run}`, status: "succeeded", refund_amount: 399, transaction: { id: `tran_a${run}`, amount_paid: 399 } } });
    check(refund.body.result === "ok", "환불 알림을 받음");
    const [w2] = await q(`select paid, free from coin_wallets where reader_id = $1`, [readerId]);
    const [pay2] = await q(`select status from payments where store_transaction_id = $1`, [`tran_a${run}`]);
    check(w2.paid === 0 && w2.free === 0 && pay2.status === "refunded", "전액 환불되면 그 등불을 거둠");

    // 패스 가격·체험은 Creem 패스 상품에서 읽어 옴 (가짜 Creem: $9.99, 3일)
    await page.goto(`${BASE}/pass`);
    check(await visible(page.getByText("월 US$9.99")), "패스 화면 가격을 Creem 상품에서 읽음");
    check(await visible(page.getByText("첫 3일 무료").first()), "무료 체험 일수도 Creem 상품에서 읽음");

    // 앱 안에서는 웹 결제를 보여 주지 않음
    const app = await browser.newPage({ locale: "ko-KR", userAgent: "Mozilla/5.0 (Linux; Android 14) NORIVAApp/1.0" });
    await app.context().addCookies(await page.context().cookies());
    await app.goto(`${BASE}/coins`);
    check((await app.getByRole("button", { name: "US$3.99" }).count()) === 0, "앱 안에서는 달러 웹 결제 버튼이 없음");
    console.log("웹 등불 결제(Creem) 시험 통과");
  } finally {
    await browser.close();
    creem.close();
    await db.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
