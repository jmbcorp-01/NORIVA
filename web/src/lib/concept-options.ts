/**
 * ① 장르·소재 결과(기획안 3개가 든 마크다운)를 기획안별로 나눠요.
 * 스튜디오에서 대표가 안 하나를 눌러 확정하면, 그 안만 남긴 글로 승인해요 (②부터는 그 안만 읽어요).
 * 에이전트가 쓴 제목 모양이 조금씩 달라서(## 기획안 A: …, ### A안 — …, **1안. …**) 넓게 알아봐요.
 * 둘 이상으로 나뉘지 않으면 null: 화면은 예전처럼 전체 글과 '직접 고치기'만 보여 줘요.
 */

export type ConceptOption = {
  /** 'A', 'B', 'C' (숫자로 쓴 안도 A부터 바꿔요) */
  key: string;
  /** 제목 줄에서 '기획안 A' 같은 머리를 뺀 나머지 (없으면 빈 칸) */
  title: string;
  /** '중심 질문' 줄 (있으면) */
  question: string;
  /** 제목 줄부터 다음 안 앞까지 그대로 */
  markdown: string;
};

export type ConceptOptions = {
  intro: string;
  options: ConceptOption[];
  /** '추천안' 부분 글 (있으면) */
  recommendation: string;
  /** 추천안이 가리키는 안의 key (알 수 없으면 null) */
  recommended: string | null;
};

const KEY_MAP: Record<string, string> = {
  A: "A", B: "B", C: "C", D: "D",
  "1": "A", "2": "B", "3": "C", "4": "D",
  "①": "A", "②": "B", "③": "C", "④": "D",
  "Ａ": "A", "Ｂ": "B", "Ｃ": "C", "Ｄ": "D",
};
const KEY_CHARS = "A-Da-d1-4①-④Ａ-Ｄ";

type Heading = { level: number; text: string };

/** 마크다운 제목 줄(#)이나 굵은 글씨만 있는 줄을 제목으로 봐요 */
function headingOf(line: string): Heading | null {
  const t = line.trim();
  const h = /^(#{1,4})\s+(.+?)\s*#*$/.exec(t);
  if (h) return { level: h[1].length, text: h[2] };
  const b = /^\*\*(.+?)\*\*[:：]?$/.exec(t);
  if (b) return { level: 5, text: b[1] };
  return null;
}

function clean(s: string): string {
  return s.replace(/\*\*/g, "").replace(/`/g, "").trim();
}

/** 제목 글이 '기획안 A', 'A안', '1안', '기획안 1', '안 A' 같은 머리로 시작하면 그 key와 나머지 */
function optionHead(text: string): { key: string; rest: string } | null {
  const t = clean(text);
  if (/추천/.test(t.slice(0, 8))) return null;
  const pats = [
    new RegExp(`^(?:기획\\s*)?안\\s*([${KEY_CHARS}])(?![0-9A-Za-z])\\s*(.*)$`),
    new RegExp(`^기획안\\s*(?:#|No\\.?\\s*)?([${KEY_CHARS}])(?![0-9A-Za-z])\\s*(.*)$`),
    new RegExp(`^([${KEY_CHARS}])\\s*안(?![가-힣])\\s*(.*)$`),
    new RegExp(`^(?:Option|Plan)\\s*([${KEY_CHARS}])(?![0-9A-Za-z])\\s*(.*)$`, "i"),
  ];
  for (const p of pats) {
    const m = p.exec(t);
    if (m) {
      const key = KEY_MAP[m[1].toUpperCase()] ?? KEY_MAP[m[1]];
      if (!key) continue;
      const rest = m[2].replace(/^[\s.:：)\]\-–—|·]+/, "").replace(/^[「『"“]|[」』"”]$/g, "").trim();
      return { key, rest };
    }
  }
  return null;
}

function questionOf(md: string): string {
  for (const line of md.split("\n")) {
    const m = /중심\s*질문\s*\**\s*[:：]?\s*\**\s*(.+)$/.exec(line);
    if (m) {
      const q = clean(m[1]).replace(/^[:：\s]+/, "");
      if (q) return q;
    }
  }
  return "";
}

export function splitConcept(markdown: string): ConceptOptions | null {
  const lines = markdown.split("\n");
  type Mark = { line: number; level: number; key: string; rest: string };
  const marks: Mark[] = [];
  lines.forEach((line, i) => {
    const h = headingOf(line);
    if (!h) return;
    const o = optionHead(h.text);
    if (o) marks.push({ line: i, level: h.level, key: o.key, rest: o.rest });
  });
  if (marks.length < 2) return null;
  // 가장 많이 쓴 제목 단계만 안의 시작으로 봐요 (안 안의 작은 제목에 'A안'이 다시 나와도 섞이지 않게)
  const levels = new Map<number, number>();
  for (const m of marks) levels.set(m.level, (levels.get(m.level) ?? 0) + 1);
  const level = Math.min(...[...levels.entries()].filter(([, n]) => n >= 2).map(([l]) => l));
  if (!Number.isFinite(level)) return null;
  const starts: Mark[] = [];
  for (const m of marks) if (m.level === level && !starts.some((s) => s.key === m.key)) starts.push(m);
  if (starts.length < 2 || starts.length > 4) return null;

  // 마지막 안은 같거나 더 높은 단계의 다른 제목(예: '## 추천안')에서 끝나요
  const endOf = (from: number, next: number | undefined) => {
    const stop = next ?? lines.length;
    for (let i = from + 1; i < stop; i++) {
      const h = headingOf(lines[i]);
      if (h && h.level <= level && !optionHead(h.text)) return next === undefined ? i : stop;
      // 제목 없이 '**추천안:** …'처럼 시작하는 추천 문단
      if (next === undefined && /^\s*(?:\*\*)?\s*(?:최종\s*)?추천/.test(lines[i])) return i;
    }
    return stop;
  };
  // 안 사이에 끼어든 '---' 구분선은 버려요
  const trim = (s: string) => s.replace(/(\n\s*(-{3,}|\*{3,})\s*)+$/g, "").trim();

  const options: ConceptOption[] = starts.map((s, i) => {
    const end = endOf(s.line, starts[i + 1]?.line);
    const md = trim(lines.slice(s.line, end).join("\n"));
    return { key: s.key, title: clean(s.rest), question: questionOf(md), markdown: md };
  });
  const last = starts[starts.length - 1];
  const lastEnd = endOf(last.line, undefined);
  const recommendation = trim(lines.slice(lastEnd).join("\n"));
  const intro = trim(lines.slice(0, starts[0].line).join("\n"));
  return { intro, options, recommendation, recommended: recommendedKey(recommendation, options) };
}

function recommendedKey(text: string, options: ConceptOption[]): string | null {
  if (!text) return null;
  const t = clean(text);
  const keys = options.map((o) => o.key);
  // '추천: B안', '추천안은 기획안 2', 'C안을 추천': 처음 나온 안이 추천안이에요
  const re = new RegExp(`(?:기획안|안)\\s*([${KEY_CHARS}])(?![0-9A-Za-z])|([${KEY_CHARS}])\\s*안(?![가-힣])`, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) {
    const raw = m[1] ?? m[2];
    const k = KEY_MAP[raw.toUpperCase()] ?? KEY_MAP[raw];
    if (k && keys.includes(k)) return k;
  }
  // 제목으로 가리킨 경우
  const byTitle = options.filter((o) => o.title && t.includes(o.title.split(/[(/(]/)[0].trim()));
  return byTitle.length === 1 ? byTitle[0].key : null;
}

/** 고른 안만 남긴 승인용 글 */
export function chosenMarkdown(parsed: ConceptOptions, key: string): string | null {
  const o = parsed.options.find((x) => x.key === key);
  if (!o) return null;
  return o.markdown;
}
