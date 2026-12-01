/**
 * 운영 비밀 값 묶음(APP_SECRETS, AWS Secrets Manager의 JSON 전체)을 환경 변수로 펼쳐요.
 * 키를 하나씩 ECS에 연결하면 비밀 값에 그 키가 없을 때 서버가 아예 켜지지 않아서,
 * 새로 생기는 선택 설정(토스 키, 고객센터 이메일 등)은 이렇게 묶음으로 받아요. 이미 있는 환경 변수는 덮어쓰지 않아요.
 */
export function applyAppSecrets(env: Record<string, string | undefined> = process.env): number {
  const raw = env.APP_SECRETS;
  if (!raw) return 0;
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    console.error("APP_SECRETS is not JSON");
    return 0;
  }
  if (!obj || typeof obj !== "object") return 0;
  let n = 0;
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(k) || typeof v !== "string" || v === "" || env[k]) continue;
    env[k] = v;
    n++;
  }
  return n;
}
