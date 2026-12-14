/**
 * 글 단계 결과 끝의 '대표 확인' 항목을 읽고, 대표의 답을 붙여요.
 *
 * 작업기는 글 단계(스토리, 인물, 플롯, 콘티 등)에 이렇게 쓰라고 시켜요 (worker prompts.OWNER_CHECK_FORMAT):
 *   ## 대표 확인
 *   - 질문: 주인공 나이를 17세로 할까요, 19세로 할까요? / 추천: 19세. 3부의 과거 시험과 맞아요
 * 본문은 이미 추천대로 써 있어요. 그래서 대표가 답하지 않고 승인하면 추천대로 가요.
 * 예전 결과(추천 없이 질문만 있는 것, '대표자 확인', 번호 목록)도 넓게 알아봐요.
 *
 * 대표가 답하면
 * - 승인: 이 부분을 '대표가 정함' 목록으로 바꿔 승인해요. 다음 단계 AI는 이 결정을 읽어요. AI를 부르지 않아 비용이 없어요.
 * - 답 반영해 다시 생성: 답을 '대표의 추가 지시'로 넘겨 다시 만들어요 (AI 한 번).
 */

export type OwnerCheck = {
  /** 묻는 말 ('질문:' 머리는 뺀 것) */
  question: string;
  /** AI가 고른 답 (예전 결과처럼 없으면 빈 칸) */
  recommendation: string;
};

export type OwnerChecks = {
  /** 제목 줄 ('## 대표 확인') */
  heading: string;
  items: OwnerCheck[];
  /** 마크다운에서 이 부분이 시작하고 끝나는 글자 위치 (제목 줄 포함) */
  start: number;
  end: number;
};

/** '대표 확인', '대표자 확인', '대표 확인 사항', '대표 확인 필요' 같은 제목 (마크다운 제목 또는 굵은 글씨 한 줄) */
const HEADING = /^(#{1,4})?\s*(?:\*\*)?\s*(?:\d+[.)]\s*)?대표(?:자|님)?\s*(?:의\s*)?확인[^\n]*$/;
const ITEM = /^\s{0,3}(?:[-*•]|\d+[.)])\s+(.*)$/;
const REC = /(?:\s*[\/|]\s*|\s*\n\s*(?:[-*•]\s*)?|\s+[→-]\s*|\s+)\(?\s*(?:AI\s*|에이전트\s*)?(?:추천(?:\s*답|안)?|제안)\s*\)?\s*[:：]\s*/;

/** 제목처럼 쓴 줄만 (본문 속 '대표 확인이 필요해요' 같은 문장은 빼요) */
function isHeading(line: string): boolean {
  if (!HEADING.test(line) || line.length > 40) return false;
  if (/^#{1,6}\s/.test(line) || /^\*\*.*\*\*:?$/.test(line) || /[:：]$/.test(line)) return true;
  return /^(?:\d+[.)]\s*)?대표(?:자|님)?\s*(?:의\s*)?확인(?:\s*(?:사항|필요|항목|요청|필요\s*사항))?$/.test(line);
}

function headingLevel(line: string): number | null {
  const m = /^(#{1,6})\s/.exec(line);
  return m ? m[1].length : null;
}

function clean(s: string): string {
  return s
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function parseItem(raw: string): OwnerCheck {
  const text = raw.replace(/^\s*(?:질문|확인|Q)\s*[:：]\s*/i, "");
  const m = REC.exec(text);
  if (!m) return { question: clean(text), recommendation: "" };
  return { question: clean(text.slice(0, m.index)), recommendation: clean(text.slice(m.index + m[0].length)) };
}

/** 마크다운에서 '대표 확인' 부분을 찾아 항목으로 나눠요. 없거나 항목이 없으면 null. 마지막에 나온 부분을 써요. */
export function splitOwnerChecks(md: string): OwnerChecks | null {
  const lines = md.split("\n");
  const offsets: number[] = [];
  let pos = 0;
  for (const l of lines) {
    offsets.push(pos);
    pos += l.length + 1;
  }
  let found: OwnerChecks | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!isHeading(line)) continue;
    const level = headingLevel(line) ?? 7;
    let j = i + 1;
    for (; j < lines.length; j++) {
      const lv = headingLevel(lines[j].trim());
      if (lv !== null && lv <= level) break;
      if (level === 7 && lines[j].trim() === "---") break;
    }
    // 항목: 맨 앞 목록 줄마다 하나, 들여 쓴 줄은 앞 항목에 이어 붙여요
    const raws: string[] = [];
    for (let k = i + 1; k < j; k++) {
      const l = lines[k];
      if (!l.trim()) continue;
      const indented = /^\s{2,}/.test(l) || /^\t/.test(l);
      const m = ITEM.exec(l);
      if (m && (!indented || raws.length === 0)) raws.push(m[1]);
      else if (raws.length) raws[raws.length - 1] += "\n" + l.trim().replace(/^[-*•]\s+/, "");
      else raws.push(l.trim());
    }
    const items = raws.map(parseItem).filter((it) => it.question || it.recommendation);
    if (!items.length) continue;
    const end = j < lines.length ? offsets[j] : md.length;
    found = { heading: line, items, start: offsets[i], end };
  }
  return found;
}

/** 대표의 답을 넣어 '대표 확인' 부분을 결정 목록으로 바꿔요. 답이 빈 항목은 추천대로 둬요. */
export function applyOwnerAnswers(md: string, checks: OwnerChecks, answers: string[]): string {
  const lines = checks.items.map((it, i) => {
    const a = (answers[i] ?? "").trim();
    if (a) return `- ${it.question} → 대표 결정: ${a}`;
    if (it.recommendation) return `- ${it.question} → 추천대로: ${it.recommendation}`;
    return `- ${it.question} → (대표 답 없음. 본문대로)`;
  });
  const block = ["## 대표 확인 (대표가 정함. 위 본문과 다르면 이 결정을 따른다)", ...lines].join("\n");
  const before = md.slice(0, checks.start);
  const after = md.slice(checks.end);
  return before + block + (after ? "\n\n" + after.replace(/^\n+/, "") : "\n");
}

/** 다시 생성할 때 '대표의 추가 지시'로 넘길 글. 답한 항목이 없으면 빈 칸. */
export function answersInstruction(checks: OwnerChecks, answers: string[], extra = ""): string {
  const answered = checks.items
    .map((it, i) => ({ it, a: (answers[i] ?? "").trim() }))
    .filter((x) => x.a);
  if (!answered.length) return extra.trim();
  const out = ["지난 결과의 '대표 확인' 질문에 대표가 답했다. 아래 답대로 본문을 고쳐 다시 쓰고, 이 질문은 다시 묻지 않는다.", ""];
  for (const { it, a } of answered) out.push(`- 질문: ${it.question}`, `  대표 답: ${a}`);
  const rest = checks.items.filter((_, i) => !(answers[i] ?? "").trim());
  if (rest.length) out.push("", "답하지 않은 질문은 지난 결과의 추천대로 한다.");
  if (extra.trim()) out.push("", extra.trim());
  return out.join("\n");
}
