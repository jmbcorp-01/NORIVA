/**
 * 뒤로 가기 시험: 회차 화면에서 작품 상세로 돌아간 뒤 뒤로 가면 회차로 다시 들어가지 않아야 해요.
 * 로컬에서 돌려요. 돈이 드는 호출은 없어요.
 *   1) 시험 DB로 웹을 띄워요:  DATABASE_URL=postgres://... SESSION_SECRET=... npx next dev -p 3100
 *   2) 다른 창에서:            DATABASE_URL=postgres://... node e2e/back-nav.mjs
 * 시험용 작품을 새로 만들고 끝나면 지워요.
 */
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import pg from "pg";

const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL ?? "postgres://postgres@localhost:5432/noriva" });
const q = (text, values) => db.query(text, values).then((r) => r.rows);
const slug = `e2e-back-${randomUUID().slice(0, 8)}`;
const title = `뒤로시험${slug.slice(-8)}`;

async function setup() {
  const [s] = await q(
    `insert into series (slug, title, title_en, genre, status, brief, logline, root_note, cover_url, auto_approve, logline_en, root_note_en, schedule_days, paid, free_episodes, wait_free, is_dummy)
     values ($1, $2, 'Back test', 'fantasy', 'serializing', '{"ageRating":"15"}', '시험', '', '', '{}', '', '', '[]', false, 3, false, false) returning id`,
    [slug, title],
  );
  for (const n of [1, 2, 3]) {
    const [e] = await q(
      `insert into episodes (series_id, number, title, title_en, logline, status, publish_at, price_coins, early_access)
       values ($1, $2, $3, '', '', 'published', now() - interval '1 day', 0, false) returning id`,
      [s.id, n, `${n}화`],
    );
    for (const locale of ["ko", "en"])
      await q(`insert into episode_assets (episode_id, locale, panels) values ($1, $2, $3)`, [e.id, locale, JSON.stringify([{ index: 1, image: `e2e/${slug}/1.png`, gapBefore: "normal", bubbles: [], sfx: null }])]);
  }
  return s.id;
}

async function main() {
  const seriesId = await setup();
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ ...devices["Pixel 7"], locale: "ko-KR" })).newPage();
  const series = `/series/${slug}`;
  const at = (path, what) => page.waitForURL((u) => u.pathname === path, { timeout: 30000 }).then(() => console.log(`  ✓ ${what}`));
  try {
    const list = `/search?q=${encodeURIComponent(title)}`;
    await page.goto(BASE + list);
    await page.locator(`a[href="${series}"]`).first().click();
    await at(series, "검색 → 작품 상세");
    await page.locator(`a[href="${series}/1"]`).first().click();
    await at(`${series}/1`, "상세 → 1화");
    await page.getByRole("link", { name: "뒤로" }).first().click();
    await at(series, "1화 ‹ 뒤로 → 상세");
    await page.goBack();
    await at("/search", "상세에서 뒤로 가면 1화가 아니라 검색으로");

    await page.locator(`a[href="${series}"]`).first().click();
    await page.locator(`a[href="${series}/1"]`).first().click();
    await at(`${series}/1`, "다시 1화");
    await page.locator(`a[href="${series}/2"]`).last().click();
    await at(`${series}/2`, "다음 화 → 2화");
    await page.locator(`a[href="${series}/3"]`).last().click();
    await at(`${series}/3`, "다음 화 → 3화");
    await page.getByRole("link", { name: "목록" }).first().click();
    await at(series, "3화 목록 → 상세");
    await page.getByRole("button", { name: "뒤로" }).click();
    await at("/search", "상세 머리막대 ‹ 뒤로 → 검색 (회차들을 다시 거치지 않음)");

    await page.goto(`${BASE}${series}/2`);
    await page.getByRole("link", { name: "뒤로" }).first().click();
    await at(series, "주소로 바로 연 2화 ‹ 뒤로 → 상세");
    await page.goBack();
    await page.waitForTimeout(1000);
    if (new URL(page.url()).pathname === `${series}/2`) throw new Error("실패: 상세에서 뒤로 가니 2화로 다시 들어감");
    console.log("  ✓ 상세에서 뒤로 가도 2화로 다시 들어가지 않음");
    console.log("뒤로 가기 시험 통과");
  } finally {
    await browser.close();
    await q(`delete from series where id = $1`, [seriesId]).catch(() => {});
    await db.end();
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
