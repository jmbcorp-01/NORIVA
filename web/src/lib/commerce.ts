import "server-only";
import { and, asc, desc, eq, gt, inArray, lte, ne, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { episodeAccess, latestRegularNumber, splitSpend, WAIT_FREE_HOURS, type Access, type ReaderRights } from "./access-rules";

const { coinWallets, coinTransactions, coinProducts, episodeRentals, episodeUnlocks, episodes, series, waitFreeTimers, subscriptions, payments } = schema;

/** 독자에게 보이는 회차 조건 (reader.ts와 같아요) */
const visible = sql`${episodes.status} in ('published','scheduled') and ${episodes.publishAt} <= now()`;

/** 웹 패스·등불을 파는 판매 대행사 (구독·결제 기록의 store 값) */
export const WEB_STORE = "creem";

export class CommerceError extends Error {
  constructor(public code: "not_found" | "no_coins" | "wait" | "excluded" | "sample" | "not_paid" | "disabled" | "store_managed" | "rental_only" | "no_tickets" | "price_changed") {
    super(code);
  }
}

export async function wallet(readerId: string) {
  const [w] = await db.select().from(coinWallets).where(eq(coinWallets.readerId, readerId));
  return { paid: w?.paid ?? 0, free: w?.free ?? 0, total: (w?.paid ?? 0) + (w?.free ?? 0) };
}

export async function passActive(readerId: string): Promise<boolean> {
  const [s] = await db
    .select({ x: sql`1` })
    .from(subscriptions)
    .where(and(eq(subscriptions.readerId, readerId), eq(subscriptions.status, "active"), gt(subscriptions.expiresAt, sql`now()`)));
  return Boolean(s);
}

export async function passInfo(readerId: string) {
  const [s] = await db.select().from(subscriptions).where(eq(subscriptions.readerId, readerId));
  return s && s.expiresAt > new Date() ? s : null;
}

/** 이 작품에서 빌린 회차와 끝나는 시각 */
const rentedQuery = (q: Pick<typeof db, "select">, readerId: string, seriesId: string) =>
  q
    .select({ number: episodes.number, until: episodeRentals.expiresAt })
    .from(episodeRentals)
    .innerJoin(episodes, eq(episodes.id, episodeRentals.episodeId))
    .where(and(eq(episodeRentals.readerId, readerId), eq(episodes.seriesId, seriesId), gt(episodeRentals.expiresAt, sql`now()`)));

export async function readerRights(readerId: string, seriesId: string): Promise<ReaderRights> {
  const [owned, [timer], pass, rented] = await Promise.all([
    db
      .select({ number: episodes.number })
      .from(episodeUnlocks)
      .innerJoin(episodes, eq(episodes.id, episodeUnlocks.episodeId))
      .where(and(eq(episodeUnlocks.readerId, readerId), eq(episodes.seriesId, seriesId))),
    db.select({ nextAt: waitFreeTimers.nextAt }).from(waitFreeTimers).where(and(eq(waitFreeTimers.readerId, readerId), eq(waitFreeTimers.seriesId, seriesId))),
    passActive(readerId),
    rentedQuery(db, readerId, seriesId),
  ]);
  return { owned: new Set(owned.map((o) => o.number)), rented: new Map(rented.map((r) => [r.number, r.until])), passActive: pass, waitFreeReadyAt: timer?.nextAt ?? null };
}

type SaleRow = { id: string; number: number; priceCoins: number; earlyAccess: boolean };
type SeriesRow = { id: string; paid: boolean; freeEpisodes: number; waitFree: boolean; isDummy: boolean; waitFreeExclude: number; earlyPrice: number; rental: boolean };

/** 작품의 회차마다 볼 수 있는지 계산해요. 로그인하지 않았으면 rights 없이 계산해요. */
export function accessMap(s: SeriesRow, eps: SaleRow[], rights: ReaderRights | null): Map<number, Access> {
  const latest = latestRegularNumber(eps);
  return new Map(eps.map((e) => [e.number, episodeAccess(s, e, latest, rights)]));
}

export async function loadSeriesForSale(slug: string) {
  const [s] = await db
    .select({
      id: series.id,
      paid: series.paid,
      freeEpisodes: series.freeEpisodes,
      waitFree: series.waitFree,
      isDummy: series.isDummy,
      waitFreeExclude: series.waitFreeExclude,
      earlyPrice: series.earlyPrice,
      rental: series.rental,
    })
    .from(series)
    .where(eq(series.slug, slug));
  if (!s) return null;
  const eps = await db
    .select({ id: episodes.id, number: episodes.number, priceCoins: episodes.priceCoins, earlyAccess: episodes.earlyAccess })
    .from(episodes)
    .where(and(eq(episodes.seriesId, s.id), visible))
    .orderBy(asc(episodes.number));
  return { s, eps };
}

/** 이 독자가 이 회차를 지금 볼 수 있는지 (뷰어가 그림을 보여주기 전에 서버에서 확인) */
export async function canRead(readerId: string | null, slug: string, number: number): Promise<{ ok: boolean; access: Access | null }> {
  const loaded = await loadSeriesForSale(slug);
  if (!loaded) return { ok: false, access: null };
  const rights = readerId ? await readerRights(readerId, loaded.s.id) : null;
  const access = accessMap(loaded.s, loaded.eps, rights).get(number) ?? null;
  return { ok: Boolean(access && access.kind !== "locked"), access };
}

/**
 * 회차 열기. 한 번의 DB 처리 안에서 권한 확인 → 등불 차감 → 장부 → 소장 기록을 해요.
 * 같은 회차를 두 번 눌러도 장부 키(unlock:회차)가 같아서 한 번만 차감돼요.
 */
export async function unlockEpisode(readerId: string, slug: string, number: number, method: "coin" | "wait_free") {
  const loaded = await loadSeriesForSale(slug);
  if (!loaded) throw new CommerceError("not_found");
  const { s, eps } = loaded;
  const ep = eps.find((e) => e.number === number);
  if (!ep) throw new CommerceError("not_found");
  if (s.isDummy) throw new CommerceError("sample");

  return db.transaction(async (tx) => {
    // 같은 독자의 동시 요청을 줄 세워요 (지갑 행을 잠금)
    await tx.insert(coinWallets).values({ readerId }).onConflictDoNothing();
    const [w] = await tx.execute<{ paid: number; free: number }>(sql`select paid, free from ${coinWallets} where reader_id = ${readerId} for update`).then((r) => r.rows);

    const rights = await readerRightsTx(tx, readerId, s.id);
    const access = accessMap(s, eps, rights).get(number)!;
    if (access.kind !== "locked") return { access, spent: 0 };

    if (method === "wait_free") {
      if (access.waitFree === "excluded" || access.waitFree === "off") throw new CommerceError("excluded");
      if (access.waitFree === "waiting") throw new CommerceError("wait");
      await tx.insert(episodeUnlocks).values({ readerId, episodeId: ep.id, method: "wait_free" }).onConflictDoNothing();
      const nextAt = new Date(Date.now() + WAIT_FREE_HOURS * 3600 * 1000);
      await tx
        .insert(waitFreeTimers)
        .values({ readerId, seriesId: s.id, nextAt })
        .onConflictDoUpdate({ target: [waitFreeTimers.readerId, waitFreeTimers.seriesId], set: { nextAt } });
      return { access: { kind: "owned" } as Access, spent: 0 };
    }

    // 대여권 작품은 등불 소장을 팔지 않아요 (대여권·패스·기다무로만)
    if (access.rental) throw new CommerceError("rental_only");
    const split = splitSpend(w, access.price);
    if (!split) throw new CommerceError("no_coins");
    const paid = w.paid - split.paid;
    const free = w.free - split.free;
    const inserted = await tx
      .insert(coinTransactions)
      .values({
        readerId,
        deltaPaid: -split.paid,
        deltaFree: -split.free,
        reason: "unlock",
        refId: ep.id,
        balanceAfter: paid + free,
        idempotencyKey: `unlock:${ep.id}`,
      })
      .onConflictDoNothing()
      .returning({ id: coinTransactions.id });
    if (inserted.length === 0) return { access: { kind: "owned" } as Access, spent: 0 }; // 이미 처리된 요청
    await tx.update(coinWallets).set({ paid, free, updatedAt: new Date() }).where(eq(coinWallets.readerId, readerId));
    await tx.insert(episodeUnlocks).values({ readerId, episodeId: ep.id, method: "coin", coinsSpent: access.price }).onConflictDoNothing();
    return { access: { kind: "owned" } as Access, spent: access.price };
  });
}

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** 등불 지갑 행을 잠그고 잔액을 읽어요. 같은 독자의 동시 요청(등불·대여권)을 줄 세워요 */
export async function lockWallet(tx: Tx, readerId: string): Promise<{ paid: number; free: number }> {
  await tx.insert(coinWallets).values({ readerId }).onConflictDoNothing();
  const [w] = await tx.execute<{ paid: number; free: number }>(sql`select paid, free from ${coinWallets} where reader_id = ${readerId} for update`).then((r) => r.rows);
  return w;
}

export async function readerRightsTx(tx: Tx, readerId: string, seriesId: string): Promise<ReaderRights> {
  const owned = await tx
    .select({ number: episodes.number })
    .from(episodeUnlocks)
    .innerJoin(episodes, eq(episodes.id, episodeUnlocks.episodeId))
    .where(and(eq(episodeUnlocks.readerId, readerId), eq(episodes.seriesId, seriesId)));
  const [timer] = await tx.select({ nextAt: waitFreeTimers.nextAt }).from(waitFreeTimers).where(and(eq(waitFreeTimers.readerId, readerId), eq(waitFreeTimers.seriesId, seriesId)));
  const [pass] = await tx
    .select({ x: sql`1` })
    .from(subscriptions)
    .where(and(eq(subscriptions.readerId, readerId), eq(subscriptions.status, "active"), gt(subscriptions.expiresAt, sql`now()`)));
  const rented = await rentedQuery(tx, readerId, seriesId);
  return { owned: new Set(owned.map((o) => o.number)), rented: new Map(rented.map((r) => [r.number, r.until])), passActive: Boolean(pass), waitFreeReadyAt: timer?.nextAt ?? null };
}

/**
 * 결제가 확인된 뒤 등불을 넣어요. 같은 스토어 거래 번호는 한 번만 처리돼요.
 * 인앱결제(lib/store-verify.ts)와 시험 결제가 모두 이 함수를 써요.
 */
export async function creditPurchase(input: {
  readerId: string;
  productId: string;
  store: "test" | "app_store" | "play" | "web" | "creem";
  storeTransactionId: string;
  raw?: Record<string, unknown>;
  /** 원화가 아닌 결제(Creem 달러)면 실제 결제 통화와 최소 단위 금액(센트). 없으면 상품의 원화 가격으로 적어요 */
  paid?: { currency: string; amountMinor: number };
}) {
  const [p] = await db.select().from(coinProducts).where(eq(coinProducts.id, input.productId));
  if (!p) throw new CommerceError("not_found");
  const krw = !input.paid || input.paid.currency === "KRW";
  return db.transaction(async (tx) => {
    const ins = await tx
      .insert(payments)
      .values({
        readerId: input.readerId,
        kind: "coin",
        productId: p.id,
        amountKrw: krw ? (input.paid?.amountMinor ?? p.priceKrw) : 0,
        currency: input.paid?.currency ?? "KRW",
        amountMinor: input.paid?.amountMinor ?? p.priceKrw,
        store: input.store,
        storeTransactionId: input.storeTransactionId,
        status: "paid",
        raw: input.raw ?? {},
      })
      .onConflictDoNothing()
      .returning({ id: payments.id });
    if (ins.length === 0) return { credited: 0, duplicate: true, amount: p.coins + p.bonusCoins };
    await tx.insert(coinWallets).values({ readerId: input.readerId }).onConflictDoNothing();
    const [w] = await tx.execute<{ paid: number; free: number }>(sql`select paid, free from ${coinWallets} where reader_id = ${input.readerId} for update`).then((r) => r.rows);
    const paid = w.paid + p.coins;
    const free = w.free + p.bonusCoins;
    await tx.update(coinWallets).set({ paid, free, updatedAt: new Date() }).where(eq(coinWallets.readerId, input.readerId));
    await tx.insert(coinTransactions).values({
      readerId: input.readerId,
      deltaPaid: p.coins,
      deltaFree: p.bonusCoins,
      reason: "charge",
      refId: ins[0].id,
      balanceAfter: paid + free,
      idempotencyKey: `charge:${input.store}:${input.storeTransactionId}`,
    });
    return { credited: p.coins + p.bonusCoins, duplicate: false, amount: p.coins + p.bonusCoins };
  });
}

/**
 * 환불: 스토어 환불 알림이 오면 그 결제로 넣은 등불을 거둬요. 이미 쓴 등불이면 잔액이 0 아래로 가지 않게 남은 만큼만 거둬요.
 * (애플 App Store Server Notifications, 구글 실시간 개발자 알림을 연결할 때 이 함수를 불러요)
 */
export async function refundPayment(store: string, storeTransactionId: string) {
  return db.transaction(async (tx) => {
    const [pay] = await tx
      .select()
      .from(payments)
      .where(and(eq(payments.store, store), eq(payments.storeTransactionId, storeTransactionId)));
    if (!pay || pay.status === "refunded" || !pay.readerId) return false;
    const [p] = await tx.select().from(coinProducts).where(eq(coinProducts.id, pay.productId));
    const [w] = await tx.execute<{ paid: number; free: number }>(sql`select paid, free from ${coinWallets} where reader_id = ${pay.readerId} for update`).then((r) => r.rows);
    const takePaid = Math.min(w?.paid ?? 0, p?.coins ?? 0);
    const takeFree = Math.min(w?.free ?? 0, p?.bonusCoins ?? 0);
    await tx.update(payments).set({ status: "refunded", updatedAt: new Date() }).where(eq(payments.id, pay.id));
    if (w) {
      await tx
        .update(coinWallets)
        .set({ paid: w.paid - takePaid, free: w.free - takeFree, updatedAt: new Date() })
        .where(eq(coinWallets.readerId, pay.readerId));
      await tx
        .insert(coinTransactions)
        .values({
          readerId: pay.readerId,
          deltaPaid: -takePaid,
          deltaFree: -takeFree,
          reason: "refund",
          refId: pay.id,
          balanceAfter: w.paid - takePaid + w.free - takeFree,
          idempotencyKey: `refund:${pay.id}`,
        })
        .onConflictDoNothing();
    }
    return true;
  });
}

/** 시험 결제는 운영 서버에서 꺼져 있어요. PAYMENTS_TEST_MODE=1일 때만 (스토어 결제 연결 전 흐름 확인용) */
export function testPaymentsEnabled() {
  return process.env.PAYMENTS_TEST_MODE === "1" || process.env.NODE_ENV !== "production";
}

/** 시험 패스: 30일 */
export async function startTestPass(readerId: string) {
  if (!testPaymentsEnabled()) throw new CommerceError("disabled");
  const expiresAt = new Date(Date.now() + 30 * 24 * 3600 * 1000);
  await db
    .insert(subscriptions)
    .values({ readerId, store: "test", status: "active", expiresAt })
    .onConflictDoUpdate({ target: subscriptions.readerId, set: { status: "active", store: "test", expiresAt, updatedAt: new Date() } });
}

/**
 * 패스 해지. 웹(Creem) 구독은 이번 기간 끝에 해지되도록 Creem에 요청하고, 그때까지는 그대로 볼 수 있어요.
 * 시험 패스는 바로 끝나요. 앱 스토어 구독은 각 스토어에서 해지해요.
 */
export async function cancelPass(readerId: string) {
  const [s] = await db.select().from(subscriptions).where(eq(subscriptions.readerId, readerId));
  if (!s) return;
  if (s.store === "creem" && s.externalId) {
    const { cancelAtPeriodEnd } = await import("./creem");
    await cancelAtPeriodEnd(s.externalId);
    // updatedAt은 건드리지 않아요: Creem이 보내는 해지 예약 알림(변경 시각 기준)이 그대로 반영되게
    await db.update(subscriptions).set({ renews: false }).where(eq(subscriptions.readerId, readerId));
    return;
  }
  if (s.store === "app_store" || s.store === "play") throw new CommerceError("store_managed");
  await db.update(subscriptions).set({ status: "canceled", renews: false, updatedAt: new Date() }).where(eq(subscriptions.readerId, readerId));
}

export async function activeProducts() {
  return db.select().from(coinProducts).where(eq(coinProducts.active, true)).orderBy(asc(coinProducts.sort), asc(coinProducts.priceKrw));
}

export async function coinHistory(readerId: string, limit = 100) {
  return db.select().from(coinTransactions).where(eq(coinTransactions.readerId, readerId)).orderBy(desc(coinTransactions.createdAt)).limit(limit);
}

/** 소장한 회차 (작품별) */
export async function ownedEpisodes(readerId: string) {
  return db
    .select({
      slug: series.slug,
      title: series.title,
      titleEn: series.titleEn,
      cover: series.coverUrl,
      number: episodes.number,
      epTitle: episodes.title,
      method: episodeUnlocks.method,
      at: episodeUnlocks.createdAt,
    })
    .from(episodeUnlocks)
    .innerJoin(episodes, eq(episodes.id, episodeUnlocks.episodeId))
    .innerJoin(series, eq(series.id, episodes.seriesId))
    .where(and(eq(episodeUnlocks.readerId, readerId), eq(episodeUnlocks.method, "coin")))
    .orderBy(asc(series.title), asc(episodes.number));
}

/** 기다무 타이머가 있는 작품들 (내 서재 '기다무' 탭) */
export async function waitFreeStatus(readerId: string) {
  return db
    .select({ seriesId: waitFreeTimers.seriesId, nextAt: waitFreeTimers.nextAt })
    .from(waitFreeTimers)
    .where(eq(waitFreeTimers.readerId, readerId));
}

/** 웹 결제(Creem) 구독 알림 반영. 같은 알림이 여러 번 와도 결과가 같아요(마지막 상태로 덮어써요). */
export async function applyPassChange(c: { readerId: string; externalId: string; customerId: string | null; status: "active" | "canceled"; expiresAt: Date; renews: boolean; at: Date }) {
  // 탈퇴한 회원이면 건너뛰어요 (구독 행이 회원을 가리켜야 해서)
  const [r] = await db.select({ id: schema.readers.id }).from(schema.readers).where(eq(schema.readers.id, c.readerId));
  if (!r) return false;
  // updatedAt에 Creem 쪽 변경 시각을 적고, 그보다 오래된 알림은 덮어쓰지 않아요 (알림은 순서 없이 올 수 있어요)
  const v = { store: WEB_STORE, status: c.status, expiresAt: c.expiresAt, renews: c.renews, externalId: c.externalId, customerId: c.customerId, updatedAt: c.at };
  const rows = await db
    .insert(subscriptions)
    .values({ readerId: c.readerId, ...v })
    .onConflictDoUpdate({ target: subscriptions.readerId, set: v, setWhere: or(ne(subscriptions.store, WEB_STORE), lte(subscriptions.updatedAt, c.at)) })
    .returning({ readerId: subscriptions.readerId });
  return rows.length > 0;
}

/** 웹 구독 번호로 회원 찾기 (알림에 회원 표시가 빠졌을 때) */
export async function readerByWebSubscription(externalId: string): Promise<string | null> {
  const [s] = await db
    .select({ readerId: subscriptions.readerId })
    .from(subscriptions)
    .where(and(eq(subscriptions.store, WEB_STORE), eq(subscriptions.externalId, externalId)));
  return s?.readerId ?? null;
}

/**
 * 웹 결제 환불 반영. keys 가운데 결제 기록이 있는 번호를 찾아요.
 *  - 등불 결제 전액 환불: 그 결제로 넣은 등불을 거둬요 (이미 쓴 만큼은 남은 것만, refundPayment)
 *  - 일부 환불이나 패스 결제: 결제 기록 상태를 바꿔요 (패스 전액 환불은 그 달 보너스 등불도 거두고, 패스는 구독 해지 알림으로 꺼지고, 일부 환불 등불은 운영자가 판단해요)
 * 찾은 결제가 없으면 false예요.
 */
export async function markWebRefund(r: { keys: string[]; status: "refunded" | "partial_refunded" }): Promise<boolean> {
  if (r.keys.length === 0) return false;
  const [pay] = await db
    .select({ id: payments.id, kind: payments.kind, readerId: payments.readerId, storeTransactionId: payments.storeTransactionId })
    .from(payments)
    .where(and(eq(payments.store, WEB_STORE), inArray(payments.storeTransactionId, r.keys)))
    .limit(1);
  if (!pay) return false;
  if (pay.kind === "coin" && r.status === "refunded") {
    await refundPayment(WEB_STORE, pay.storeTransactionId);
    return true;
  }
  await db.transaction(async (tx) => {
    await tx.update(payments).set({ status: r.status, updatedAt: new Date() }).where(eq(payments.id, pay.id));
    // 패스 결제를 전액 환불하면 그 달에 준 보너스 등불도 남은 만큼 거둬요 (준 기록이 있을 때만)
    if (pay.kind !== "pass" || r.status !== "refunded" || !pay.readerId) return;
    const [given] = await tx
      .select({ n: coinTransactions.deltaFree })
      .from(coinTransactions)
      .where(and(eq(coinTransactions.readerId, pay.readerId), eq(coinTransactions.idempotencyKey, `pass:${pay.storeTransactionId}`)));
    if (given) await addBonus(tx, pay.readerId, -given.n, "refund", pay.id, `refund:${pay.id}`);
  });
  return true;
}

/** 웹에서 파는 등불 묶음 (Creem 상품 ID와 달러 가격이 둘 다 있는 판매 중 상품) */
export async function webCoinProducts() {
  const all = await activeProducts();
  return all.filter((p) => p.creemProductId && p.priceUsdCents > 0);
}

/**
 * Creem 등불 결제 완료 → 등불 넣기. 같은 거래는 한 번만 들어가요 (creditPurchase).
 * 상품은 알림의 Creem 상품 ID로 찾아요 (판매를 멈춘 상품이어도 이미 결제됐으면 넣어요).
 * 'unknown_product'면 판매 관리의 Creem 상품 ID 설정이 틀린 거라 운영자가 봐야 해요.
 */
export async function creditWebCoins(o: { readerId: string; creemProductId: string; transactionId: string; orderId: string; currency: string; amountMinor: number; raw: Record<string, unknown> }) {
  const [r] = await db.select({ id: schema.readers.id }).from(schema.readers).where(eq(schema.readers.id, o.readerId));
  if (!r) return { result: "no_reader" as const };
  const [p] = await db.select({ id: coinProducts.id }).from(coinProducts).where(eq(coinProducts.creemProductId, o.creemProductId)).limit(1);
  if (!p) return { result: "unknown_product" as const };
  const res = await creditPurchase({
    readerId: o.readerId,
    productId: p.id,
    store: WEB_STORE,
    storeTransactionId: o.transactionId,
    paid: { currency: o.currency, amountMinor: o.amountMinor },
    raw: { ...o.raw, creemOrderId: o.orderId },
  });
  return { result: res.duplicate ? ("duplicate" as const) : ("ok" as const), credited: res.credited };
}

/** 패스 혜택: 결제한 달마다 주는 선공개용 보너스 등불 (독자 화면 passPerks와 같은 수) */
export const PASS_MONTHLY_COINS = 10;

/**
 * 웹 패스 결제 완료 기록 (결제 내역 화면·법정 보관용)과 이번 달 보너스 등불 지급.
 * 같은 거래는 한 번만 적고 한 번만 줘요. 무료 체험 시작(0원)은 결제가 아니라 여기로 오지 않아서 등불도 첫 결제부터예요.
 */
export async function recordWebPayment(p: { readerId: string; transactionId: string; currency: string; amountMinor: number; amountKrw: number; raw: Record<string, unknown> }) {
  const [r] = await db.select({ id: schema.readers.id }).from(schema.readers).where(eq(schema.readers.id, p.readerId));
  await db.transaction(async (tx) => {
    const ins = await tx
      .insert(payments)
      .values({
        readerId: r ? p.readerId : null,
        kind: "pass",
        productId: "pass_monthly",
        amountKrw: p.amountKrw,
        currency: p.currency,
        amountMinor: p.amountMinor,
        store: WEB_STORE,
        storeTransactionId: p.transactionId,
        status: "paid",
        raw: p.raw,
      })
      .onConflictDoNothing({ target: [payments.store, payments.storeTransactionId] })
      .returning({ id: payments.id });
    if (ins.length && r) await addBonus(tx, p.readerId, PASS_MONTHLY_COINS, "pass", ins[0].id, `pass:${p.transactionId}`);
  });
}

/** 보너스 등불을 더하거나(양수) 남은 만큼만 거둬요(음수). 같은 키는 한 번만 */
async function addBonus(tx: Tx, readerId: string, amount: number, reason: string, refId: string, key: string) {
  const w = await lockWallet(tx, readerId);
  const delta = Math.max(-w.free, amount);
  const ins = await tx
    .insert(coinTransactions)
    .values({ readerId, deltaFree: delta, reason, refId, balanceAfter: w.paid + w.free + delta, idempotencyKey: key })
    .onConflictDoNothing()
    .returning({ id: coinTransactions.id });
  if (ins.length) await tx.update(coinWallets).set({ free: w.free + delta, updatedAt: new Date() }).where(eq(coinWallets.readerId, readerId));
}
