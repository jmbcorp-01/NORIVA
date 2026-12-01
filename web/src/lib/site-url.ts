/** 서비스 주소 (APP_URL). 끝의 / 는 빼요. */
export function siteUrl(): string {
  return (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
}
