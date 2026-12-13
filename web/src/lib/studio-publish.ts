import "server-only";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { isApproved, type Stage } from "./pipeline";
import { LOCALES, panelLines, PublishError, publishTime, toPublishedPanels, type PublicSnapshot } from "./publish";
import { latestArtifacts, StudioError } from "./studio";
import { protectSeriesPanels } from "./panel-media";
import { creditBlockers } from "./credits";
import { seriesCreditsOf } from "./credits-store";
import { englishReadMinutes, englishWords, novelChars, readMinutes, toNovelParagraphs } from "./novel-text";

/** 독자 화면 lib/reader.ts의 EASY_LOCALE과 같은 값 (reader.ts는 독자 전용이라 여기서 따로 적어요) */
const EASY_LOCALE = "ko-easy";

const { episodes, episodeAssets, episodeTexts, series, decisionLedger, artifacts } = schema;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * 회차를 공개해요.
 * - 웹툰: 검수 합격(승인)한 회차의 말풍선 결과를 한국어·영어 공개본(컷 목록)으로 굳혀요.
 * - 웹소설: 승인된 ⑦ 퇴고본을 한국어 공개본(문단 목록)으로 굳혀요 (07번 2단계).
 */
export async function publishEpisode(episodeId: string, actor: string, publishAt?: Date) {
  const [ep] = await db.select().from(episodes).where(eq(episodes.id, episodeId));
  if (!ep) throw new StudioError("회차를 찾을 수 없어요");
  const [sr0] = await db.select({ format: series.format }).from(series).where(eq(series.id, ep.seriesId));
  const format = sr0?.format === "novel" ? "novel" : "webtoon";
  // 크레딧 관문 (07번 4절): 필수 항목이 비었거나 원작의 이용 근거가 없으면 공개하지 않아요
  const blockers = creditBlockers(await seriesCreditsOf(ep.seriesId, actor), format);
  if (blockers.length) throw new StudioError(`${blockers.join(". ")}. 작품 화면의 '크레딧'에서 고쳐 주세요`);
  const latest = await latestArtifacts(ep.seriesId, ep.id);
  const as = (st: Stage) => (latest[st] ? { id: latest[st]!.id, stage: st, status: latest[st]!.status } : undefined);

  let source: string;
  let write: (tx: Tx) => Promise<void>;
  let afterLines: PublicSnapshot;
  if (format === "novel") {
    const copyedit = latest.copyedit;
    if (!copyedit || !isApproved(as("copyedit"))) throw new StudioError("⑦ 퇴고·교정을 승인해야 공개할 수 있어요");
    const md = (copyedit.body as { markdown?: unknown }).markdown;
    const paragraphs = typeof md === "string" ? toNovelParagraphs(md) : [];
    if (paragraphs.length < 3) throw new StudioError("퇴고본에 본문이 없어요. ⑦ 퇴고·교정 결과를 확인해 주세요");
    const chars = novelChars(paragraphs);
    source = copyedit.id;
    // ⑧ 영어판이 승인돼 있으면 함께 붙여요. 없으면 한국어만 공개하고, 나중에 영어판을 승인하는 순간 붙어요.
    const en = isApproved(as("translate")) ? await englishRow(latest.translate!.id, latest.translate!.body) : null;
    afterLines = { ko: paragraphs, ...(en ? { en: en.paragraphs } : {}) };
    write = async (tx) => {
      const v = { paragraphs, chars, readMinutes: readMinutes(chars), sourceArtifactId: copyedit.id };
      await tx
        .insert(episodeTexts)
        .values({ episodeId, locale: "ko", ...v })
        .onConflictDoUpdate({ target: [episodeTexts.episodeId, episodeTexts.locale], set: { ...v, updatedAt: new Date() } });
      if (en) await upsertText(tx, episodeId, "en", en);
    };
  } else {
    if (!isApproved(as("review"))) throw new StudioError("검수 단계를 승인해야 공개할 수 있어요");
    const lettering = latest.lettering;
    if (!lettering || !isApproved(as("lettering"))) throw new StudioError("승인된 말풍선 결과가 없어요");
    let rows: { locale: (typeof LOCALES)[number]; panels: ReturnType<typeof toPublishedPanels> }[];
    try {
      rows = LOCALES.map((locale) => ({ locale, panels: toPublishedPanels(lettering.body, locale) }));
    } catch (e) {
      if (e instanceof PublishError) throw new StudioError(e.message);
      throw e;
    }
    source = lettering.id;
    afterLines = { ko: panelLines(rows.find((r) => r.locale === "ko")!.panels), en: panelLines(rows.find((r) => r.locale === "en")!.panels) };
    write = async (tx) => {
      for (const r of rows) {
        await tx
          .insert(episodeAssets)
          .values({ episodeId, locale: r.locale, panels: r.panels, sourceArtifactId: lettering.id })
          .onConflictDoUpdate({
            target: [episodeAssets.episodeId, episodeAssets.locale],
            set: { panels: r.panels, sourceArtifactId: lettering.id, updatedAt: new Date() },
          });
      }
    };
  }

  // 이미 공개한 회차를 다시 만들 때는 원래 공개 시각을 그대로 둬요 (날짜·최근 업데이트 순서가 바뀌지 않게)
  const { when, republish } = publishTime(ep, publishAt, new Date());
  const scheduled = when.getTime() > Date.now() + 60_000;
  // 공개본 수정 이력: 지금 독자가 보는 글과 새 공개본을 원장에 같이 남겨요 (스튜디오 회차 화면에서 바뀐 곳을 보여줘요)
  const beforeLines = await publicSnapshot(episodeId, format);
  if (!afterLines.en && beforeLines?.en) afterLines = { ...afterLines, en: beforeLines.en };
  await db.transaction(async (tx) => {
    await write(tx);
    await tx
      .update(episodes)
      .set({ status: scheduled ? "scheduled" : "published", publishAt: when, updatedAt: new Date() })
      .where(eq(episodes.id, episodeId));
    await tx
      .update(series)
      .set({ status: "serializing", updatedAt: new Date() })
      .where(and(eq(series.id, ep.seriesId), inArray(series.status, ["planning", "production"])));
    // 관심 작품에 담은 독자에게 새 회차 알림 (예약 공개면 공개 시각부터 보여요). 같은 회차 알림은 한 번만.
    const [sr] = await tx.select({ slug: series.slug, title: series.title }).from(series).where(eq(series.id, ep.seriesId));
    if (sr) {
      const href = `/series/${sr.slug}/${ep.number}`;
      await tx.execute(sql`
        insert into notifications (reader_id, kind, title, body, href, created_at)
        select b.reader_id, 'new_episode', ${`${sr.title} ${ep.number}화가 올라왔어요`}, ${ep.title ?? ""}, ${href}, ${when}
        from bookmarks b
        where b.series_id = ${ep.seriesId}
          and coalesce((select np.new_episode from notification_prefs np where np.reader_id = b.reader_id), true)
          and not exists (select 1 from notifications n where n.reader_id = b.reader_id and n.href = ${href})`);
    }
    await tx.insert(decisionLedger).values({
      artifactId: source,
      seriesId: ep.seriesId,
      actor,
      action: "publish",
      ...(beforeLines ? { before: beforeLines, after: afterLines } : { after: afterLines }),
      note: republish ? `${ep.number}화 공개본 다시 만들기 (공개 시각 그대로)` : `${ep.number}화 ${scheduled ? `예약 공개 ${when.toISOString()}` : "공개"}`,
    });
  });
  // 유료 웹툰이면 공개본 그림을 비공개 저장소로 옮겨요 (독자에게는 서명 주소로만 보여줘요)
  const [s] = await db.select({ paid: series.paid }).from(series).where(eq(series.id, ep.seriesId));
  if (s?.paid && format === "webtoon") await protectSeriesPanels(ep.seriesId);
}

/**
 * 웹소설 쉬운 버전 공개 (독자 '쉬운 글로 보기' 토글). 본 공개본은 그대로 두고 한국어 쉬운 버전만 따로 굳혀요.
 * ⑥ 집필의 '난이도 맞춰 다시 쓰기' 결과 중 작품 난이도보다 쉬운 원고만 쓸 수 있고, 금지 표현이 있으면 공개하지 않아요.
 */
export async function publishEasyText(episodeId: string, artifactId: string, actor: string, reviewed: boolean) {
  if (!reviewed) throw new StudioError("쉬운 버전은 퇴고를 거치지 않아요. 직접 읽어 봤다고 표시해 주세요");
  const [ep] = await db.select().from(episodes).where(eq(episodes.id, episodeId));
  if (!ep) throw new StudioError("회차를 찾을 수 없어요");
  if (ep.status !== "published" && ep.status !== "scheduled") throw new StudioError("본 회차를 먼저 공개해야 쉬운 버전을 붙일 수 있어요");
  const [a] = await db.select().from(artifacts).where(and(eq(artifacts.id, artifactId), eq(artifacts.episodeId, episodeId), eq(artifacts.stage, "manuscript")));
  const body = a?.body as { markdown?: unknown; rewrite?: { level?: number } } | undefined;
  if (!a || typeof body?.markdown !== "string" || typeof body.rewrite?.level !== "number") throw new StudioError("난이도 맞춰 다시 쓴 원고가 아니에요");
  const [sr] = await db.select({ brief: series.brief }).from(series).where(eq(series.id, ep.seriesId));
  const target = sr?.brief.voice?.level ?? 3;
  if (body.rewrite.level >= target) throw new StudioError(`작품 난이도(${target}단계)보다 쉬운 원고만 쉬운 버전으로 공개할 수 있어요`);
  const paragraphs = toNovelParagraphs(body.markdown);
  if (paragraphs.length < 3) throw new StudioError("다시 쓴 원고에 본문이 없어요");
  const banned = await db.select({ term: schema.bannedTerms.term }).from(schema.bannedTerms).where(and(eq(schema.bannedTerms.active, true), eq(schema.bannedTerms.kind, "dialogue_ko")));
  const hit = banned.find((b) => body.markdown!.toString().includes(b.term));
  if (hit) throw new StudioError(`금지 표현 '${hit.term}'이 있어요. 고친 뒤 공개해 주세요`);
  const chars = novelChars(paragraphs);
  const v = { paragraphs, chars, readMinutes: readMinutes(chars), sourceArtifactId: a.id };
  await db.transaction(async (tx) => {
    await tx
      .insert(episodeTexts)
      .values({ episodeId, locale: EASY_LOCALE, ...v })
      .onConflictDoUpdate({ target: [episodeTexts.episodeId, episodeTexts.locale], set: { ...v, updatedAt: new Date() } });
    await tx.insert(decisionLedger).values({ artifactId: a.id, seriesId: ep.seriesId, actor, action: "publish", note: `${ep.number}화 쉬운 버전(${body.rewrite!.level}단계) 공개` });
  });
}

type TextRow = { paragraphs: string[]; chars: number; readMinutes: number; sourceArtifactId: string };

async function upsertText(tx: Tx, episodeId: string, locale: string, v: TextRow) {
  await tx
    .insert(episodeTexts)
    .values({ episodeId, locale, ...v })
    .onConflictDoUpdate({ target: [episodeTexts.episodeId, episodeTexts.locale], set: { ...v, updatedAt: new Date() } });
}

/** ⑧ 영어판 결과를 영어 공개본 한 줄로. 본문이 없거나 영어 금지 표현이 있으면 공개하지 않아요. */
async function englishRow(artifactId: string, body: unknown): Promise<TextRow> {
  const md = (body as { markdown?: unknown } | null)?.markdown;
  const paragraphs = typeof md === "string" ? toNovelParagraphs(md) : [];
  if (paragraphs.length < 3) throw new StudioError("⑧ 영어판에 본문이 없어요. 다시 생성해 주세요");
  const banned = await db.select({ term: schema.bannedTerms.term }).from(schema.bannedTerms).where(and(eq(schema.bannedTerms.active, true), eq(schema.bannedTerms.kind, "dialogue_en")));
  const text = paragraphs.join("\n").toLowerCase();
  const hit = banned.find((b) => b.term && text.includes(b.term.toLowerCase()));
  if (hit) throw new StudioError(`영어판에 금지 표현 '${hit.term}'이 있어요. 직접 고치거나 다시 생성해 주세요`);
  const words = englishWords(paragraphs);
  return { paragraphs, chars: novelChars(paragraphs), readMinutes: englishReadMinutes(words), sourceArtifactId: artifactId };
}

/**
 * ⑧ 영어판을 승인했을 때: 이미 공개(또는 예약)한 회차면 영어 공개본을 바로 붙여요.
 * 아직 공개 전이면 아무것도 하지 않아요 (공개할 때 함께 붙어요).
 */
export async function publishEnglishText(episodeId: string, actor: string) {
  const [ep] = await db.select().from(episodes).where(eq(episodes.id, episodeId));
  if (!ep || (ep.status !== "published" && ep.status !== "scheduled")) return false;
  const latest = await latestArtifacts(ep.seriesId, ep.id);
  const t = latest.translate;
  if (!t || !isApproved({ id: t.id, stage: "translate", status: t.status })) return false;
  const row = await englishRow(t.id, t.body);
  const before = await publicSnapshot(episodeId, "novel");
  await db.transaction(async (tx) => {
    await upsertText(tx, episodeId, "en", row);
    await tx.insert(decisionLedger).values({
      artifactId: t.id,
      seriesId: ep.seriesId,
      actor,
      action: "publish",
      ...(before ? { before, after: { ...before, en: row.paragraphs } } : {}),
      note: `${ep.number}화 영어판 공개`,
    });
  });
  return true;
}

export async function unpublishEpisode(episodeId: string, actor: string) {
  const [ep] = await db.select().from(episodes).where(eq(episodes.id, episodeId));
  if (!ep) throw new StudioError("회차를 찾을 수 없어요");
  await db.update(episodes).set({ status: "approved", updatedAt: new Date() }).where(eq(episodes.id, episodeId));
  await db.insert(decisionLedger).values({ seriesId: ep.seriesId, actor, action: "unpublish", note: `${ep.number}화 비공개` });
}

/** 표지로 고를 수 있는 그림: 이 작품의 작화 결과에 있는 컷 그림과 인물 시트 */
export async function coverCandidates(seriesId: string): Promise<string[]> {
  const rows = await db
    .select({ body: artifacts.body })
    .from(artifacts)
    .where(and(eq(artifacts.seriesId, seriesId), eq(artifacts.stage, "art"), inArray(artifacts.status, ["approved", "edited", "pending_review"])))
    .orderBy(desc(artifacts.createdAt))
    .limit(5);
  const keys = new Set<string>();
  // 지금 표지(올린 표지 포함)는 늘 맨 앞에 둬요
  const [cur] = await db.select({ cover: series.coverUrl }).from(series).where(eq(series.id, seriesId));
  if (cur?.cover) keys.add(cur.cover);
  for (const { body } of rows) {
    const b = body as { panels?: { image?: string }[]; characters?: { sheet?: string }[] };
    for (const p of b.panels ?? []) if (p.image) keys.add(p.image);
    for (const c of b.characters ?? []) if (c.sheet) keys.add(c.sheet);
  }
  return [...keys].slice(0, 24);
}

/** 지금 독자가 보는 공개본(한국어·영어)을 줄 목록으로. 아직 공개본이 없으면 null */
async function publicSnapshot(episodeId: string, format: "novel" | "webtoon"): Promise<PublicSnapshot | null> {
  const out: Partial<PublicSnapshot> = {};
  if (format === "novel") {
    const rows = await db
      .select({ locale: episodeTexts.locale, paragraphs: episodeTexts.paragraphs })
      .from(episodeTexts)
      .where(and(eq(episodeTexts.episodeId, episodeId), inArray(episodeTexts.locale, ["ko", "en"])));
    for (const r of rows) out[r.locale as "ko" | "en"] = r.paragraphs;
  } else {
    const rows = await db
      .select({ locale: episodeAssets.locale, panels: episodeAssets.panels })
      .from(episodeAssets)
      .where(and(eq(episodeAssets.episodeId, episodeId), inArray(episodeAssets.locale, ["ko", "en"])));
    for (const r of rows) out[r.locale as "ko" | "en"] = panelLines(r.panels);
  }
  return out.ko ? (out as PublicSnapshot) : null;
}
