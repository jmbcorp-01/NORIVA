"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { requireOwner } from "@/lib/auth";
import { protectSeriesPanels } from "@/lib/panel-media";
import { setDefaultFreeEpisodes } from "@/lib/sale-defaults";
import { setWebPaySettings } from "@/lib/web-pay-mode";
import { setWebtoonOnReader } from "@/lib/reader-visibility";
import { saveRentalSettings } from "@/lib/rental";
import { packWarning, RENTAL_SIZES, type RentalSize } from "@/lib/rental-packs";
import { usdCents } from "@/lib/usd";
import { PASS_OFFER_KEYS } from "@/lib/web-pass-offer";

const Product = z
  .object({
  coins: z.coerce.number().int().min(1).max(100000),
  bonusCoins: z.coerce.number().int().min(0).max(100000),
  priceKrw: z.coerce.number().int().min(100).max(10_000_000),
  appleProductId: z.string().trim().max(100).regex(/^[\w.]*$/),
  googleProductId: z.string().trim().max(100).regex(/^[a-z0-9_.]*$/),
  creemProductId: z.string().trim().max(100).regex(/^(prod_[A-Za-z0-9]+)?$/),
  priceUsdCents: z.number().int().min(0).max(100_000),
  badge: z.string().trim().max(12),
  sort: z.coerce.number().int().min(0).max(999),
  active: z.boolean(),
  })
  // 웹(Creem) 판매는 상품 ID와 달러 가격이 함께 있어야 해요
  .refine((p) => Boolean(p.creemProductId) === p.priceUsdCents > 0);

function read(fd: FormData) {
  return Product.parse({
    coins: fd.get("coins"),
    bonusCoins: fd.get("bonusCoins") || 0,
    priceKrw: fd.get("priceKrw"),
    appleProductId: String(fd.get("appleProductId") ?? ""),
    googleProductId: String(fd.get("googleProductId") ?? ""),
    creemProductId: String(fd.get("creemProductId") ?? ""),
    priceUsdCents: usdCents(fd.get("priceUsd")),
    badge: String(fd.get("badge") ?? ""),
    sort: fd.get("sort") || 0,
    active: fd.get("active") === "on",
  });
}

function done(msg?: string): never {
  revalidatePath("/studio/store");
  revalidatePath("/coins");
  redirect(msg ? `/studio/store?error=${encodeURIComponent(msg)}` : "/studio/store?saved=1");
}

/** 등불 상품 추가 */
export async function createProduct(fd: FormData) {
  await requireOwner();
  let p;
  try {
    p = read(fd);
  } catch {
    done("입력값을 확인해 주세요 (스토어 상품 ID는 영문·숫자·점·밑줄만, 웹 판매는 Creem 상품 ID(prod_…)와 달러 가격을 함께)");
  }
  await db.insert(schema.coinProducts).values(p);
  done();
}

/** 등불 상품 수정 */
export async function updateProduct(fd: FormData) {
  await requireOwner();
  const id = z.string().uuid().parse(fd.get("id"));
  let p;
  try {
    p = read(fd);
  } catch {
    done("입력값을 확인해 주세요 (스토어 상품 ID는 영문·숫자·점·밑줄만, 웹 판매는 Creem 상품 ID(prod_…)와 달러 가격을 함께)");
  }
  await db.update(schema.coinProducts).set({ ...p, updatedAt: new Date() }).where(eq(schema.coinProducts.id, id));
  done();
}

/** 등불 상품 삭제. 이미 결제된 기록이 있으면 지우지 않고 판매만 멈춰요 (결제 기록 보관 의무). */
export async function deleteProduct(fd: FormData) {
  await requireOwner();
  const id = z.string().uuid().parse(fd.get("id"));
  const [used] = await db.select({ id: schema.payments.id }).from(schema.payments).where(eq(schema.payments.productId, id)).limit(1);
  if (used) {
    await db.update(schema.coinProducts).set({ active: false, updatedAt: new Date() }).where(eq(schema.coinProducts.id, id));
    done("결제 기록이 있는 상품이라 지우지 않고 판매를 멈췄어요");
  }
  await db.delete(schema.coinProducts).where(eq(schema.coinProducts.id, id));
  done();
}

/**
 * 새 작품 기본 무료 회차 (웹툰·웹소설). '지금 작품에도 적용'을 켜면 그 형식의 작품(샘플 빼고) 무료 회차도 한꺼번에 바꿔요.
 * 예고편 끝 화면은 다음에 영상을 다시 만들 때 바뀐 값으로 나와요 (홍보 영상 화면에 안내가 떠요).
 */
export async function updateSaleDefaults(fd: FormData) {
  await requireOwner();
  const v = z
    .object({ webtoon: z.coerce.number().int().min(0).max(999), novel: z.coerce.number().int().min(0).max(999), applyAll: z.boolean() })
    .parse({ webtoon: fd.get("freeWebtoon"), novel: fd.get("freeNovel"), applyAll: fd.get("applyAll") === "on" });
  await setDefaultFreeEpisodes(v);
  if (v.applyAll) {
    for (const format of ["webtoon", "novel"] as const) {
      await db
        .update(schema.series)
        .set({ freeEpisodes: v[format], updatedAt: new Date() })
        .where(and(eq(schema.series.format, format), eq(schema.series.isDummy, false)));
    }
  }
  done();
}

/** 대여권 가격(등불)과 어느 작품에 쓸지 */
export async function updateRental(fd: FormData) {
  await requireOwner();
  const price = z.coerce.number().int().min(1).max(10000);
  const parsed = RENTAL_SIZES.map((n) => [n, price.safeParse(fd.get(`price${n}`))] as const);
  if (parsed.some(([, p]) => !p.success)) done("대여권 가격은 등불 1~10,000개 사이로 적어 주세요");
  const prices = Object.fromEntries(parsed.map(([n, p]) => [n, p.data!])) as Record<RentalSize, number>;
  const warn = packWarning(RENTAL_SIZES.map((size) => ({ size, price: prices[size] })));
  if (warn) done(warn);
  await saveRentalSettings(prices, fd.get("forNew") === "on");
  if (fd.get("applyAll") === "on") await db.update(schema.series).set({ rental: true, updatedAt: new Date() }).where(eq(schema.series.isDummy, false));
  revalidatePath("/", "layout");
  done();
}

/** 웹 결제 방식: Creem 패스 판매 또는 '앱에서 등불 충전' 안내, 그리고 안내에 붙일 스토어 주소 */
export async function updateWebPay(fd: FormData) {
  await requireOwner();
  const v = z
    .object({ mode: z.enum(["creem", "app"]), iosUrl: z.string().trim().max(300), androidUrl: z.string().trim().max(300) })
    .parse({ mode: fd.get("mode"), iosUrl: String(fd.get("iosUrl") ?? ""), androidUrl: String(fd.get("androidUrl") ?? "") });
  await setWebPaySettings(v);
  // 웹 패스 예비 값 (Creem에서 가격·체험을 못 읽을 때만 화면에 써요)
  const cents = usdCents(fd.get("passUsd"));
  const days = Number.parseInt(String(fd.get("passTrialDays") ?? ""), 10);
  const extra: [string, string][] = [];
  if (cents > 0) extra.push([PASS_OFFER_KEYS.usd, (cents / 100).toFixed(2)]);
  if (Number.isFinite(days) && days >= 0 && days <= 90) extra.push([PASS_OFFER_KEYS.trialDays, String(days)]);
  for (const [key, value] of extra) {
    await db
      .insert(schema.studioSettings)
      .values({ key, value })
      .onConflictDoUpdate({ target: schema.studioSettings.key, set: { value, updatedAt: new Date() } });
  }
  revalidatePath("/", "layout");
  done();
}

/** 독자 화면에 웹툰 보이기 (탭·목록·작품 주소). 스튜디오 제작은 상관없이 계속 돼요 */
export async function updateReaderWebtoon(fd: FormData) {
  await requireOwner();
  await setWebtoonOnReader(fd.get("on") === "1");
  revalidatePath("/", "layout");
  done();
}

/** 작품 판매 설정: 유료 여부, 처음 몇 화 무료, 기다무 */
export async function updateSeriesSale(fd: FormData) {
  await requireOwner();
  const id = z.string().uuid().parse(fd.get("id"));
  const v = z
    .object({
      paid: z.boolean(),
      freeEpisodes: z.coerce.number().int().min(0).max(999),
      waitFree: z.boolean(),
      rental: z.boolean(),
      priceCoins: z.coerce.number().int().min(0).max(100),
      earlyPrice: z.coerce.number().int().min(0).max(100),
      waitFreeExclude: z.coerce.number().int().min(0).max(100),
    })
    .parse({
      paid: fd.get("paid") === "on",
      freeEpisodes: fd.get("freeEpisodes"),
      waitFree: fd.get("waitFree") === "on",
      rental: fd.get("rental") === "on",
      priceCoins: fd.get("priceCoins"),
      earlyPrice: fd.get("earlyPrice") ?? 5,
      waitFreeExclude: fd.get("waitFreeExclude") ?? 3,
    });
  await db.transaction(async (tx) => {
    await tx.update(schema.series).set({ paid: v.paid, freeEpisodes: v.freeEpisodes, waitFree: v.waitFree, rental: v.rental, earlyPrice: v.earlyPrice, waitFreeExclude: v.waitFreeExclude, updatedAt: new Date() }).where(eq(schema.series.id, id));
    await tx.update(schema.episodes).set({ priceCoins: v.priceCoins }).where(eq(schema.episodes.seriesId, id));
  });
  // 그림 보호는 웹툰만 (웹소설 공개본은 글이라 서버가 잠금을 확인한 뒤에만 보내요)
  if (v.paid) await protectSeriesPanels(id);
  done();
}
