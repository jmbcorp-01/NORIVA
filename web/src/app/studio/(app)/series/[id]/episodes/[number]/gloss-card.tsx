import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { Badge, Button, Card, Input } from "@/components/ui";
import { editGloss } from "@/app/studio/actions";
import { glossRows } from "@/lib/gloss";
import { toNovelParagraphs } from "@/lib/novel-text";
import { analysisVocab, voiceOf } from "@/lib/voice";

/**
 * 단어 풀이: 이 회차에서 독자가 눌러 볼 수 있는 말과 뜻. 틀린 풀이를 고치거나 지우고, 빠진 말을 더해요.
 * 공개한 회차는 공개본 글, 아직이면 지금 퇴고본·집필 원고에서 찾아요.
 */
export async function GlossCard({
  series: s,
  episodeId,
  novel,
  draft,
  back,
  open,
}: {
  series: typeof schema.series.$inferSelect;
  episodeId: string;
  novel: boolean;
  draft: unknown;
  back: string;
  open: boolean;
}) {
  const text = await koreanText(episodeId, novel, draft);
  if (!text) return null;
  const rows = glossRows(text, s.brief, analysisVocab(voiceOf(s.brief)));
  const hidden = s.brief.glossHidden ?? [];
  const ids = (
    <>
      <input type="hidden" name="seriesId" value={s.id} />
      <input type="hidden" name="back" value={back} />
    </>
  );
  return (
    <Card id="gloss" className="mb-6 px-4 py-3.5">
      <details open={open}>
        <summary className="cursor-pointer text-[13.5px] font-medium">
          단어 풀이 {rows.length}개 <span className="font-normal text-ink-faint">· 독자가 누르면 뜨는 뜻을 고치거나 지워요</span>
        </summary>
        <p className="mt-2 text-[12px] text-ink-faint">
          저장하면 이 작품의 모든 회차에 바로 반영돼요. &lsquo;공개본 다시 만들기&rsquo;를 누르지 않아도 돼요. 비용은 들지 않아요.
        </p>
        <form action={editGloss} className="mt-3 flex flex-wrap items-center gap-2 rounded-[6px] bg-paper-sunk p-3">
          {ids}
          <input type="hidden" name="op" value="save" />
          <Input name="term" required minLength={2} maxLength={30} placeholder="단어 (예: 쎄빠지게)" aria-label="새 단어" className="w-full sm:w-[180px]" />
          <Input name="meaning" required maxLength={160} placeholder="뜻 (예: 몹시 힘들게, 죽을힘을 다해)" aria-label="새 단어의 뜻" className="min-w-[200px] flex-1" />
          <Button type="submit" variant="primary">
            추가
          </Button>
        </form>
        <ul className="mt-3 divide-y divide-line">
          {rows.map((g) => (
            <li key={g.term} className="py-3">
              <p className="flex flex-wrap items-center gap-2 text-[13px]">
                <b>{g.term}</b>
                <Badge tone={g.source === "series" ? "indigo" : "neutral"}>{g.source === "series" ? "작품 풀이" : "기본 사전"}</Badge>
                <span className="text-[12px] text-ink-faint">…{g.around}…</span>
              </p>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <form action={editGloss} className="flex min-w-[240px] flex-1 items-center gap-2">
                  {ids}
                  <input type="hidden" name="op" value="save" />
                  <input type="hidden" name="term" value={g.term} />
                  <Input name="meaning" required maxLength={160} defaultValue={g.meaning} key={g.meaning} aria-label={`${g.term}의 뜻`} className="min-w-0 flex-1" />
                  <Button type="submit" aria-label={`${g.term} 뜻 저장`}>
                    저장
                  </Button>
                </form>
                <form action={editGloss}>
                  {ids}
                  <input type="hidden" name="op" value="hide" />
                  <input type="hidden" name="term" value={g.term} />
                  <Button type="submit" variant="danger" aria-label={`${g.term} 풀이 지우기`}>
                    지우기
                  </Button>
                </form>
              </div>
            </li>
          ))}
        </ul>
        {hidden.length ? (
          <div className="mt-3 border-t border-line pt-3">
            <p className="text-[12px] text-ink-soft">이 작품에서 지운 풀이 (누르면 되돌려요)</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {hidden.map((h) => (
                <form key={h.term} action={editGloss}>
                  {ids}
                  <input type="hidden" name="op" value="restore" />
                  <input type="hidden" name="term" value={h.term} />
                  <Button type="submit" aria-label={`${h.term} 풀이 되돌리기`}>
                    {h.term} ↺
                  </Button>
                </form>
              ))}
            </div>
          </div>
        ) : null}
      </details>
    </Card>
  );
}

async function koreanText(episodeId: string, novel: boolean, draft: unknown): Promise<string> {
  if (novel) {
    const [row] = await db
      .select({ paragraphs: schema.episodeTexts.paragraphs })
      .from(schema.episodeTexts)
      .where(and(eq(schema.episodeTexts.episodeId, episodeId), eq(schema.episodeTexts.locale, "ko")));
    if (row) return row.paragraphs.join("\n");
    const md = (draft as { markdown?: unknown } | null | undefined)?.markdown;
    return typeof md === "string" ? toNovelParagraphs(md).join("\n") : "";
  }
  const [row] = await db
    .select({ panels: schema.episodeAssets.panels })
    .from(schema.episodeAssets)
    .where(and(eq(schema.episodeAssets.episodeId, episodeId), eq(schema.episodeAssets.locale, "ko")));
  return row ? row.panels.flatMap((p) => p.bubbles.map((b) => b.text)).join("\n") : "";
}
