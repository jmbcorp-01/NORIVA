import "server-only";
import { and, desc, eq, lte } from "drizzle-orm";
import { db, schema } from "@/db";

const { notices, reports } = schema;
export const NOTICE_KINDS = ["notice", "maintenance", "policy", "event"] as const;
export const REPORT_KINDS = ["episode_error", "illegal_share", "harmful", "other"] as const;

/** 독자에게 보이는 공지 (고정 먼저, 최신순) */
export async function publishedNotices(limit = 50) {
  return db.select().from(notices).where(lte(notices.publishAt, new Date())).orderBy(desc(notices.pinned), desc(notices.publishAt)).limit(limit);
}

export async function publishedNotice(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [n] = await db.select().from(notices).where(and(eq(notices.id, id), lte(notices.publishAt, new Date())));
  return n ?? null;
}

export async function allNotices() {
  return db.select().from(notices).orderBy(desc(notices.publishAt)).limit(200);
}

export async function createReport(r: { readerId: string | null; kind: string; target: string; body: string; contact: string }) {
  await db.insert(reports).values(r);
}

export async function listReports(status: "open" | "done") {
  return db.select().from(reports).where(eq(reports.status, status)).orderBy(desc(reports.createdAt)).limit(200);
}
