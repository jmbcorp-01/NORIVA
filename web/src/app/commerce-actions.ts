"use server";

import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { cancelPass, CommerceError, creditPurchase, startTestPass, testPaymentsEnabled } from "@/lib/commerce";
import { rateLimit } from "@/lib/rate-limit";
import { isAppRequest } from "@/lib/app-shell";
import { createCheckout } from "@/lib/creem";
import { currentReader } from "@/lib/reader-auth";
import { siteUrl } from "@/lib/site-url";
import { tossConfigured } from "@/lib/toss";
import { startWebOrder } from "@/lib/web-pay";
import { webPaySettings } from "@/lib/web-pay-mode";

function safeBack(v: FormDataEntryValue | null, fallback: string) {
  const s = String(v ?? "");
  return s.startsWith("/") && !s.startsWith("//") && !s.startsWith("/studio") ? s : fallback;
}

/**
 * 시험 결제로 등불 충전 (스토어 결제를 붙이기 전 흐름 확인용).
 * 앱에서는 이 자리에서 스토어 결제 창을 띄우고, 결제가 끝나면 /api/iap/verify가 등불을 넣어요.
 */
export async function testChargeAction(formData: FormData) {
  const next = safeBack(formData.get("next"), "/coins");
  const r = await currentReader();
  if (!r) redirect(`/login?next=${encodeURIComponent("/coins")}`);
  if (!testPaymentsEnabled()) redirect("/coins?error=disabled");
  if (!(await rateLimit(`charge:${r.id}`, 10, 60))) redirect("/coins?error=too_many");
  const productId = String(formData.get("productId") ?? "");
  if (!/^[0-9a-f-]{36}$/.test(productId)) redirect("/coins");
  try {
    const res = await creditPurchase({ readerId: r.id, productId, store: "test", storeTransactionId: `test-${randomUUID()}` });
    revalidatePath("/", "layout");
    redirect(next === "/coins" ? `/coins?charged=${res.credited}` : next);
  } catch (e) {
    if (e instanceof CommerceError) redirect(`/coins?error=${e.code}`);
    throw e;
  }
}

/** 웹 등불 충전: 주문을 만들고 결제 화면으로 가요. 앱 안에서는 웹 결제를 쓰지 않아요. */
export async function startWebPayAction(formData: FormData) {
  const next = safeBack(formData.get("next"), "/coins");
  const r = await currentReader();
  if (!r) redirect(`/login?next=${encodeURIComponent("/coins")}`);
  if (!tossConfigured() || (await isAppRequest())) redirect("/coins?error=disabled");
  if (!(await rateLimit(`order:${r.id}`, 10, 60))) redirect("/coins?error=too_many");
  const productId = String(formData.get("productId") ?? "");
  if (!/^[0-9a-f-]{36}$/.test(productId)) redirect("/coins");
  let orderId: string;
  try {
    orderId = (await startWebOrder(r.id, productId)).id;
  } catch (e) {
    if (e instanceof CommerceError) redirect(`/coins?error=${e.code}`);
    throw e;
  }
  redirect(`/coins/checkout/${orderId}?next=${encodeURIComponent(next)}`);
}

export async function startPassAction() {
  const r = await currentReader();
  if (!r) redirect(`/login?next=${encodeURIComponent("/pass")}`);
  try {
    await startTestPass(r.id);
  } catch (e) {
    if (e instanceof CommerceError) redirect(`/pass?error=${e.code}`);
    throw e;
  }
  revalidatePath("/", "layout");
  redirect("/pass");
}

/** 웹 패스 결제 시작: Creem 결제 창을 만들고 그 주소로 보내요. 결과는 Creem 알림으로만 패스를 켜요 */
export async function startWebPassAction() {
  const r = await currentReader();
  if (!r) redirect(`/login?next=${encodeURIComponent("/pass")}`);
  // 판매 관리에서 웹 결제를 '앱으로 안내'로 두면 Creem 결제 창을 열지 않아요
  if ((await isAppRequest()) || (await webPaySettings()).mode !== "creem") redirect("/pass");
  if (!(await rateLimit(`pass-checkout:${r.id}`, 10, 60))) redirect("/pass?error=too_many");
  let url: string | null = null;
  try {
    url = await createCheckout({ readerId: r.id, email: r.email, successUrl: `${siteUrl()}/pass?paid=1` });
  } catch (e) {
    console.error("pass checkout failed", e instanceof Error ? e.message : e);
  }
  redirect(url ?? "/pass?error=checkout_failed");
}

export async function cancelPassAction() {
  const r = await currentReader();
  if (!r) redirect("/login?next=/pass");
  if (!(await rateLimit(`pass-cancel:${r.id}`, 5, 60))) redirect("/pass?error=too_many");
  let failed = false;
  try {
    await cancelPass(r.id);
  } catch (e) {
    if (e instanceof CommerceError) redirect(`/pass?error=${e.code}`);
    console.error("pass cancel failed", e instanceof Error ? e.message : e);
    failed = true;
  }
  revalidatePath("/", "layout");
  redirect(failed ? "/pass?error=cancel_failed" : "/pass");
}
