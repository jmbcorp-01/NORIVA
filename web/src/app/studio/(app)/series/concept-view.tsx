import { Button } from "@/components/ui";
import type { ConceptOptions } from "@/lib/concept-options";
import { pickConcept } from "../../actions";

/** ① 장르·소재: 기획안을 안별 카드로 보여 주고, 하나를 눌러 그 안으로 확정해요 */
export function ConceptPicker({ parsed, artifactId, back }: { parsed: ConceptOptions; artifactId: string; back: string }) {
  return (
    <div className="space-y-4">
      <p className="text-[13px] text-ink-soft">
        마음에 드는 기획안의 <span className="font-medium text-ink">&lsquo;이 안으로 확정&rsquo;</span>을 누르면 그 안만 남겨 승인해요. ② 스토리부터는 고른 안만 읽어요. 섞고 싶으면 아래에 &lsquo;A안 설정에 C안 주인공&rsquo;처럼 적어 다시 생성하세요.
      </p>
      {parsed.intro ? <p className="whitespace-pre-wrap text-[12px] text-ink-faint">{parsed.intro}</p> : null}
      <ol className="grid gap-3 lg:grid-cols-3">
        {parsed.options.map((o) => {
          const rec = parsed.recommended === o.key;
          return (
            <li
              key={o.key}
              className={`flex flex-col rounded-[6px] border bg-paper px-4 py-3.5 ${rec ? "border-seal/60 ring-1 ring-seal/30" : "border-line"}`}
            >
              <div className="flex items-center gap-2">
                <span className="rounded-[4px] bg-ink px-1.5 py-0.5 text-[11px] font-semibold text-paper">{o.key}안</span>
                {rec ? <span className="rounded-[4px] bg-seal/10 px-1.5 py-0.5 text-[11px] font-medium text-seal">에이전트 추천</span> : null}
              </div>
              <p className="mt-2 font-serif text-[16px] font-semibold leading-snug">{o.title || `기획안 ${o.key}`}</p>
              {o.question ? (
                <p className="mt-1.5 text-[13px] leading-relaxed text-ink-soft">
                  <span className="font-medium text-ink">중심 질문 </span>
                  {o.question}
                </p>
              ) : null}
              <details className="mt-2 flex-1">
                <summary className="cursor-pointer text-[12px] text-indigo">기획안 전체 읽기</summary>
                <div className="mt-2 max-h-[420px] overflow-y-auto rounded-[5px] bg-paper-sunk px-3 py-2.5 text-[13px] leading-[1.7] whitespace-pre-wrap">
                  {o.markdown}
                </div>
              </details>
              <form action={pickConcept} className="mt-3">
                <input type="hidden" name="back" value={back} />
                <input type="hidden" name="artifactId" value={artifactId} />
                <input type="hidden" name="key" value={o.key} />
                <Button type="submit" variant={rec ? "seal" : "primary"} className="w-full">
                  이 안으로 확정
                </Button>
              </form>
            </li>
          );
        })}
      </ol>
      {parsed.recommendation ? (
        <div className="rounded-[5px] bg-paper-sunk px-4 py-3 text-[13px] leading-relaxed">
          <p className="mb-1 text-[12px] font-medium text-ink-soft">에이전트의 추천</p>
          <p className="whitespace-pre-wrap">{parsed.recommendation.replace(/^#+\s*추천[^\n]*\n+/, "")}</p>
        </div>
      ) : null}
    </div>
  );
}

/** 확정한 뒤: 어떤 안을 골랐는지와 처음 받은 기획안 전체 */
export function ConceptChosen({ chosen, all }: { chosen: { key: string; title?: string }; all?: string }) {
  return (
    <div className="mb-3 rounded-[5px] border border-pine/40 bg-pine/5 px-4 py-2.5 text-[13px]">
      <p>
        <span className="font-medium text-pine">{chosen.key}안</span>
        {chosen.title ? ` '${chosen.title}'` : ""}으로 확정했어요. ② 스토리부터는 이 안만 읽어요.
      </p>
      {all ? (
        <details className="mt-1.5">
          <summary className="cursor-pointer text-[12px] text-ink-faint">처음 받은 기획안 전체 보기</summary>
          <div className="mt-2 max-h-[360px] overflow-y-auto rounded-[5px] bg-paper px-3 py-2.5 text-[12.5px] leading-[1.7] whitespace-pre-wrap">{all}</div>
        </details>
      ) : null}
    </div>
  );
}

export function chosenOf(body: Record<string, unknown> | undefined): { key: string; title?: string } | null {
  const c = body?.chosen as { key?: unknown; title?: unknown } | undefined;
  return c && typeof c.key === "string" ? { key: c.key, title: typeof c.title === "string" ? c.title : undefined } : null;
}
