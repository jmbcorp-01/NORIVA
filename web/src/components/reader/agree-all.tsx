"use client";

/**
 * '모두 동의' 체크박스. 폼 안의 동의 체크박스를 한꺼번에 켜고 끄고, 하나라도 꺼지면 같이 꺼져요.
 * 야간 알림은 광고성 정보 수신을 켜야만 고를 수 있어요. 자바스크립트가 없어도 각 칸은 따로 체크할 수 있어요.
 */
import { useEffect, useRef } from "react";

export function AgreeAll({ label }: { label: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const all = ref.current;
    const form = all?.form;
    if (!all || !form) return;
    const boxes = () => Array.from(form.querySelectorAll<HTMLInputElement>("input[data-consent]"));
    const night = () => form.querySelector<HTMLInputElement>("input[name=nightPush]");
    const marketing = () => form.querySelector<HTMLInputElement>("input[name=marketing]");
    const sync = () => {
      const n = night();
      if (n) {
        n.disabled = !marketing()?.checked;
        if (n.disabled) n.checked = false;
      }
      all.checked = boxes().every((b) => b.checked);
    };
    const onAll = () => {
      boxes().forEach((b) => (b.checked = all.checked));
      sync();
    };
    all.addEventListener("change", onAll);
    form.addEventListener("change", sync);
    sync();
    return () => {
      all.removeEventListener("change", onAll);
      form.removeEventListener("change", sync);
    };
  }, []);
  return (
    <label className="flex items-center gap-3 rounded-[8px] border border-line-strong bg-paper-raised px-4 py-3.5 text-[15.5px] font-bold">
      <input ref={ref} type="checkbox" className="h-5 w-5 accent-[var(--ink)]" />
      {label}
    </label>
  );
}
