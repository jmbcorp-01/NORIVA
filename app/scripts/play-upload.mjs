/**
 * Google Play에 .aab를 올리고 시험 트랙(기본 internal)에 내보내요. 외부 패키지 없이 Play Developer API를 직접 불러요.
 *   node scripts/play-upload.mjs <서비스계정.json> <패키지> <app.aab> <트랙> <릴리스 이름>
 * 아직 한 번도 출시하지 않은 앱은 구글이 '초안'만 받아서, 그때는 초안으로 올리고 콘솔에서 출시 버튼을 누르게 안내해요.
 */
import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";

const [saPath, pkg, aab, track = "internal", name = ""] = process.argv.slice(2);
const sa = JSON.parse(readFileSync(saPath, "utf8"));
const API = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${pkg}`;
const b64 = (o) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");

async function token() {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/androidpublisher", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 })}`;
  const sig = createSign("RSA-SHA256").update(body).sign(sa.private_key).toString("base64url");
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${body}.${sig}` }),
  });
  if (!r.ok) throw new Error(`구글 인증 실패 (${r.status}): ${await r.text()}`);
  return (await r.json()).access_token;
}

async function call(t, method, url, body, type = "application/json") {
  const r = await fetch(url, { method, headers: { authorization: `Bearer ${t}`, "content-type": type }, body: body && type === "application/json" ? JSON.stringify(body) : body });
  const text = await r.text();
  if (!r.ok) throw Object.assign(new Error(`${method} ${url.replace(API, "")} 실패 (${r.status}): ${text}`), { text });
  return text ? JSON.parse(text) : {};
}

async function release(t, status) {
  const edit = await call(t, "POST", `${API}/edits`, {});
  const up = await call(t, "POST", `https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/${pkg}/edits/${edit.id}/bundles?uploadType=media`, readFileSync(aab), "application/octet-stream");
  await call(t, "PUT", `${API}/edits/${edit.id}/tracks/${track}`, { track, releases: [{ name, versionCodes: [String(up.versionCode)], status }] });
  await call(t, "POST", `${API}/edits/${edit.id}:commit`);
  return up.versionCode;
}

const t = await token();
try {
  const vc = await release(t, "completed");
  console.log(`Google Play ${track} 트랙에 올렸어요 (버전 코드 ${vc}). 시험자에게 곧 보여요.`);
} catch (e) {
  if (!/draft/i.test(e.text ?? "")) throw e;
  const vc = await release(t, "draft");
  console.log(`아직 출시 전인 앱이라 ${track} 트랙에 '초안'으로 올렸어요 (버전 코드 ${vc}). Play Console에서 출시 검토 → 출시를 눌러 주세요.`);
}
