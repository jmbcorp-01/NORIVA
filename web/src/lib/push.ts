import "server-only";
import { inArray, sql } from "drizzle-orm";
import { importPKCS8, SignJWT } from "jose";
import { db } from "@/db";
import { notifications, pushDevices } from "@/db/schema";
import { pushDecision, pushText } from "./push-policy";

/**
 * 앱 푸시 (Firebase Cloud Messaging HTTP v1). iOS·Android 모두 FCM으로 보내요.
 * 설정: FCM_SERVICE_ACCOUNT (Firebase 서비스 계정 JSON, AWS Secrets Manager).
 * 알림함(notifications)에 쌓인 알림을 1분마다 훑어서 보내요. 여러 서버가 같이 돌아도 한 알림은 한 서버만 잡아요.
 */
export function pushConfigured() {
  return Boolean(process.env.FCM_SERVICE_ACCOUNT) || Boolean(fakeBase());
}

/** 시험용 가짜 FCM 주소 (운영에서는 무시) */
function fakeBase() {
  return process.env.NODE_ENV !== "production" ? process.env.FCM_API_BASE : undefined;
}

type Account = { project_id: string; client_email: string; private_key: string };
let cached: { token: string; until: number } | null = null;

async function accessToken(sa: Account): Promise<string> {
  if (cached && cached.until > Date.now() + 60_000) return cached.token;
  const key = await importPKCS8(sa.private_key, "RS256");
  const assertion = await new SignJWT({ scope: "https://www.googleapis.com/auth/firebase.messaging" })
    .setProtectedHeader({ alg: "RS256", typ: "JWT" })
    .setIssuer(sa.client_email)
    .setAudience("https://oauth2.googleapis.com/token")
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(key);
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
  });
  if (!res.ok) throw new Error(`FCM 인증 실패 (${res.status})`);
  const j = (await res.json()) as { access_token: string; expires_in: number };
  cached = { token: j.access_token, until: Date.now() + j.expires_in * 1000 };
  return j.access_token;
}

/** 한 기기에 보내요. 지워진 앱·만료된 토큰이면 "gone" */
export async function sendPush(token: string, msg: { title: string; body: string; href: string }): Promise<"ok" | "gone" | "error"> {
  const fake = fakeBase();
  let url: string;
  let auth: string;
  if (fake) {
    url = `${fake}/messages:send`;
    auth = "Bearer test";
  } else {
    const sa = JSON.parse(process.env.FCM_SERVICE_ACCOUNT!) as Account;
    url = `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`;
    auth = `Bearer ${await accessToken(sa)}`;
  }
  const res = await fetch(url, {
    method: "POST",
    headers: { authorization: auth, "content-type": "application/json" },
    body: JSON.stringify({
      message: {
        token,
        notification: { title: msg.title, body: msg.body },
        data: { href: msg.href },
        android: { priority: "normal" },
        apns: { payload: { aps: { sound: "default" } } },
      },
    }),
  });
  if (res.ok) return "ok";
  const text = await res.text();
  if (res.status === 404 || /UNREGISTERED|registration-token-not-registered/.test(text)) return "gone";
  console.error("push send failed", res.status, text.slice(0, 200));
  return "error";
}

type Row = { id: string; reader_id: string; kind: string; title: string; body: string; href: string; marketing_agreed_at: Date | null; night_push_agreed_at: Date | null };

/**
 * 보낼 알림을 잡아서 보내요. 기기가 있는 독자의 최근 12시간 알림만 봐요 (밤에 미룬 알림은 아침 8시에 나가요).
 * 보낸 것과 보내지 않기로 한 것은 pushed_at을 채워 다시 보내지 않아요.
 */
export async function sweepPush(now = new Date()): Promise<{ sent: number; held: number; skipped: number }> {
  const out = { sent: 0, held: 0, skipped: 0 };
  const toSend: Row[] = [];
  await db.transaction(async (tx) => {
    const rows = await tx
      .execute<Row>(
        sql`select n.id, n.reader_id, n.kind, n.title, n.body, n.href, r.marketing_agreed_at, r.night_push_agreed_at
            from notifications n join readers r on r.id = n.reader_id
            where n.pushed_at is null and n.created_at <= now() and n.created_at > now() - interval '12 hours'
              and exists (select 1 from push_devices d where d.reader_id = n.reader_id)
            order by n.created_at limit 200
            for update of n skip locked`,
      )
      .then((r) => r.rows);
    const done: string[] = [];
    for (const r of rows) {
      const d = pushDecision(r.kind, { marketingAgreedAt: r.marketing_agreed_at, nightPushAgreedAt: r.night_push_agreed_at }, now);
      if (d === "hold") out.held++;
      else {
        done.push(r.id);
        if (d === "send") toSend.push(r);
        else out.skipped++;
      }
    }
    if (done.length) await tx.update(notifications).set({ pushedAt: now }).where(inArray(notifications.id, done));
  });
  if (toSend.length === 0) return out;
  const devices = await db.select().from(pushDevices).where(inArray(pushDevices.readerId, [...new Set(toSend.map((r) => r.reader_id))]));
  const gone: string[] = [];
  for (const r of toSend) {
    const text = pushText(r.kind, r.title, r.body);
    for (const d of devices.filter((x) => x.readerId === r.reader_id)) {
      const res = await sendPush(d.token, { ...text, href: r.href || "/notifications" });
      if (res === "ok") out.sent++;
      if (res === "gone") gone.push(d.token);
    }
  }
  if (gone.length) await db.delete(pushDevices).where(inArray(pushDevices.token, gone));
  return out;
}

/** 웹 서버가 켜질 때 한 번 (instrumentation.ts) */
export function startPushLoop() {
  if (!pushConfigured()) return;
  const every = Number(process.env.PUSH_SWEEP_MS) || 60_000;
  let busy = false;
  const t = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await sweepPush();
    } catch (e) {
      console.error("push sweep failed", e);
    } finally {
      busy = false;
    }
  }, every);
  t.unref?.();
}
