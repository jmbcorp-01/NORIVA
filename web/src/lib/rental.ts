import "server-only";
import { and, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { RENTAL_HOURS, splitSpend, type Access } from "./access-rules";
import { accessMap, CommerceError, loadSeriesForSale, lockWallet, readerRightsTx, type Tx } from "./commerce";
import { parsePacks, RENTAL_NEW_KEY, RENTAL_SIZES, rentalPriceKey, type RentalPack, type RentalSize } from "./rental-packs";

const { coinTransactions, coinWallets, episodeRentals, episodes, rentalTransactions, rentalWallets, series, studioSettings } = schema;

export async function rentalPacks(): Promise<RentalPack[]> {
  const rows = await db
    .select({ k: studioSettings.key, v: studioSettings.value })
    .from(studioSettings)
    .where(inArray(studioSettings.key, RENTAL_SIZES.map(rentalPriceKey)));
  return parsePacks(new Map(rows.map((r) => [r.k, r.v])));
}

/** 새 작품을 대여권 작품으로 시작할지 */
export async function rentalForNewSeries(): Promise<boolean> {
  const [r] = await db.select({ v: studioSettings.value }).from(studioSettings).where(eq(studioSettings.key, RENTAL_NEW_KEY));
  return r?.v === "on";
}

export async function saveRentalSettings(prices: Record<RentalSize, number>, forNew: boolean) {
  const rows = [...RENTAL_SIZES.map((n) => ({ key: rentalPriceKey(n), value: String(prices[n]) })), { key: RENTAL_NEW_KEY, value: forNew ? "on" : "off" }];
  await db.transaction(async (tx) => {
    for (const r of rows) await tx.insert(studioSettings).values(r).onConflictDoUpdate({ target: studioSettings.key, set: { value: r.value, updatedAt: new Date() } });
  });
}

/** 대여권을 쓰는 유료 작품이 하나라도 있는지 (없으면 독자 화면에 대여권을 보이지 않아요) */
export async function rentalOnSale(): Promise<boolean> {
  const [r] = await db
    .select({ x: sql`1` })
    .from(series)
    .where(and(eq(series.rental, true), eq(series.paid, true), eq(series.isDummy, false)))
    .limit(1);
  return Boolean(r);
}

export async function ticketCount(readerId: string): Promise<number> {
  const [w] = await db.select({ n: rentalWallets.tickets }).from(rentalWallets).where(eq(rentalWallets.readerId, readerId));
  return w?.n ?? 0;
}

/** 지금 빌려 보는 회차 (내 서재 '대여') */
export async function activeRentals(readerId: string) {
  return db
    .select({
      slug: series.slug,
      title: series.title,
      titleEn: series.titleEn,
      cover: series.coverUrl,
      number: episodes.number,
      expiresAt: episodeRentals.expiresAt,
    })
    .from(episodeRentals)
    .innerJoin(episodes, eq(episodes.id, episodeRentals.episodeId))
    .innerJoin(series, eq(series.id, episodes.seriesId))
    .where(and(eq(episodeRentals.readerId, readerId), gt(episodeRentals.expiresAt, sql`now()`)))
    .orderBy(episodeRentals.expiresAt);
}

/** 대여권 수를 바꿔요. 등불 지갑을 잠근 처리(lockWallet) 안에서만 불러요 */
async function addTickets(tx: Tx, readerId: string, delta: number): Promise<number> {
  await tx.insert(rentalWallets).values({ readerId }).onConflictDoNothing();
  const [w] = await tx
    .update(rentalWallets)
    .set({ tickets: sql`${rentalWallets.tickets} + ${delta}`, updatedAt: new Date() })
    .where(eq(rentalWallets.readerId, readerId))
    .returning({ n: rentalWallets.tickets });
  return w.n;
}

/**
 * 대여권 사기 (등불로). requestId는 화면을 그릴 때 만든 번호라 두 번 눌러도 한 번만 사요.
 * seenPrice는 독자가 화면에서 본 값이에요. 그 사이 가격이 바뀌었으면 사지 않고 알려요.
 */
export async function buyTickets(readerId: string, size: RentalSize, seenPrice: number, requestId: string) {
  const pack = (await rentalPacks()).find((p) => p.size === size);
  if (!pack || !(await rentalOnSale())) throw new CommerceError("not_found");
  return db.transaction(async (tx) => {
    const w = await lockWallet(tx, readerId);
    const key = `rental:${requestId}`;
    const [done] = await tx
      .select({ id: rentalTransactions.id })
      .from(rentalTransactions)
      .where(and(eq(rentalTransactions.readerId, readerId), eq(rentalTransactions.idempotencyKey, key)));
    if (done) return { bought: 0 };
    if (pack.price !== seenPrice) throw new CommerceError("price_changed");
    const split = splitSpend(w, pack.price);
    if (!split) throw new CommerceError("no_coins");
    const paid = w.paid - split.paid;
    const free = w.free - split.free;
    await tx.update(coinWallets).set({ paid, free, updatedAt: new Date() }).where(eq(coinWallets.readerId, readerId));
    const balanceAfter = await addTickets(tx, readerId, size);
    const [row] = await tx
      .insert(rentalTransactions)
      .values({ readerId, delta: size, reason: "buy", coinsPaid: split.paid, coinsFree: split.free, balanceAfter, idempotencyKey: key })
      .returning({ id: rentalTransactions.id });
    await tx.insert(coinTransactions).values({ readerId, deltaPaid: -split.paid, deltaFree: -split.free, reason: "rental", refId: row.id, balanceAfter: paid + free, idempotencyKey: key });
    return { bought: size };
  });
}

/** 대여권 한 장으로 회차를 24시간 열어요. 이미 볼 수 있는 회차면 대여권을 쓰지 않아요 */
export async function rentEpisode(readerId: string, slug: string, number: number) {
  const loaded = await loadSeriesForSale(slug);
  const ep = loaded?.eps.find((e) => e.number === number);
  if (!loaded || !ep) throw new CommerceError("not_found");
  const { s, eps } = loaded;
  return db.transaction(async (tx) => {
    await lockWallet(tx, readerId);
    const access: Access = accessMap(s, eps, await readerRightsTx(tx, readerId, s.id)).get(number)!;
    if (access.kind !== "locked") return { used: 0 };
    if (!access.rental) throw new CommerceError("not_found");
    const [w] = await tx.select({ n: rentalWallets.tickets }).from(rentalWallets).where(eq(rentalWallets.readerId, readerId));
    if (!w || w.n < 1) throw new CommerceError("no_tickets");
    const now = new Date();
    const expiresAt = new Date(now.getTime() + RENTAL_HOURS * 3600 * 1000);
    const balanceAfter = await addTickets(tx, readerId, -1);
    await tx
      .insert(episodeRentals)
      .values({ readerId, episodeId: ep.id, expiresAt, createdAt: now })
      .onConflictDoUpdate({ target: [episodeRentals.readerId, episodeRentals.episodeId], set: { expiresAt, createdAt: now } });
    await tx.insert(rentalTransactions).values({ readerId, delta: -1, reason: "use", refId: ep.id, balanceAfter, idempotencyKey: `use:${ep.id}:${now.getTime()}` });
    return { used: 1 };
  });
}

/** 회원 화면(스튜디오): 대여권을 산 기록과 취소했는지 */
export async function ticketPurchases(readerId: string, limit = 20) {
  const rows = await db
    .select()
    .from(rentalTransactions)
    .where(and(eq(rentalTransactions.readerId, readerId), eq(rentalTransactions.reason, "buy")))
    .orderBy(desc(rentalTransactions.createdAt))
    .limit(limit);
  const canceled = await db
    .select({ ref: rentalTransactions.refId })
    .from(rentalTransactions)
    .where(and(eq(rentalTransactions.readerId, readerId), eq(rentalTransactions.reason, "cancel")));
  const off = new Set(canceled.map((c) => c.ref));
  return rows.map((r) => ({ ...r, canceled: off.has(r.id) }));
}

/** 대여권 구매 취소 (고객 요청): 산 만큼 대여권이 남아 있을 때만, 쓴 등불을 충전·보너스 그대로 돌려줘요 */
export async function cancelTicketPurchase(readerId: string, purchaseId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const w = await lockWallet(tx, readerId);
    const [buy] = await tx
      .select()
      .from(rentalTransactions)
      .where(and(eq(rentalTransactions.id, purchaseId), eq(rentalTransactions.readerId, readerId), eq(rentalTransactions.reason, "buy")));
    const [tickets] = await tx.select({ n: rentalWallets.tickets }).from(rentalWallets).where(eq(rentalWallets.readerId, readerId));
    if (!buy || !tickets || tickets.n < buy.delta) return false;
    const key = `rental_cancel:${buy.id}`;
    const ins = await tx
      .insert(rentalTransactions)
      .values({ readerId, delta: -buy.delta, reason: "cancel", refId: buy.id, coinsPaid: -buy.coinsPaid, coinsFree: -buy.coinsFree, balanceAfter: tickets.n - buy.delta, idempotencyKey: key })
      .onConflictDoNothing()
      .returning({ id: rentalTransactions.id });
    if (!ins.length) return false;
    await addTickets(tx, readerId, -buy.delta);
    const paid = w.paid + buy.coinsPaid;
    const free = w.free + buy.coinsFree;
    await tx.update(coinWallets).set({ paid, free, updatedAt: new Date() }).where(eq(coinWallets.readerId, readerId));
    await tx.insert(coinTransactions).values({ readerId, deltaPaid: buy.coinsPaid, deltaFree: buy.coinsFree, reason: "rental_cancel", refId: buy.id, balanceAfter: paid + free, idempotencyKey: key });
    return true;
  });
}
