import "server-only";
import { and, desc, eq, ilike, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";

const { readers, readerIdentities, payments, webOrders, coinWallets, coinTransactions, readerConsents, adminAudit } = schema;

/** 관리자 작업·회원 정보 열람을 한 줄씩 남겨요 */
export async function audit(actor: string, action: string, target = "", detail: Record<string, unknown> = {}) {
  await db.insert(adminAudit).values({ actor, action, target, detail });
}

/** 회원 찾기: 닉네임·이메일 일부, 회원 번호, 결제 번호(토스 paymentKey·주문 번호·스토어 거래 번호) */
export async function searchMembers(q: string) {
  const term = q.trim().slice(0, 100);
  if (!term) return db.select().from(readers).orderBy(desc(readers.createdAt)).limit(30);
  const like = `%${term.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
  const isUuid = /^[0-9a-f-]{36}$/i.test(term);
  const byPay = await db
    .select({ id: payments.readerId })
    .from(payments)
    .where(or(eq(payments.storeTransactionId, term), isUuid ? eq(payments.id, term) : sql`false`));
  const byOrder = isUuid ? await db.select({ id: webOrders.readerId }).from(webOrders).where(eq(webOrders.id, term)) : [];
  const ids = [...byPay, ...byOrder].map((r) => r.id).filter((x): x is string => Boolean(x));
  return db
    .select()
    .from(readers)
    .where(
      or(
        ilike(readers.nickname, like),
        ilike(readers.email, like),
        isUuid ? eq(readers.id, term) : sql`false`,
        ids.length ? sql`${readers.id} in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})` : sql`false`,
      ),
    )
    .orderBy(desc(readers.createdAt))
    .limit(50);
}

export async function memberDetail(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [r] = await db.select().from(readers).where(eq(readers.id, id));
  if (!r) return null;
  const [identities, [wallet], pays, txs, consents] = await Promise.all([
    db.select({ provider: readerIdentities.provider, createdAt: readerIdentities.createdAt }).from(readerIdentities).where(eq(readerIdentities.readerId, id)),
    db.select().from(coinWallets).where(eq(coinWallets.readerId, id)),
    db.select().from(payments).where(eq(payments.readerId, id)).orderBy(desc(payments.createdAt)).limit(100),
    db.select().from(coinTransactions).where(eq(coinTransactions.readerId, id)).orderBy(desc(coinTransactions.createdAt)).limit(50),
    db.select().from(readerConsents).where(eq(readerConsents.readerId, id)).orderBy(desc(readerConsents.createdAt)).limit(30),
  ]);
  return { reader: r, identities, wallet: { paid: wallet?.paid ?? 0, free: wallet?.free ?? 0 }, payments: pays, transactions: txs, consents };
}

/** 보너스 등불 지급 (보상·이벤트). 음수면 회수예요. 같은 요청 키는 한 번만 들어가요. */
export async function grantCoins(readerId: string, amount: number, note: string, key: string) {
  return db.transaction(async (tx) => {
    await tx.insert(coinWallets).values({ readerId }).onConflictDoNothing();
    const [w] = await tx.execute<{ paid: number; free: number }>(sql`select paid, free from ${coinWallets} where reader_id = ${readerId} for update`).then((r) => r.rows);
    const delta = amount < 0 ? -Math.min(w.free, -amount) : amount;
    const ins = await tx
      .insert(coinTransactions)
      .values({ readerId, deltaPaid: 0, deltaFree: delta, reason: "event", refId: note.slice(0, 200), balanceAfter: w.paid + w.free + delta, idempotencyKey: `grant:${key}` })
      .onConflictDoNothing()
      .returning({ id: coinTransactions.id });
    if (!ins.length) return 0;
    await tx.update(coinWallets).set({ free: w.free + delta, updatedAt: new Date() }).where(eq(coinWallets.readerId, readerId));
    return delta;
  });
}

/** 이용 제한 (운영정책 3항). days가 0이면 해제, null이면 영구. 제한하면 로그인도 모두 끊어요. */
export async function restrictMember(readerId: string, days: number | null, reason: string) {
  const until = days === 0 ? null : days === null ? new Date("9999-12-31T00:00:00Z") : new Date(Date.now() + days * 24 * 3600 * 1000);
  await db
    .update(readers)
    .set({
      restrictedUntil: until,
      restrictReason: until ? reason.slice(0, 300) : null,
      ...(until ? { sessionVersion: sql`${readers.sessionVersion} + 1` } : {}),
      updatedAt: new Date(),
    })
    .where(eq(readers.id, readerId));
  return until;
}

export async function recentAudit(limit = 30) {
  return db.select().from(adminAudit).orderBy(desc(adminAudit.createdAt)).limit(limit);
}

export async function memberCounts() {
  const [r] = await db
    .select({
      total: sql<number>`count(*)::int`,
      today: sql<number>`count(*) filter (where ${readers.createdAt} > now() - interval '1 day')::int`,
      marketing: sql<number>`count(*) filter (where ${readers.marketingAgreedAt} is not null)::int`,
      restricted: sql<number>`count(*) filter (where ${readers.restrictedUntil} > now())::int`,
    })
    .from(readers);
  const [p] = await db
    .select({ month: sql<number>`coalesce(sum(${payments.amountKrw}) filter (where ${payments.status} = 'paid' and ${payments.store} <> 'test' and ${payments.createdAt} > date_trunc('month', now())), 0)::int` })
    .from(payments)
    .where(and(sql`true`));
  return { ...r, monthKrw: p.month };
}
