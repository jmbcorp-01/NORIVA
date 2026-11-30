import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db, schema } from "@/db";
import { rateLimit } from "@/lib/rate-limit";
import { PUSH_COOKIE } from "@/lib/push-policy";
import { currentReader } from "@/lib/reader-auth";


const Body = z.object({ token: z.string().min(20).max(4096), platform: z.enum(["ios", "android"]) });

/** 앱이 푸시 토큰을 알려 주는 주소. 같은 기기를 다른 계정으로 쓰면 마지막 계정으로 옮겨요. */
export async function POST(req: Request) {
  const reader = await currentReader();
  if (!reader) return NextResponse.json({ error: "login" }, { status: 401 });
  if (!(await rateLimit(`push:${reader.id}`, 20, 60))) return NextResponse.json({ error: "too_many" }, { status: 429 });
  const b = Body.safeParse(await req.json().catch(() => null));
  if (!b.success) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  await db
    .insert(schema.pushDevices)
    .values({ token: b.data.token, readerId: reader.id, platform: b.data.platform })
    .onConflictDoUpdate({ target: schema.pushDevices.token, set: { readerId: reader.id, platform: b.data.platform, updatedAt: new Date() } });
  // 로그아웃할 때 이 기기만 지우려고 기억해 둬요
  (await cookies()).set(PUSH_COOKIE, b.data.token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 365 });
  return NextResponse.json({ ok: true });
}
