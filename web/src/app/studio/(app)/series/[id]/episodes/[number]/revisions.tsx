import { Card } from "@/components/ui";
import type { EpisodeRevision } from "@/lib/history";
import type { ParaDiff } from "@/lib/text-diff";

const LOCALE_LABEL = { ko: "한국어", en: "영어" } as const;
const fmt = (d: Date) => d.toLocaleString("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" });

/** ⑩ 연재 아래: 공개한 뒤 무엇을 고쳐 다시 올렸는지 (독자 화면 기준으로 바뀐 곳) */
export function RevisionHistory({ rows }: { rows: EpisodeRevision[] }) {
  if (!rows.length) return null;
  const updates = rows.filter((r) => r.kind === "publish" && !r.first).length;
  return (
    <Card className="mb-6 px-4 py-3.5">
      <details open={updates > 0 && updates <= 3}>
        <summary className="cursor-pointer text-[14px] font-semibold">
          공개 후 수정 이력 <span className="font-normal text-ink-soft">· 공개본 업데이트 {updates}번</span>
        </summary>
        <ol className="mt-3 space-y-3">
          {rows.map((r, i) => (
            <li key={i} className="border-l-2 border-line pl-3 text-[13px]">
              <p>
                <span className="text-ink-soft">{fmt(r.at)}</span>{" "}
                <span className="font-medium">
                  {r.kind === "edit" ? `${r.stage} 직접 고침` : r.first ? "처음 공개" : r.note.includes("영어판") ? "영어판 올림" : "공개본 업데이트"}
                </span>{" "}
                <span className="text-[12px] text-ink-faint">{r.actor}</span>
              </p>
              {r.kind === "edit" ? (
                <p className="text-[12px] text-ink-soft">{r.note ? `고친 이유: ${r.note}` : "고친 이유를 적지 않았어요"} · 독자 화면에는 &lsquo;공개본 다시 만들기&rsquo;를 눌러야 반영돼요</p>
              ) : !r.first ? (
                r.changes.length ? (
                  r.changes.map((c) => (
                    <div key={c.locale} className="mt-1.5">
                      <p className="text-[12px] text-ink-soft">
                        {LOCALE_LABEL[c.locale]} {c.changed}곳 바뀜
                      </p>
                      <DiffLines diff={c.diff} />
                    </div>
                  ))
                ) : (
                  <p className="text-[12px] text-ink-soft">{r.compared ? "독자 화면의 글은 바뀐 곳이 없어요" : "이 기록은 바뀐 곳 비교가 남아 있지 않아요 (수정 이력 기능 전에 올린 것)"}</p>
                )
              ) : null}
            </li>
          ))}
        </ol>
        <p className="mt-3 text-[11px] text-ink-faint">파란 바탕은 더한 글, 빨간 줄은 뺀 글이에요. 작품 전체 기록은 &lsquo;제작 이력&rsquo;에서 볼 수 있어요.</p>
      </details>
    </Card>
  );
}

function DiffLines({ diff }: { diff: ParaDiff[] }) {
  return (
    <div className="mt-1 max-h-[320px] space-y-1.5 overflow-y-auto rounded-[5px] bg-paper px-3 py-2 text-[13px] leading-[1.7]">
      {diff.map((d, i) =>
        d.kind === "added" ? (
          <p key={i} className={d.text ? "bg-indigo-soft" : "bg-indigo-soft text-[11px] text-indigo"}>
            {d.text || "↵ 빈 줄 더함"}
          </p>
        ) : d.kind === "removed" ? (
          <p key={i} className={d.text ? "text-plum line-through" : "text-[11px] text-plum"}>
            {d.text || "↵ 빈 줄 뺌"}
          </p>
        ) : d.kind === "changed" ? (
          <p key={i}>
            {d.pieces.map((p, j) =>
              p.t === "same" ? (
                <span key={j}>{p.s}</span>
              ) : p.t === "ins" ? (
                <ins key={j} className="bg-indigo-soft no-underline">
                  {p.s}
                </ins>
              ) : (
                <del key={j} className="text-plum">
                  {p.s}
                </del>
              ),
            )}
          </p>
        ) : null,
      )}
    </div>
  );
}
