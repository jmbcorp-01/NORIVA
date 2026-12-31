"use server";

import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireOwner } from "@/lib/auth";
import { audit, grantCoins, restrictMember } from "@/lib/members";
import { PayError, reconcileWebPayment, refundWebPayment } from "@/lib/web-pay";
import { cancelTicketPurchase } from "@/lib/rental";
import { TossError } from "@/lib/toss";

const uuid = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "");
  return /^[0-9a-f-]{36}$/i.test(s) ? s : null;
};

function back(id: string, q: Record<string, string>): never {
  revalidatePath(`/studio/members/${id}`);
  redirect(`/studio/members/${id}?${new URLSearchParams(q)}`);
}

/** 웹 결제 환불: 환불 규정대로 계산한 금액만큼 토스에서 취소하고 등불을 회수해요 */
export async function refundAction(fd: FormData) {
  const owner = await requireOwner();
  const id = uuid(fd.get("readerId"));
  const paymentId = uuid(fd.get("paymentId"));
  if (!id || !paymentId) redirect("/studio/members");
  const ourFault = fd.get("ourFault") === "1";
  const reason = String(fd.get("reason") ?? "").trim() || (ourFault ? "회사 사정으로 인한 환불" : "고객 요청 환불");
  try {
    const q = await refundWebPayment(paymentId, { ourFault, reason });
    if (q.ok) await audit(owner.email, "refund", paymentId, { readerId: id, amountKrw: q.amountKrw, feeKrw: q.feeKrw, ourFault, reason });
    back(id, { done: q.ok ? `${q.amountKrw.toLocaleString("ko-KR")}원을 환불했어요.` : "환불했어요." });
  } catch (e) {
    if (e instanceof PayError || e instanceof TossError) back(id, { error: `환불하지 못했어요: ${e.message}` });
    throw e;
  }
}

/** 보너스 등불 지급·회수 */
export async function grantAction(fd: FormData) {
  const owner = await requireOwner();
  const id = uuid(fd.get("readerId"));
  if (!id) redirect("/studio/members");
  const amount = Number(fd.get("amount"));
  const note = String(fd.get("note") ?? "").trim();
  const key = uuid(fd.get("key")) ?? randomUUID();
  if (!Number.isInteger(amount) || amount === 0 || Math.abs(amount) > 10000 || !note) back(id, { error: "등불 수(1~10,000, 회수는 음수)와 사유를 넣어 주세요." });
  const delta = await grantCoins(id, amount, note, key);
  await audit(owner.email, "grant_coins", id, { amount: delta, note });
  back(id, { done: delta ? `보너스 등불 ${delta > 0 ? "+" : ""}${delta}개를 반영했어요.` : "이미 처리한 요청이에요." });
}

/** 대여권 구매 취소: 대여권을 거두고 쓴 등불을 돌려줘요 */
export async function cancelTicketsAction(fd: FormData) {
  const owner = await requireOwner();
  const id = uuid(fd.get("readerId"));
  const purchase = uuid(fd.get("purchaseId"));
  if (!id || !purchase) redirect("/studio/members");
  const ok = await cancelTicketPurchase(id, purchase);
  if (ok) await audit(owner.email, "cancel_tickets", id, { purchase });
  back(id, ok ? { done: "대여권 구매를 취소하고 등불을 돌려줬어요." } : { error: "취소하지 못했어요. 대여권을 이미 썼거나 취소한 구매예요." });
}

/** 이용 제한·해제 */
export async function restrictAction(fd: FormData) {
  const owner = await requireOwner();
  const id = uuid(fd.get("readerId"));
  if (!id) redirect("/studio/members");
  const v = String(fd.get("days") ?? "");
  const days = v === "forever" ? null : Number(v);
  const reason = String(fd.get("reason") ?? "").trim();
  if (days !== null && (!Number.isInteger(days) || days < 0 || days > 3650)) back(id, { error: "기간을 골라 주세요." });
  if (days !== 0 && !reason) back(id, { error: "제한 사유를 적어 주세요. 회원에게 알릴 때 써요." });
  const until = await restrictMember(id, days, reason);
  await audit(owner.email, until ? "restrict" : "lift_restriction", id, { days, reason });
  back(id, { done: until ? "이용을 제한했어요. 로그인도 모두 끊었어요." : "제한을 풀었어요." });
}

/** 승인 중에 멈춘 웹 결제를 토스에 다시 물어서 정리해요 */
export async function reconcileAction(fd: FormData) {
  const owner = await requireOwner();
  const key = String(fd.get("paymentKey") ?? "");
  if (!key || key.length > 200) redirect("/studio/members");
  let result = "";
  try {
    result = await reconcileWebPayment(key);
  } catch (e) {
    result = e instanceof Error ? e.message : String(e);
  }
  await audit(owner.email, "reconcile", key, { result });
  revalidatePath("/studio/members");
  redirect(`/studio/members?done=${encodeURIComponent(`다시 확인: ${result}`)}`);
}
