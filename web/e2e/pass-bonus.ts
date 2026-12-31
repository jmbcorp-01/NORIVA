/**
 * 패스 결제마다 보너스 등불 10개가 한 번만 들어가고, 환불하면 남은 만큼 거두는지, 지난 결제 소급(마이그레이션 0028)이 겹치지 않는지.
 * DATABASE_URL=postgres://... npx tsx --conditions=react-server e2e/pass-bonus.ts   (로컬 시험 DB에서만)
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { markWebRefund, recordWebPayment } from "../src/lib/commerce";

const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const check = (ok: boolean, what: string) => {
  if (!ok) throw new Error(`실패: ${what}`);
  console.log(`  ✓ ${what}`);
};

async function main() {
  const { rows } = await db.query(`insert into readers (nickname) values ('패스시험') returning id`);
  const readerId = rows[0].id as string;
  const free = async () => Number((await db.query(`select free from coin_wallets where reader_id = $1`, [readerId])).rows[0]?.free ?? 0);
  const pay = (transactionId: string) => recordWebPayment({ readerId, transactionId, currency: "USD", amountMinor: 999, amountKrw: 0, raw: {} });
  const [a, b, old] = [randomUUID(), randomUUID(), randomUUID()];
  try {
    await pay(a);
    await pay(a); // 같은 알림이 두 번 와도
    check((await free()) === 10, "첫 결제에 10개, 같은 알림이 또 와도 한 번만");
    await pay(b);
    check((await free()) === 20, "다음 달 결제에 또 10개");
    await db.query(`insert into payments (reader_id, kind, product_id, amount_krw, currency, amount_minor, store, store_transaction_id, status) values ($1, 'pass', 'pass_monthly', 0, 'USD', 999, 'creem', $2, 'paid')`, [readerId, old]);
    const backfill = readFileSync(new URL("../drizzle/0028_rental_tickets.sql", import.meta.url), "utf8").split("--> statement-breakpoint").at(-1)!;
    await db.query(backfill);
    await db.query(backfill);
    check((await free()) === 30, "지난 결제 소급은 못 받은 것만, 한 번만");
    await db.query(`update coin_wallets set free = 4 where reader_id = $1`, [readerId]);
    await markWebRefund({ keys: [b], status: "refunded" });
    check((await free()) === 0, "환불하면 남은 만큼만 거두고 0 밑으로 안 내려감");
  } finally {
    await db.query(`delete from payments where reader_id = $1`, [readerId]);
    await db.query(`delete from readers where id = $1`, [readerId]);
    await db.end();
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
