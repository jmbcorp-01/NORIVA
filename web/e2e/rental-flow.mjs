/**
 * 대여권·단어 풀이·무료 회차 흐름 시험.
 * 독자: 등불로 대여권 사기 → 24시간 열기 → 시간이 지나면 다시 잠김 → 두 번 눌러도 한 번만.
 * 스튜디오: 틀린 풀이 지우기·더하기가 독자 화면에 바로 반영, 무료 회차 줄이기 확인, 대여권 구매 취소.
 *
 * reader-flow.mjs와 같이 로컬 시험 DB에서 돌려요. 돈이 드는 호출은 없어요.
 *   웹: DATABASE_URL=... READER_DEV_LOGIN=1 SESSION_SECRET=... STUDIO_OWNER_EMAIL=... STUDIO_OWNER_PASSWORD_HASH=... npx next dev -p 3100
 *   시험: DATABASE_URL=... STUDIO_EMAIL=... STUDIO_PASSWORD=... [SHOTS=그림 폴더] node e2e/rental-flow.mjs
 */
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import pg from "pg";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => db.query(text, values).then((r) => r.rows);
const check = (ok, what) => {
  if (!ok) throw new Error(`실패: ${what}`);
  console.log(`  ✓ ${what}`);
};
const slug = `rent-${randomUUID().slice(0, 8)}`;
const PARAS = ["김은 이래 쎄빠지게 나는데.", "할매는 지게를 지고 포도청 앞을 지났다.", ...Array.from({ length: 10 }, (_, i) => `골목 끝에서 바람이 불었다. ${i + 1}번째 집에 불이 켜졌다.`)];

async function setup() {
  const brief = { tone: "", ageRating: "15", audience: "", memo: "", voice: { style: "", level: 3, glossary: [{ term: "지게", meaning: "짐을 얹어 등에 지는 도구" }] } };
  const [s] = await q(
    `insert into series (slug, title, title_en, format, genre, status, brief, logline, root_note, cover_url, auto_approve, logline_en, root_note_en, schedule_days, paid, free_episodes, wait_free, is_dummy, rental)
     values ($1, '대여 시험 작품', 'Rental Test', 'novel', 'fantasy', 'serializing', $2, '시험', '', '', '{}', '', '', '[]', true, 2, false, false, true) returning id`,
    [slug, JSON.stringify(brief)],
  );
  const eps = [];
  for (const n of [1, 2, 3, 4]) {
    const [e] = await q(
      `insert into episodes (series_id, number, title, title_en, logline, status, publish_at, price_coins, early_access)
       values ($1, $2, $3, '', '', 'published', now() - interval '1 day', 1, $4) returning id`,
      [s.id, n, `${n}번째 이야기`, n === 4],
    );
    for (const locale of ["ko", "en"]) await q(`insert into episode_texts (episode_id, locale, paragraphs, chars) values ($1, $2, $3, 300)`, [e.id, locale, JSON.stringify(PARAS)]);
    eps.push(e.id);
  }
  return { id: s.id, eps };
}

async function main() {
  const s = await setup();
  const browser = await chromium.launch();
  const reader = await browser.newContext({ locale: "ko-KR", viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const studio = await browser.newContext({ locale: "ko-KR", viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
  const page = await reader.newPage();
  const st = await studio.newPage();
  const shot = async (p, name, opt = {}) => process.env.SHOTS && p.screenshot({ path: `${process.env.SHOTS}/${name}.png`, style: "nextjs-portal { display: none }", ...opt });
  const wallet = async (r) => (await q(`select w.paid + w.free as coins, coalesce(t.tickets, 0) as tickets from coin_wallets w left join rental_wallets t on t.reader_id = w.reader_id where w.reader_id = $1`, [r]))[0];
  try {
    await q(`delete from readers where id in (select reader_id from reader_identities where provider = 'dev' and provider_user_id = 'local-dev')`);
    await page.goto(`${BASE}/auth/dev?next=/library`);
    await page.getByLabel("모두 동의해요 (선택 항목 포함)").check();
    await Promise.all([page.waitForURL(`${BASE}/library`), page.getByRole("button", { name: "동의하고 시작하기" }).click()]);
    const [{ reader_id: r }] = await q(`select reader_id from reader_identities where provider = 'dev' and provider_user_id = 'local-dev'`);
    await q(`insert into coin_wallets (reader_id, paid, free) values ($1, 60, 10) on conflict (reader_id) do update set paid = 60, free = 10`, [r]);

    console.log("독자: 대여권");
    await page.goto(`${BASE}/series/${slug}/3`);
    check(page.url().includes("open=3"), "잠긴 3화는 회차 열기로 감");
    check((await page.getByText("대여권 사기").count()) > 0 && (await page.getByText("평생 소장").count()) === 0, "대여권 묶음이 보이고 소장은 없음");
    await shot(page, "1-buy");
    const buy = page.locator("form").filter({ hasText: "5회 대여권" }).first();
    const request = await buy.locator("input[name=request]").inputValue();
    await Promise.all([page.waitForURL(/rented=5/), buy.locator("button[type=submit]").click()]);
    let w = await wallet(r);
    check(Number(w.coins) === 15 && w.tickets === 5, "5회권: 등불 55개로 대여권 5장 (70 → 15)");
    await shot(page, "2-use");

    // 같은 신청 번호로 또 사도 한 번만
    const [tx] = await q(`select idempotency_key from rental_transactions where reader_id = $1`, [r]);
    check(tx.idempotency_key === `rental:${request}`, "신청 번호가 구매 기록의 열쇠");

    await Promise.all([page.waitForURL(`**/series/${slug}/3`), page.getByRole("button", { name: "1장 쓰고 보기" }).click()]);
    check(await page.getByText(/대여 중 · (24시간 0분|23시간 59분) 남음/).first().isVisible(), "3화가 열리고 남은 시간이 보임");
    await shot(page, "3-viewer");
    await page.goto(`${BASE}/series/${slug}/3`);
    check((await wallet(r)).tickets === 4, "다시 열어도 대여권은 한 장만 씀");
    await page.goto(`${BASE}/library?tab=rented`);
    check(await page.getByText("대여 시험 작품").first().isVisible(), "내 서재 '대여'에 보임");
    await shot(page, "4-library");
    await page.goto(`${BASE}/series/${slug}`);
    await shot(page, "5-series", { fullPage: true });
    await page.goto(`${BASE}/coins`);
    await shot(page, "6-coins", { fullPage: true });

    await q(`update episode_rentals set expires_at = now() - interval '1 second' where reader_id = $1`, [r]);
    await page.goto(`${BASE}/series/${slug}/3`);
    check(page.url().includes("open=3") && (await wallet(r)).tickets === 4, "24시간이 지나면 다시 잠기고, 대여권을 저절로 쓰지 않음");

    await page.goto(`${BASE}/series/${slug}?open=4`);
    await Promise.all([page.waitForURL(`**/series/${slug}/4`), page.getByRole("button", { name: "1장 쓰고 보기" }).click()]);
    check((await wallet(r)).tickets === 3, "선공개 4화도 대여권으로 열림");

    // 두 탭에서 동시에 눌러도 한 장만
    const tabs = await Promise.all([reader.newPage(), reader.newPage()]);
    for (const p of tabs) await p.goto(`${BASE}/series/${slug}?open=3`);
    await Promise.all(tabs.map((p) => Promise.all([p.waitForURL(`**/series/${slug}/3`), p.getByRole("button", { name: "1장 쓰고 보기" }).click()])));
    check((await wallet(r)).tickets === 2, "두 화면에서 동시에 눌러도 한 장만 씀");
    for (const p of tabs) await p.close();

    // 같은 구매 화면 두 개를 거의 동시에 (새로고침·두 번 누르기)
    await q(`update coin_wallets set paid = 40, free = 0 where reader_id = $1`, [r]);
    await page.goto(`${BASE}/coins`);
    const one = page.locator("form").filter({ hasText: /^1회 대여권/ }).first();
    await one.evaluate((f) => { f.requestSubmit(); f.requestSubmit(); });
    await page.waitForURL(/rented=1|coins$/);
    await page.waitForLoadState("networkidle");
    w = await wallet(r);
    check(Number(w.coins) === 25 && w.tickets === 3, "사기를 두 번 눌러도 한 번만 삼 (40 → 25)");
    await page.goto(`${BASE}/coins`);
    await q(`insert into studio_settings (key, value) values ('rental_price_1', '20') on conflict (key) do update set value = '20'`);
    await Promise.all([page.waitForURL(/error=price_changed/), one.locator("button[type=submit]").click()]);
    check(Number((await wallet(r)).coins) === 25, "화면을 본 뒤 가격이 바뀌면 사지 않고 알려줌");
    await q(`delete from studio_settings where key = 'rental_price_1'`);

    console.log("스튜디오: 단어 풀이");
    await st.goto(`${BASE}/studio/login`);
    await st.locator("input[name=email]").fill(process.env.STUDIO_EMAIL);
    await st.locator("input[name=password]").fill(process.env.STUDIO_PASSWORD);
    await Promise.all([st.waitForURL((u) => !u.pathname.endsWith("/login")), st.locator("button[type=submit]").click()]);
    await st.goto(`${BASE}/studio/series/${s.id}/episodes/1`);
    const card = st.locator("#gloss");
    await card.locator("summary").click();
    await card.getByLabel("새 단어", { exact: true }).fill("쎄빠지게");
    await card.getByLabel("새 단어의 뜻").fill("몹시 힘들게, 죽을힘을 다해");
    await card.getByRole("button", { name: "추가" }).click();
    await card.getByText("쎄빠지게", { exact: true }).waitFor();
    await card.scrollIntoViewIfNeeded();
    await shot(card, "7-gloss");
    await page.goto(`${BASE}/series/${slug}/1`);
    const marks = () => page.locator("[data-gloss], .gloss, button.gloss").allTextContents();
    const html = await page.content();
    check(html.includes("몹시 힘들게, 죽을힘을 다해"), "더한 풀이가 독자 화면에 바로 보임");
    console.log("    표시된 말:", (await marks()).join(", "));
    await card.getByRole("button", { name: "지게 풀이 지우기", exact: true }).click();
    await card.getByRole("button", { name: "지게 풀이 되돌리기" }).waitFor();
    await page.goto(`${BASE}/series/${slug}/1`);
    check(!(await page.content()).includes("짐을 얹어 등에 지는 도구"), "지운 풀이가 독자 화면에서 사라짐");
    await card.getByRole("button", { name: "지게 풀이 되돌리기" }).click();
    await card.getByRole("button", { name: "지게 풀이 지우기", exact: true }).waitFor();
    check(true, "지운 풀이를 되돌릴 수 있음");

    console.log("스튜디오: 무료 회차");
    await st.goto(`${BASE}/studio/series/${s.id}?tab=info`);
    await st.locator("#free input[name=freeEpisodes]").fill("1");
    await st.getByRole("button", { name: "무료 회차 저장" }).click();
    await st.getByText(/1개 회차\(2화\)가 잠겨요/).waitFor();
    const free = async () => (await q(`select free_episodes as n from series where id = $1`, [s.id]))[0].n;
    check((await free()) === 2, "줄일 때는 저장 전에 어느 회차가 잠기는지 물음");
    await shot(st, "8-free");
    await st.getByRole("button", { name: "잠그고 1화로 바꾸기" }).click();
    await st.getByText("무료 회차를 1화로 저장했어요.").waitFor();
    check((await free()) === 1, "확인하면 저장됨");
    await st.locator("#free input[name=freeEpisodes]").fill("3");
    await st.getByRole("button", { name: "무료 회차 저장" }).click();
    await st.getByText("무료 회차를 3화로 저장했어요.").waitFor();
    check((await free()) === 3, "늘릴 때는 바로 저장됨");

    console.log("스튜디오: 판매 관리·회원");
    await st.goto(`${BASE}/studio/store`);
    await shot(st, "9-store", { fullPage: true });
    await st.goto(`${BASE}/studio/members/${r}`);
    await shot(st, "10-member", { fullPage: true });
    const cancel = st.getByRole("button", { name: "취소하고 등불 돌려주기" });
    check((await cancel.count()) === 1 && (await st.getByRole("button", { name: "이미 써서 취소 불가" }).count()) === 1, "안 쓴 묶음만 취소할 수 있음");
    await cancel.click();
    await st.getByText("대여권 구매를 취소하고 등불을 돌려줬어요.").waitFor();
    w = await wallet(r);
    check(Number(w.coins) === 40 && w.tickets === 2, "취소하면 대여권을 거두고 등불을 돌려줌 (25 → 40)");
  } catch (e) {
    await shot(page, "fail-reader");
    await shot(st, "fail-studio");
    throw e;
  } finally {
    await browser.close();
    if (!process.env.KEEP) await q(`delete from series where slug = $1`, [slug]);
    await db.end();
  }
}

main().then(
  () => console.log("대여권 흐름 시험 통과"),
  (e) => {
    console.error(e.message);
    process.exit(1);
  },
);
