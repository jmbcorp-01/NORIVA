import { asc, desc, eq, and } from "drizzle-orm";
import { db, schema } from "@/db";
import Link from "next/link";
import { Button, Card } from "@/components/ui";
import { rebuildLedger } from "../../actions";
import { type LedgerEntry, openThreadsDue } from "@/lib/story-ledger";

async function loadLedger(seriesId: string) {
  const rows = await db
    .select({ number: schema.storyLedger.number, entry: schema.storyLedger.entry })
    .from(schema.storyLedger)
    .where(eq(schema.storyLedger.seriesId, seriesId))
    .orderBy(asc(schema.storyLedger.number));
  const [job] = await db
    .select({ status: schema.jobs.status, error: schema.jobs.error, progress: schema.jobs.progress })
    .from(schema.jobs)
    .where(and(eq(schema.jobs.type, "ledger"), eq(schema.jobs.seriesId, seriesId)))
    .orderBy(desc(schema.jobs.createdAt))
    .limit(1);
  const busy = !!job && (job.status === "queued" || job.status === "running");
  const last = rows.at(-1);
  const e = (last?.entry ?? {}) as LedgerEntry;
  const due = last ? openThreadsDue(e, last.number + 1) : [];
  return { rows, job, busy, last, e, due };
}

/** 회차 탭 옆에 두는 짧은 장부 요약: 몇 화까지 정리됐는지, 곧 회수할 떡밥, 줄거리 앞부분 */
export async function LedgerSummary({ seriesId, href }: { seriesId: string; href: string }) {
  const { busy, last, e, due } = await loadLedger(seriesId);
  return (
    <Card className="px-4 py-3.5 text-[13px]">
      <h3 className="mb-1.5 text-[13.5px] font-semibold">줄거리 장부</h3>
      {last ? (
        <>
          <p className="text-[12.5px] text-ink-soft">
            1~{last.number}화 정리됨 · 열린 떡밥 {(e.open_threads ?? []).length}개
          </p>
          {due.length ? <p className="mt-0.5 text-[12.5px] text-plum">{last.number + 1}화까지 회수할 떡밥 {due.length}개</p> : null}
          {e.story_so_far ? <p className="mt-2 line-clamp-3 leading-relaxed text-ink-soft">{e.story_so_far}</p> : null}
        </>
      ) : (
        <p className="text-[12.5px] text-ink-soft">회차 플롯을 승인하면 자동으로 쌓여요.</p>
      )}
      {busy ? <p className="mt-1.5 text-[12px] text-ink-soft">정리하는 중…</p> : null}
      <Link href={href} className="mt-2 inline-block text-[12.5px] text-indigo underline-offset-4 hover:underline">
        전체 장부 보기 →
      </Link>
    </Card>
  );
}

/** 작품 화면의 줄거리 장부: 회차 플롯을 승인할 때마다 쌓여서, 다음 회차가 1화부터의 흐름을 잊지 않게 해요 */
export async function LedgerPanel({ seriesId, episodeCount }: { seriesId: string; episodeCount: number }) {
  const { rows, job, busy, last, e, due } = await loadLedger(seriesId);

  return (
    <>
      <Card id="ledger" className="px-5 py-4 text-[13.5px]">
        {last ? (
          <>
            <p className="mb-2 text-ink-soft">
              1~{last.number}화 정리됨 · 열린 떡밥 {(e.open_threads ?? []).length}개
              {due.length ? <span className="text-plum"> · {last.number + 1}화까지 회수할 떡밥 {due.length}개</span> : null}
            </p>
            {e.story_so_far ? <p className="mb-2 whitespace-pre-wrap leading-relaxed">{e.story_so_far}</p> : null}
            <details open className="mt-3 border-t border-line pt-3">
              <summary className="cursor-pointer text-[12px] text-indigo">회차별 요약과 떡밥</summary>
              <ul className="mt-2 space-y-1 text-[12px]">
                {rows.map((r) => {
                  const x = r.entry as LedgerEntry;
                  return (
                    <li key={r.number}>
                      <span className="font-medium tabular-nums">{r.number}화</span> {x.summary}
                      <span className="text-ink-faint">
                        {" "}
                        · 절단 {x.cut || "?"} · {x.flow || "보통"}
                        {x.big_event ? " · 큰 사건" : ""}
                      </span>
                    </li>
                  );
                })}
              </ul>
              {(e.open_threads ?? []).length ? (
                <>
                  <p className="mt-3 text-[12px] font-medium">열린 떡밥</p>
                  <ul className="mt-1 space-y-0.5 text-[12px]">
                    {(e.open_threads ?? []).map((t, i) => (
                      <li key={i}>
                        {t.name} <span className="text-ink-faint">({t.planted ? `${t.planted}화에 심음` : "심은 화 미상"}{t.due ? `, ${t.due}화 회수 예정` : ""})</span>
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
            </details>
          </>
        ) : (
          <p className="text-ink-soft">
            {episodeCount ? "아직 정리된 회차가 없어요." : "회차 플롯을 승인하면 자동으로 쌓여요."} 다음 회차를 쓸 때 AI가 이 장부로 1화부터의 줄거리, 열린 떡밥, 호칭·관계, 인물 상태를 확인해요.
          </p>
        )}
        {busy ? <p className="mt-2 text-[12px] text-ink-soft">정리하는 중… {job?.progress?.step ?? ""}</p> : null}
        {job?.status === "failed" ? <p className="mt-2 text-[12px] text-plum">정리 실패: {job.error}</p> : null}
        <form action={rebuildLedger} className="mt-3">
          <input type="hidden" name="seriesId" value={seriesId} />
          <Button type="submit" disabled={busy}>
            {busy ? "정리하는 중… (잠시 뒤 새로고침)" : last ? "승인된 회차로 장부 다시 맞추기" : "승인된 회차로 장부 채우기"}
          </Button>
          <p className="mt-1.5 text-[11px] text-ink-faint">
            이미 정리한 회차는 건너뛰고, 빠지거나 바뀐 회차부터 이어서 정리해요. 회차당 약 $0.1.
          </p>
        </form>
      </Card>
    </>
  );
}
