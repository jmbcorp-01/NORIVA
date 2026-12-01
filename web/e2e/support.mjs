/**
 * 공지사항·신고 시험: 스튜디오에서 공지를 올리면 독자 화면에 보이고(예약 공지는 안 보임),
 * 로그인하지 않은 독자가 신고하면 스튜디오에서 보고 처리할 수 있어요.
 *   웹: admin-members.mjs와 같은 설정.  시험: DATABASE_URL=... node e2e/support.mjs
 */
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
const tag = randomUUID().slice(0, 6);

async function main() {
  const browser = await browser0();
  const studio = await browser.newPage({ locale: "ko-KR" });
  const guest = await browser.newPage({ locale: "ko-KR" });
  try {
    await studio.goto(`${BASE}/studio/login`);
    await studio.getByLabel(/이메일/).fill("owner@e2e.test");
    await studio.getByLabel(/비밀번호/).fill("e2e-owner-password");
    await Promise.all([studio.waitForURL(`${BASE}/studio`), studio.getByRole("button", { name: "들어가기" }).click()]);

    await studio.goto(`${BASE}/studio/notices`);
    const form = studio.locator("main form").first();
    await form.getByLabel("제목").fill(`점검 안내 ${tag}`);
    await form.getByLabel("내용").fill("12월 3일 새벽 2시부터 30분 동안 점검해요.");
    await form.getByLabel("종류").selectOption("maintenance");
    await Promise.all([studio.waitForURL(/saved=1/), form.getByRole("button", { name: "올리기" }).click()]);
    // 예약 공지 (내일)
    await studio.goto(`${BASE}/studio/notices`);
    const f2 = studio.locator("main form").first();
    await f2.getByLabel("제목").fill(`예약 공지 ${tag}`);
    const tomorrow = new Date(Date.now() + 2 * 24 * 3600 * 1000).toISOString().slice(0, 16);
    await f2.locator("input[name=publishAt]").fill(tomorrow);
    await Promise.all([studio.waitForURL(/saved=1/), f2.getByRole("button", { name: "올리기" }).click()]);

    await guest.goto(`${BASE}/notices`);
    check(await visible(guest.getByText(`점검 안내 ${tag}`)), "독자 공지사항에 보임");
    check((await guest.getByText(`예약 공지 ${tag}`).count()) === 0, "공개 시각 전 공지는 안 보임");
    await guest.getByText(`점검 안내 ${tag}`).click();
    check(await visible(guest.getByText("30분 동안 점검")), "공지 본문");

    await guest.goto(`${BASE}/report?kind=episode_error&target=/series/x/3`);
    await guest.getByLabel("내용", { exact: true }).fill(`3화 12컷 그림이 안 나와요 ${tag}`);
    await Promise.all([guest.waitForURL(/done=1/), guest.getByRole("button", { name: "신고 보내기" }).click()]);
    check(await visible(guest.getByText("신고를 받았어요")), "로그인 없이 신고");
    const [r] = await q(`select kind, target, status from reports where body like $1`, [`%${tag}`]);
    check(r?.kind === "episode_error" && r.target === "/series/x/3" && r.status === "open", "신고 종류와 위치가 저장됨");

    await studio.goto(`${BASE}/studio/reports`);
    const card = studio.locator("section", { hasText: tag });
    await card.locator("input[name=note]").fill("다시 올림");
    await Promise.all([studio.waitForURL(/saved=1/), card.getByRole("button", { name: "처리 완료" }).click()]);
    const [r2] = await q(`select status, note from reports where body like $1`, [`%${tag}`]);
    check(r2.status === "done" && r2.note === "다시 올림", "스튜디오에서 처리 완료");
  } finally {
    await browser.close();
    await q(`delete from notices where title like $1`, [`%${tag}`]);
    await db.end();
  }
}
const browser0 = () => chromium.launch();

main().then(
  () => console.log("공지·신고 시험 통과"),
  (e) => {
    console.error(e.message);
    process.exit(1);
  },
);
