/** 서비스 주소 (APP_URL). 끝의 / 는 빼요. */
export function siteUrl(): string {
  return (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
}

/**
 * 되돌려 보낼 주소의 기준. 서버 안에서 본 요청 주소(req.url)는 http://0.0.0.0:3000 같은 내부 주소라서,
 * 서비스 주소(APP_URL)가 있으면 그걸 써요. 없으면(내 컴퓨터 개발) 요청 주소를 그대로 써요.
 */
export function redirectBase(reqUrl: string): string {
  return process.env.APP_URL ? `${siteUrl()}/` : reqUrl;
}
