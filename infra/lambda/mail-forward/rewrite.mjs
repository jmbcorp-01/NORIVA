/**
 * 받은 메일을 그대로 다른 주소로 다시 보내면 보낸 사람 도메인의 서명(SPF/DKIM) 때문에 거절되거나 스팸이 돼요.
 * 그래서 보낸 사람을 우리 주소(support@...)로 바꾸고, 원래 보낸 사람은 '답장 받을 주소(Reply-To)'로 남겨요.
 * Gmail에서 '답장'을 누르면 원래 보낸 사람에게 가요.
 */
const DROP = /^(return-path|sender|message-id|dkim-signature|reply-to|from|x-ses-[a-z-]*|x-amz-[a-z-]*):/i;

function splitHeaders(raw) {
  const i = raw.search(/\r?\n\r?\n/);
  if (i < 0) return { head: raw, body: "", sep: "\r\n\r\n" };
  const m = raw.slice(i).match(/^\r?\n\r?\n/)[0];
  return { head: raw.slice(0, i), body: raw.slice(i + m.length), sep: m };
}

/** 이어지는 줄(공백으로 시작)을 앞 줄에 붙여서 헤더 하나를 한 항목으로 */
function headerList(head) {
  const out = [];
  for (const line of head.split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && out.length) out[out.length - 1] += `\r\n${line}`;
    else out.push(line);
  }
  return out;
}

function value(headers, name) {
  const h = headers.find((x) => x.toLowerCase().startsWith(`${name.toLowerCase()}:`));
  return h ? h.slice(name.length + 1).replace(/\r\n[ \t]+/g, " ").trim() : null;
}

/** "홍길동 <a@b.com>" → 표시 이름만 (없으면 주소) */
function displayName(from) {
  const m = from.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>/);
  const name = m ? m[1].trim() || m[2].trim() : from.trim();
  return name.replace(/["\\\r\n]/g, "").slice(0, 80);
}

export function rewrite(raw, { forwardFrom }) {
  const { head, body, sep } = splitHeaders(raw);
  const headers = headerList(head);
  const from = value(headers, "From") ?? "";
  const replyTo = value(headers, "Reply-To") ?? from;
  const kept = headers.filter((h) => !DROP.test(h));
  const name = from ? displayName(from) : "";
  const label = name ? `${name} (via ${forwardFrom.split("@")[0]})` : forwardFrom;
  // 메일 원문은 바이트 그대로(latin1) 다뤄요. 이름에 한글 같은 글자가 날것으로 있으면 RFC 2047로 감싸고,
  // 이미 감싼 이름(=?UTF-8?B?...?=)은 따옴표 없이 그대로 둬요 (따옴표 안에서는 풀리지 않아요)
  const encoded = !/^[\x20-\x7e]*$/.test(label)
    ? `=?UTF-8?B?${Buffer.from(label, "latin1").toString("base64")}?=`
    : label.includes("=?")
      ? label.replace(/[()]/g, "")
      : `"${label}"`;
  kept.unshift(`From: ${encoded} <${forwardFrom}>`);
  if (replyTo) kept.push(`Reply-To: ${replyTo}`);
  return kept.join("\r\n") + sep + body;
}
