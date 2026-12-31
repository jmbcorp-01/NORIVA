/**
 * 독자 흐름 전체 시험 (비평 F7): 로그인 → 가입 동의 → 무료 회차 → 코인 회차 열기 → 관심 작품 담기 → 서재 확인 → 새 회차 알림.
 *
 * 로컬에서 돌려요. 돈이 드는 호출은 없어요.
 *   1) 시험 DB로 웹을 띄워요:  DATABASE_URL=postgres://... READER_DEV_LOGIN=1 SESSION_SECRET=... npx next dev -p 3100
 *   2) 다른 창에서:            DATABASE_URL=postgres://... node e2e/reader-flow.mjs
 * 시험용 작품을 새로 만들고 끝나면 지워요.
 */
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import pg from "pg";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL ?? "postgres://postgres@localhost:5432/noriva" });
const q = (text, values) => db.query(text, values).then((r) => r.rows);

function check(ok, what) {
  if (!ok) throw new Error(`실패: ${what}`);
  console.log(`  ✓ ${what}`);
}

const slug = `e2e-${randomUUID().slice(0, 8)}`;
const panel = (i) => ({ index: i, image: `e2e/${slug}/${i}.png`, gapBefore: "normal", bubbles: [{ shape: "speech", text: `대사 ${i}`, box: { x: 10, y: 10, w: 40, h: 12 }, tail: null }], sfx: null });

async function setup() {
  // 웹툰은 기본으로 숨겨져 있어요 (판매 관리 '독자 화면에 웹툰 보이기'). 시험 작품이 웹툰이라 시험 DB에서 켜요
  await q(`insert into studio_settings (key, value) values ('reader_webtoon', 'on') on conflict (key) do update set value = 'on'`);
  const [s] = await q(
    `insert into series (slug, title, title_en, genre, status, brief, logline, root_note, cover_url, auto_approve, logline_en, root_note_en, schedule_days, paid, free_episodes, wait_free, is_dummy)
     values ($1, '시험 작품 E2E', 'E2E Test', 'fantasy', 'serializing', '{"ageRating":"15"}', '시험', '', '', '{}', '', '', '[]', true, 1, false, false) returning id`,
    [slug],
  );
  for (const n of [1, 2]) {
    const [e] = await q(
      `insert into episodes (series_id, number, title, title_en, logline, status, publish_at, price_coins, early_access)
       values ($1, $2, $3, '', '', 'published', now() - interval '1 day', $4, false) returning id`,
      [s.id, n, `${n}화 제목`, n === 1 ? 0 : 3],
    );
    for (const locale of ["ko", "en"]) {
      await q(`insert into episode_assets (episode_id, locale, panels) values ($1, $2, $3)`, [e.id, locale, JSON.stringify([panel(1), panel(2)])]);
    }
  }
  return s.id;
}

async function main() {
  const seriesId = await setup();
  const browser = await chromium.launch();
  const page = await browser.newPage({ locale: "ko-KR" });
  try {
    console.log(`시험 작품 ${slug}`);
    // 시험 계정을 지우고 처음 가입하는 사람처럼 시작해요
    await q(`delete from readers where id in (select reader_id from reader_identities where provider = 'dev' and provider_user_id = 'local-dev')`);
    await page.goto(`${BASE}/auth/dev?next=/library`);
    check(new URL(page.url()).pathname === "/signup", "처음 로그인하면 가입 동의 화면으로");
    const before = await q(`select 1 from reader_identities where provider = 'dev' and provider_user_id = 'local-dev'`);
    check(before.length === 0, "동의하기 전에는 회원을 만들지 않음");
    await page.getByLabel("모두 동의해요 (선택 항목 포함)").check();
    await Promise.all([page.waitForURL(`${BASE}/library`), page.getByRole("button", { name: "동의하고 시작하기" }).click()]);
    const [reader] = await q(`select reader_id from reader_identities where provider = 'dev' and provider_user_id = 'local-dev'`);
    check(Boolean(reader), "동의하고 시작하면 회원이 생기고 원래 가려던 곳으로");
    const consents = await q(`select kind, agreed from reader_consents where reader_id = $1`, [reader.reader_id]);
    check(consents.length === 5 && consents.every((c) => c.agreed), "동의 5개(필수 3, 선택 2)가 기록됨");

    // 이벤트 알림을 끄면 광고성 정보 동의 철회가 기록되고 날짜와 함께 알려요
    await page.goto(`${BASE}/me/notifications`);
    await page.getByRole("checkbox", { name: /^이벤트·혜택/ }).uncheck();
    await Promise.all([page.waitForURL(/changed=/), page.getByRole("button", { name: "저장" }).click()]);
    check(await page.getByText(/일에 광고성 정보 수신에 동의를 철회했어요/).isVisible(), "철회 결과를 날짜와 함께 보여줌");
    const [m] = await q(`select marketing_agreed_at, night_push_agreed_at from readers where id = $1`, [reader.reader_id]);
    check(m.marketing_agreed_at === null && m.night_push_agreed_at === null, "광고성 정보·야간 동의가 모두 꺼짐");
    const logs = await q(`select kind from reader_consents where reader_id = $1 and agreed = false order by kind`, [reader.reader_id]);
    check(logs.map((l) => l.kind).join(",") === "marketing,night_push", "철회 기록이 남음");

    await page.goto(`${BASE}/series/${slug}/1`);
    check((await page.locator("figure[data-panel]").count()) === 2, "무료 1화의 컷 2개가 보임");
    check((await page.getByRole("link", { name: /2화 2화 제목/ }).count()) === 1, "1화 끝에 다음 화 미리보기 (2화 제목)");
    check((await page.getByRole("link", { name: "이 회차 신고" }).count()) === 1, "회차 끝에 신고 링크");
    await page.goto(`${BASE}/series/${slug}`);
    check(await page.getByText("15세 이용가").first().isVisible(), "작품 화면에 연령 등급");

    await page.goto(`${BASE}/series/${slug}/2`);
    check(page.url().includes("open=2"), "코인 회차 2화는 잠겨서 회차 열기로 감");

    await q(`insert into coin_wallets (reader_id, paid, free) values ($1, 10, 0) on conflict (reader_id) do update set paid = 10, free = 0`, [reader.reader_id]);
    await page.goto(`${BASE}/series/${slug}?open=2`);
    await page.locator("form button[type=submit]").filter({ hasText: /3/ }).first().click();
    await page.waitForURL(`**/series/${slug}/2`);
    check((await page.locator("figure[data-panel]").count()) === 2, "코인으로 연 2화가 보임");
    const [w] = await q(`select paid + free as coins from coin_wallets where reader_id = $1`, [reader.reader_id]);
    check(Number(w.coins) === 7, "코인 3개가 한 번만 빠짐 (10 → 7)");
    await page.goto(`${BASE}/series/${slug}/2`);
    const [w2] = await q(`select paid + free as coins from coin_wallets where reader_id = $1`, [reader.reader_id]);
    check(Number(w2.coins) === 7, "다시 열어도 코인이 더 빠지지 않음");

    await page.getByRole("button", { name: "관심 작품에 담기" }).first().click();
    await page.waitForLoadState("networkidle");
    const marks = await q(`select 1 from bookmarks where reader_id = $1 and series_id = $2`, [reader.reader_id, seriesId]);
    check(marks.length === 1, "마지막 화 끝에서 관심 작품 담기");
    await page.goto(`${BASE}/library?tab=saved`);
    check(await page.getByText("시험 작품 E2E").first().isVisible(), "서재 관심 목록에 보임");

    // 탈퇴: 회원은 지워지고, 결제 기록은 탈퇴 시점 회원 번호와 함께 남아요
    const [prod] = await q(`select id from coin_products limit 1`);
    const [pay] = await q(`insert into payments (reader_id, kind, product_id, amount_krw, store, store_transaction_id, status) values ($1, 'coin', $2, 1000, 'test', $3, 'paid') returning id`, [reader.reader_id, prod.id, `e2e-del-${slug}`]);
    await page.goto(`${BASE}/me/account`);
    await page.getByText("회원 탈퇴").first().click();
    await page.locator("#confirm").fill("탈퇴");
    await Promise.all([page.waitForURL(`${BASE}/`), page.locator("form").filter({ has: page.locator("#confirm") }).getByRole("button").click()]);
    const gone = await q(`select 1 from readers where id = $1`, [reader.reader_id]);
    check(gone.length === 0, "탈퇴하면 회원이 지워짐");
    const [kept] = await q(`select reader_id, raw from payments where id = $1`, [pay.id]);
    check(kept.reader_id === null && kept.raw.deletedMember?.readerId === reader.reader_id, "결제 기록은 탈퇴 시점 회원 번호와 함께 남음");
    await q(`delete from payments where id = $1`, [pay.id]);
  } finally {
    await browser.close();
    if (!process.env.KEEP) await q(`delete from series where slug = $1`, [slug]);
    await db.end();
  }
}

main().then(
  () => console.log("독자 흐름 시험 통과"),
  (e) => {
    console.error(e.message);
    process.exit(1);
  },
);
