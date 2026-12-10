/**
 * 웹소설 듣기 시험: 듣기 → 지금 문단 표시 → 멈춤·이어 듣기·속도 → 무료 회차는 다음 화로 이어 듣기(화면도 따라감)
 * → 등불이 필요한 회차 앞에서 소리로 안내하고 멈춤. 잠긴 회차는 듣기 글을 주지 않음.
 *
 * 로컬에서 돌려요. 돈이 드는 호출은 없어요 (기기 목소리 대신 시험용 가짜 목소리를 넣어요).
 *   1) 시험 DB로 웹을 띄워요:  DATABASE_URL=postgres://... READER_DEV_LOGIN=1 SESSION_SECRET=... npx next dev -p 3100
 *   2) 다른 창에서:            DATABASE_URL=postgres://... node e2e/listen-flow.mjs
 * 시험용 작품을 새로 만들고 끝나면 지워요.
 */
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import pg from "pg";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const SHOTS = process.env.SHOTS_DIR;
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL ?? "postgres://postgres@localhost:5432/noriva" });
const q = (text, values) => db.query(text, values).then((r) => r.rows);

function check(ok, what) {
  if (!ok) throw new Error(`실패: ${what}`);
  console.log(`  ✓ ${what}`);
}

const slug = `e2e-listen-${randomUUID().slice(0, 8)}`;
const TEXTS = {
  1: ["상여가 마을 어귀를 돌 때마다 요령 소리가 한 박자씩 늦게 따라왔다. 도윤은 그 늦은 소리를 세었다.", "* * *", "\"일곱이네.\" 옆에서 상두꾼 노인이 중얼거렸다.", "도윤은 대답 대신 소매를 내렸다."],
  2: ["이튿날 아침, 마을에는 안개가 내려앉았다.", "도윤은 빈 관을 보았다."],
  3: ["셋째 날 밤이었다."],
};

async function setup() {
  const [s] = await q(
    `insert into series (slug, title, title_en, genre, status, brief, logline, root_note, cover_url, auto_approve, logline_en, root_note_en, schedule_days, paid, free_episodes, wait_free, is_dummy, format)
     values ($1, '듣기 시험 작품', 'Listen Test', 'fantasy', 'serializing', '{"ageRating":"15"}', '시험', '', '', '{}', '', '', '[]', true, 2, false, false, 'novel') returning id`,
    [slug],
  );
  for (const n of [1, 2, 3]) {
    const [e] = await q(
      `insert into episodes (series_id, number, title, title_en, logline, status, publish_at, price_coins, early_access)
       values ($1, $2, $3, '', '', 'published', now() - interval '1 day', $4, false) returning id`,
      [s.id, n, `${n}화 제목`, n <= 2 ? 0 : 1],
    );
    await q(`insert into episode_texts (episode_id, locale, paragraphs, chars, read_minutes) values ($1, 'ko', $2, 100, 1)`, [e.id, JSON.stringify(TEXTS[n])]);
  }
  return s.id;
}

/** 기기 목소리 대신: 한 덩어리를 250ms 동안 '읽고' 끝났다고 알려요. 읽은 글은 window.__spoken에 쌓여요 */
function fakeVoice() {
  const spoken = [];
  window.__spoken = spoken;
  let cur = null;
  let timer = null;
  window.SpeechSynthesisUtterance = class {
    constructor(text) {
      this.text = text;
    }
  };
  Object.defineProperty(window, "speechSynthesis", {
    configurable: true,
    value: {
      getVoices: () => [{ lang: "ko-KR", localService: true, name: "fake" }],
      speak(u) {
        cur = u;
        spoken.push(u.text);
        timer = setTimeout(() => {
          if (cur !== u) return;
          cur = null;
          u.onend?.({});
        }, 250);
      },
      cancel() {
        if (timer) clearTimeout(timer);
        if (cur) {
          const u = cur;
          cur = null;
          u.onerror?.({ error: "canceled" });
        }
      },
    },
  });
}

async function main() {
  const seriesId = await setup();
  const browser = await chromium.launch();
  const page = await browser.newPage({ locale: "ko-KR", viewport: { width: 390, height: 844 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  await page.addInitScript(fakeVoice);
  await page.context().addCookies([{ name: "lang", value: "ko", url: BASE }]);
  try {
    console.log(`시험 작품 ${slug}`);
    const locked = await fetch(`${BASE}/api/listen?slug=${slug}&ep=3`);
    check(locked.status === 403, "등불이 필요한 회차는 듣기 글을 주지 않음 (403)");
    const ok = await (await fetch(`${BASE}/api/listen?slug=${slug}&ep=1`)).json();
    check(ok.items[0].text === "1화. 1화 제목." && ok.items.every((it) => it.text !== "* * *"), "회차 안내부터 읽고 장면 바꿈은 읽지 않음");
    check(ok.next.kind === "continue" && ok.next.ep === 2, "다음 화가 무료면 이어 듣기");

    await page.goto(`${BASE}/series/${slug}/1`);
    await page.getByRole("button", { name: "듣기" }).click();
    const bar = page.getByRole("region", { name: "듣는 중" });
    await bar.waitFor();
    check(true, "듣기를 누르면 듣는 중 막대가 나옴");
    await page.waitForSelector("[data-listen-now]");
    check(true, "지금 읽는 문단에 표시가 붙음");
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/listen-phone.png` });

    await bar.getByRole("button", { name: "멈추기" }).click();
    const n = await page.evaluate(() => window.__spoken.length);
    await page.waitForTimeout(700);
    check((await page.evaluate(() => window.__spoken.length)) === n, "멈추면 더 읽지 않음");
    await bar.getByRole("button", { name: "읽는 속도" }).click();
    check((await bar.getByRole("button", { name: "읽는 속도" }).textContent()).includes("1.2×"), "속도 1× → 1.2×");
    check((await page.evaluate(() => localStorage.getItem("noriva_listen"))).includes("1.2"), "속도를 이 기기에 저장");
    await bar.getByRole("button", { name: "이어 듣기" }).click();

    await page.waitForURL(`${BASE}/series/${slug}/2`, { timeout: 15000 });
    check(true, "1화를 다 들으면 2화로 이어 읽고 화면도 2화로");
    await page.waitForFunction(() => window.__spoken.some((t) => t.includes("등불 1개")), null, { timeout: 15000 });
    const spoken = await page.evaluate(() => window.__spoken);
    check(spoken.includes("2화. 2화 제목."), "2화 안내를 읽음");
    check(spoken.at(-1) === "다음 3화는 등불 1개가 있어야 열려요. 휴대폰 화면에서 열어 주세요.", "등불이 필요한 3화 앞에서 소리로 안내");
    await bar.waitFor({ state: "detached", timeout: 5000 });
    check(true, "안내 뒤 듣기를 끝냄");
    check(new URL(page.url()).pathname === `/series/${slug}/2`, "3화로 넘어가지 않음 (결제는 화면에서만)");

    // 이어 듣기 링크(?listen=1)로 들어오면 바로 읽기 시작, 닫으면 막대가 사라짐
    await page.goto(`${BASE}/series/${slug}/1?listen=1&at=3`);
    await bar.waitFor();
    await page.waitForFunction(() => window.__spoken.length > 0);
    check((await page.evaluate(() => window.__spoken[0])).startsWith("\"일곱이네.\""), "?listen=1&at=3 이면 3번 문단부터 읽음");
    if (SHOTS) {
      // 헤드셋(Vision Pro·갤럭시 XR)의 큰 창 크기
      await page.setViewportSize({ width: 1194, height: 834 });
      await page.waitForTimeout(400);
      await bar.getByRole("button", { name: "멈추기" }).click();
      await page.screenshot({ path: `${SHOTS}/listen-headset.png` });
    }
    await bar.getByRole("button", { name: "듣기 끄기" }).click();
    await bar.waitFor({ state: "detached" });
    check(true, "듣기 끄기");
    console.log("모두 통과");
  } finally {
    await browser.close();
    await q(`delete from series where id = $1`, [seriesId]);
    await db.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
