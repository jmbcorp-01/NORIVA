/**
 * 앱 푸시를 보낼지 정하는 규칙 (정보통신망법 제50조).
 *  - 광고성 알림(event): 광고성 정보 수신 동의가 있어야 하고, 제목 앞에 (광고), 끝에 수신 거부 방법을 붙여요.
 *  - 밤 9시~아침 8시(한국 시간): 야간 수신 동의가 없으면 아침 8시까지 미뤄요. 정보성 알림(새 회차 등)도 밤에는 조용히 미뤄요.
 */
export type PushKind = "new_episode" | "wait_free" | "notice" | "event" | string;
export type PushReader = { marketingAgreedAt: Date | null; nightPushAgreedAt: Date | null };
export type PushDecision = "send" | "hold" | "skip";

export function isNightKst(now: Date): boolean {
  const h = (now.getUTCHours() + 9) % 24;
  return h >= 21 || h < 8;
}

export function pushDecision(kind: PushKind, r: PushReader, now: Date): PushDecision {
  const ad = kind === "event";
  if (ad && !r.marketingAgreedAt) return "skip";
  if (isNightKst(now) && !r.nightPushAgreedAt) return "hold";
  return "send";
}

export function pushText(kind: PushKind, title: string, body: string): { title: string; body: string } {
  if (kind !== "event") return { title, body };
  return { title: `(광고) ${title}`, body: `${body}\n수신 거부: 내 정보 > 알림 설정`.trim() };
}

/** 이 기기의 푸시 토큰을 기억하는 쿠키 (로그아웃 때 이 기기만 지워요) */
export const PUSH_COOKIE = "noriva_push";
