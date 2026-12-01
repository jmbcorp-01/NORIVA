"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireOwner } from "@/lib/auth";
import { audit } from "@/lib/members";
import { NOTICE_KINDS } from "@/lib/notices";

const uuid = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "");
  return /^[0-9a-f-]{36}$/i.test(s) ? s : null;
};

/** 공지 쓰기·고치기. 공개 시각을 비우면 바로 공개돼요. */
export async function saveNotice(fd: FormData) {
  const owner = await requireOwner();
  const id = uuid(fd.get("id"));
  const title = String(fd.get("title") ?? "").trim().slice(0, 120);
  const body = String(fd.get("body") ?? "").trim().slice(0, 10000);
  const k = String(fd.get("kind") ?? "notice");
  const kind = (NOTICE_KINDS as readonly string[]).includes(k) ? k : "notice";
  const at = String(fd.get("publishAt") ?? "");
  // 화면의 날짜·시간 칸은 한국 시간이에요
  const publishAt = at ? new Date(`${at}:00+09:00`) : new Date();
  if (!title || Number.isNaN(publishAt.getTime())) redirect("/studio/notices?error=1");
  const v = { title, body, kind, pinned: fd.get("pinned") === "on", publishAt, updatedAt: new Date() };
  if (id) await db.update(schema.notices).set(v).where(eq(schema.notices.id, id));
  else await db.insert(schema.notices).values(v);
  await audit(owner.email, "notice", id ?? "new", { title });
  revalidatePath("/notices");
  redirect("/studio/notices?saved=1");
}

export async function deleteNotice(fd: FormData) {
  const owner = await requireOwner();
  const id = uuid(fd.get("id"));
  if (id) {
    await db.delete(schema.notices).where(eq(schema.notices.id, id));
    await audit(owner.email, "notice_delete", id);
  }
  revalidatePath("/notices");
  redirect("/studio/notices?saved=1");
}

/** 신고 처리 완료 (메모 남기기) */
export async function closeReport(fd: FormData) {
  const owner = await requireOwner();
  const id = uuid(fd.get("id"));
  if (id) {
    const note = String(fd.get("note") ?? "").trim().slice(0, 1000);
    await db.update(schema.reports).set({ status: "done", note, handledAt: new Date(), updatedAt: new Date() }).where(eq(schema.reports.id, id));
    await audit(owner.email, "report_done", id, { note });
  }
  revalidatePath("/studio/reports");
  redirect("/studio/reports?saved=1");
}
