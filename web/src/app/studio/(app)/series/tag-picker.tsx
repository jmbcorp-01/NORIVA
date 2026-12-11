"use client";

import { useState } from "react";
import { MAX_TAGS, TAGS } from "@/lib/labels";

/** 태그 고르기 (lib/labels TAGS). 3개를 고르면 나머지는 누를 수 없어요. 폼에는 name="tags"로 key가 가요 */
export function TagPicker({ defaultTags = [] }: { defaultTags?: string[] }) {
  const [picked, setPicked] = useState<string[]>(defaultTags.filter((k) => TAGS.some((t) => t.key === k)));
  const full = picked.length >= MAX_TAGS;
  return (
    <div className="flex flex-wrap gap-1.5">
      {TAGS.map((t) => {
        const on = picked.includes(t.key);
        return (
          <label
            key={t.key}
            title={t.hint}
            className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-[5px] border border-line px-3 text-[13px] has-[:checked]:border-indigo has-[:checked]:bg-indigo-soft has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-indigo ${
              !on && full ? "cursor-not-allowed opacity-45" : "cursor-pointer"
            }`}
          >
            <input
              type="checkbox"
              name="tags"
              value={t.key}
              checked={on}
              disabled={!on && full}
              onChange={(e) => setPicked((p) => (e.target.checked ? [...p, t.key] : p.filter((k) => k !== t.key)))}
              className="sr-only"
            />
            <span>#{t.ko}</span>
            <span className="text-[11px] text-ink-faint">{t.hint}</span>
          </label>
        );
      })}
    </div>
  );
}
