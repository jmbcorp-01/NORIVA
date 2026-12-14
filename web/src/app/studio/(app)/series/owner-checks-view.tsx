import { Button, Input } from "@/components/ui";
import type { OwnerChecks } from "@/lib/owner-checks";
import { answerOwnerChecks } from "../../actions";

/** 글 단계 결과 끝의 '대표 확인' 질문: 항목마다 답 칸. 답하지 않은 항목은 AI 추천대로 가요. */
export function OwnerChecksForm({ checks, artifactId, back }: { checks: OwnerChecks; artifactId: string; back: string }) {
  return (
    <form action={answerOwnerChecks} className="mb-4 rounded-[6px] border border-plum/60 bg-paper px-4 py-3.5">
      <input type="hidden" name="back" value={back} />
      <input type="hidden" name="artifactId" value={artifactId} />
      <p className="font-medium text-plum">대표 확인 {checks.items.length}개</p>
      <p className="mt-1 text-[12px] leading-relaxed text-ink-soft">
        본문은 AI 추천대로 써 있어요. 다르게 하고 싶은 항목에만 답을 적으세요. 빈 칸은 추천대로 가요. 모두 괜찮으면 빈 칸 그대로 &lsquo;승인&rsquo;을 누르면 돼요.
      </p>
      <ol className="mt-3 space-y-3">
        {checks.items.map((it, i) => (
          <li key={i} className="text-[13px]">
            <p className="leading-relaxed">
              <span className="mr-1.5 text-ink-faint">{i + 1}.</span>
              {it.question}
            </p>
            {it.recommendation ? (
              <p className="mt-0.5 text-[12px] text-ink-soft">
                <span className="rounded-[3px] bg-seal/10 px-1.5 text-[11px] font-medium text-seal">AI 추천</span> {it.recommendation}
              </p>
            ) : null}
            <Input name={`ans_${i}`} placeholder={it.recommendation ? "다르게 하려면 답을 적어 주세요 (비우면 추천대로)" : "내 답 (비우면 지금 본문대로)"} className="mt-1.5 w-full" />
          </li>
        ))}
      </ol>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button type="submit" name="mode" value="approve" variant="seal">
          승인
        </Button>
        <Button type="submit" name="mode" value="regenerate" variant="quiet">
          답 반영해 다시 생성
        </Button>
      </div>
      <p className="mt-2 text-[11px] leading-relaxed text-ink-faint">
        &lsquo;승인&rsquo;은 AI를 부르지 않아요(비용 없음). 답은 결과 끝에 &lsquo;대표가 정함&rsquo;으로 남고 다음 단계가 그대로 따라요. 본문 자체를 답에 맞게 고쳐 쓰려면 &lsquo;답 반영해 다시 생성&rsquo;을 누르세요(AI 한 번, 다시 생성과 같은 비용).
      </p>
    </form>
  );
}
