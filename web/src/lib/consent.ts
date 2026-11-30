/**
 * 가입 동의. 처음 가입할 때 한 번 받고, 동의한 시각과 약관 버전을 남겨요.
 * 약관 문구를 크게 바꿔 다시 동의를 받아야 하면 TERMS_VERSION을 올려요 (이미 동의한 회원은 다음 로그인 때 다시 물어요).
 */
export const TERMS_VERSION = "2026-12-01";

export type ConsentKind = "age14" | "terms" | "privacy" | "marketing" | "night_push";
export const REQUIRED: ConsentKind[] = ["age14", "terms", "privacy"];

export type ConsentChoice = { age14: boolean; terms: boolean; privacy: boolean; marketing: boolean; nightPush: boolean };

/** 체크박스 값을 읽어요. 야간 알림은 광고성 정보 수신에 동의한 경우에만 의미가 있어서 함께 꺼요. */
export function parseConsent(get: (name: string) => unknown): { ok: true; choice: ConsentChoice } | { ok: false; missing: ConsentKind[] } {
  const on = (n: string) => get(n) === "on" || get(n) === "1";
  const choice: ConsentChoice = { age14: on("age14"), terms: on("terms"), privacy: on("privacy"), marketing: on("marketing"), nightPush: false };
  choice.nightPush = choice.marketing && on("nightPush");
  const missing = REQUIRED.filter((k) => !choice[k as "age14" | "terms" | "privacy"]);
  return missing.length ? { ok: false, missing } : { ok: true, choice };
}

/** 동의 기록으로 남길 줄 (필수 3개는 항상 동의, 선택 2개는 고른 대로) */
export function consentRows(choice: ConsentChoice): { kind: ConsentKind; agreed: boolean }[] {
  return [
    { kind: "age14", agreed: choice.age14 },
    { kind: "terms", agreed: choice.terms },
    { kind: "privacy", agreed: choice.privacy },
    { kind: "marketing", agreed: choice.marketing },
    { kind: "night_push", agreed: choice.nightPush },
  ];
}

/** 이 회원에게 가입 동의를 (다시) 받아야 하나요? */
export function needsConsent(r: { termsVersion: string | null; termsAgreedAt: Date | null }): boolean {
  return !r.termsAgreedAt || r.termsVersion !== TERMS_VERSION;
}
