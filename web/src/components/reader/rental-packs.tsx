import { randomUUID } from "node:crypto";
import Link from "next/link";
import { buyTicketsAction } from "@/app/reader-actions";
import type { Dict } from "@/lib/i18n";
import type { RentalPack } from "@/lib/rental-packs";
import { LanternIcon } from "./icons";
import { btn } from "./parts";
import { RowSubmit } from "./row-submit";

/** 대여권 묶음 고르기 (회차 열기 시트와 등불 충전 화면이 같이 써요). 등불이 모자란 묶음은 충전 화면으로 보내요 */
export function RentalPacks({ t, packs, coins, back }: { t: Dict; packs: RentalPack[]; coins: number; back: string }) {
  const row = "flex items-center gap-3 rounded-[8px] border border-line bg-paper-raised p-3 hover:border-line-strong";
  const per = (p: RentalPack) => String(Math.round((p.price / p.size) * 10) / 10);
  const label = (p: RentalPack) => (
    <span className="flex-1">
      <span className="block text-[14.5px] font-semibold">{t.rentPack(p.size)}</span>
      <span className="mt-0.5 block text-[12px] text-ink-faint">{t.rentPer(per(p))}</span>
    </span>
  );
  const price = (p: RentalPack) => (
    <span className="flex items-center gap-1">
      <LanternIcon size={15} /> {p.price}
    </span>
  );
  const least = Math.min(...packs.map((p) => p.price));
  const charge = back.startsWith("/series/") ? `/coins?next=${encodeURIComponent(back)}` : null;
  return (
    <div>
      <ul className="space-y-2">
        {packs.map((p) => (
          <li key={p.size}>
            {coins >= p.price ? (
              <form action={buyTicketsAction}>
                <input type="hidden" name="size" value={p.size} />
                <input type="hidden" name="price" value={p.price} />
                <input type="hidden" name="request" value={randomUUID()} />
                <input type="hidden" name="back" value={back} />
                <RowSubmit price={price(p)} pendingLabel="…" className={row}>
                  {label(p)}
                </RowSubmit>
              </form>
            ) : (
              <div className={`${row} opacity-60`}>
                {label(p)}
                <span className="px-3 text-[13.5px] font-semibold">{price(p)}</span>
              </div>
            )}
          </li>
        ))}
      </ul>
      {coins < least && charge ? (
        <Link href={charge} className={`${btn.seal} mt-2.5 w-full`}>
          {t.needCoins(least - coins)}
        </Link>
      ) : null}
    </div>
  );
}
