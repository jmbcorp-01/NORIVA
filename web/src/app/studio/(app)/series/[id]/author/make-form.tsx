"use client";

import { useState } from "react";
import { Button, Input, Label, Textarea, cx } from "@/components/ui";
import { AUTHOR_AUTO_COUNT, AUTHOR_MAX_DRAFT, AUTHOR_MAX_PER_RUN, authorJobCost, authorRunCount, type AuthorPreset } from "@/lib/author";
import { startAuthorStyle } from "../../../../actions";

/** 작가 스타일 후보 만들기: 장르별 개성 카드를 고르고(안 고르면 3개 자동), 고른 수에 맞춰 예상 비용을 보여 줘요 */
export function AuthorMakeForm({
  seriesId,
  genre,
  presets,
  existing,
  used,
  busy,
  quiet,
}: {
  seriesId: string;
  genre: string;
  presets: AuthorPreset[];
  existing: number;
  /** 지금 후보들이 출발한 카드 key */
  used: string[];
  busy: boolean;
  quiet: boolean;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const [sample, setSample] = useState("");
  const [append, setAppend] = useState(existing > 0 && existing < AUTHOR_MAX_DRAFT);
  const hasSample = sample.trim().length > 0;
  const limit = AUTHOR_MAX_PER_RUN - (hasSample ? 1 : 0);
  const count = authorRunCount(picked.length, hasSample, append ? existing : 0);
  const full = append && count === 0;
  const toggle = (key: string) =>
    setPicked((p) => (p.includes(key) ? p.filter((k) => k !== key) : p.length >= limit ? p : [...p, key]));

  return (
    <form action={startAuthorStyle} className="space-y-4">
      <input type="hidden" name="seriesId" value={seriesId} />
      <fieldset>
        <Label hint={`고르지 않으면 서로 다른 ${AUTHOR_AUTO_COUNT}개를 골라 드려요`}>{genre ? `${genre} 개성 카드` : "개성 카드"} · {AUTHOR_MAX_PER_RUN}개까지</Label>
        <div className="grid gap-2 sm:grid-cols-2">
          {presets.map((c) => {
            const on = picked.includes(c.key);
            const off = !on && picked.length >= limit;
            return (
              <label
                key={c.key}
                className={cx(
                  "flex cursor-pointer gap-2 rounded-[5px] border px-3 py-2.5 text-[12.5px] leading-relaxed",
                  on ? "border-ink bg-paper" : "border-line",
                  off && "cursor-not-allowed opacity-50",
                )}
              >
                <input type="checkbox" name="presets" value={c.key} checked={on} disabled={off} onChange={() => toggle(c.key)} className="mt-1" />
                <span>
                  <span className="font-medium text-ink">{c.name}</span>
                  {used.includes(c.key) ? <span className="ml-1.5 text-[11px] text-ink-faint">후보에 있음</span> : null}
                  <span className="block text-ink-soft">{c.pitch}</span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <label className="block">
        <Label hint="비워도 돼요">바라는 방향</Label>
        <Input name="direction" className="w-full" placeholder="예: 1인칭으로 가볍게 / 사극 말맛을 살려서 / 건조하고 서늘하게" />
      </label>
      <details className="rounded-[5px] border border-line px-3 py-2.5">
        <summary className="cursor-pointer text-[13px] font-medium">내 글에서 뽑기 (선택)</summary>
        <p className="mt-2 text-[12px] text-ink-soft">
          대표가 직접 쓴 글을 붙이면 첫 번째 후보를 그 글의 시점·리듬·말투로 만들어요 (후보 1개로 세요). 내용은 쓰지 않아요. 다른 작가의 글(특히 살아 있는 작가의 작품)은 넣지 마세요.
        </p>
        <Textarea name="sample" rows={6} className="mt-2" placeholder="3,000자까지" value={sample} onChange={(e) => setSample(e.target.value.slice(0, 3000))} />
      </details>
      {existing > 0 ? (
        <label className="flex items-start gap-2 text-[12.5px]">
          <input type="checkbox" name="append" value="1" checked={append} disabled={existing >= AUTHOR_MAX_DRAFT} onChange={(e) => setAppend(e.target.checked)} className="mt-1" />
          <span>
            지금 후보 {existing}개에 더하기
            <span className="block text-ink-faint">
              {existing >= AUTHOR_MAX_DRAFT ? `후보는 ${AUTHOR_MAX_DRAFT}개까지 쌓을 수 있어요. 새로 만들면 지금 후보는 사라져요.` : append ? "지금 후보와 같은 장면으로 새 후보만 써요." : "새로 만들면 지금 후보는 사라져요 (정한 작가 스타일은 그대로)."}
            </span>
          </span>
        </label>
      ) : null}
      <Button type="submit" variant={quiet ? "quiet" : "seal"} disabled={busy || full}>
        {busy ? "만드는 중…" : full ? `후보가 ${AUTHOR_MAX_DRAFT}개 다 찼어요` : `후보 ${count}개 ${append ? "더 " : ""}만들기 · ${authorJobCost(count)}`}
      </Button>
    </form>
  );
}
