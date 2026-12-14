"use client";

import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";

/**
 * 줄 전체가 눌리는 제출 버튼. 결제 창을 만드는 동안(1~2초) 눌림 표시를 하고 두 번 눌리지 않게 막아요.
 * price는 오른쪽 금액 칸, pendingLabel은 기다리는 동안 금액 대신 보여 줄 글이에요.
 */
export function RowSubmit({ children, price, pendingLabel, className, priceClassName = PRICE }: { children: ReactNode; price: ReactNode; pendingLabel: string; className?: string; priceClassName?: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} aria-busy={pending} className={`${className ?? ""} group w-full text-left disabled:cursor-wait`}>
      {children}
      <span className={`${priceClassName} ${pending ? "opacity-60" : ""}`}>
        {pending ? pendingLabel : price}
      </span>
    </button>
  );
}

const PRICE = "shrink-0 rounded-[6px] border border-line-strong bg-paper px-3 py-1.5 text-[13.5px] font-semibold text-ink group-hover:bg-paper-sunk";
