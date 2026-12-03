"use client";

import { useEffect, useRef, useState } from "react";

/**
 * 고른 컷으로 영상 만들기 버튼. 체크를 바꾸면 예상 비용을 바로 다시 셈해요 (작업기와 같은 셈법: 아직 영상이 없는 컷 × $0.56 + 목소리).
 */
export function RenderButton({
  clipless,
  voiceUsd,
  spent,
  budget,
  disabled,
}: {
  clipless: string[];
  voiceUsd: number;
  spent: number;
  budget: number;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [clips, setClips] = useState<number | null>(null);
  useEffect(() => {
    const form = ref.current?.form;
    if (!form) return;
    const need = new Set(clipless);
    const count = () => {
      const picked = Array.from(form.querySelectorAll<HTMLInputElement>('input[name="pick"]:checked')).map((i) => i.value);
      setClips(picked.filter((id) => need.has(id)).length);
    };
    count();
    form.addEventListener("change", count);
    return () => form.removeEventListener("change", count);
  }, [clipless]);
  const usd = (clips ?? 0) * 0.56 + voiceUsd;
  const over = spent + usd > budget;
  return (
    <div className="space-y-1">
      <button
        ref={ref}
        type="submit"
        name="render"
        value="1"
        disabled={disabled || over || clips === null}
        className="inline-flex h-9 items-center justify-center gap-1.5 rounded-[5px] bg-seal px-3.5 text-[13px] font-medium text-[#fbf6ef] hover:opacity-90 disabled:opacity-40"
      >
        고른 컷으로 영상 만들기 · 약 ${usd.toFixed(2)}
      </button>
      <p className="text-[11.5px] text-ink-faint">
        새로 움직일 컷 {clips ?? 0}개 × $0.56 + 내레이션 약 ${voiceUsd.toFixed(2)}. 이미 만든 영상·목소리는 다시 만들지 않아요.
        {over ? ` 한도 $${budget}를 넘어요 (지금까지 $${spent.toFixed(2)}).` : ""}
      </p>
    </div>
  );
}
