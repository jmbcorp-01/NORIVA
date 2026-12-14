import { diffParagraphs, diffSummary } from "@/lib/text-diff";

type Stats = { chars: number; chars_no_space?: number; read_minutes?: number; in_range?: boolean };
type Change = { before: string; after: string; reason: string; kind: string };
type Warning = { kind: string; quote: string; note: string };
export type CopyeditBody = {
  kind: "copyedit";
  markdown: string;
  original: string;
  changes?: Change[];
  warnings?: Warning[];
  summary?: string;
  stats?: Stats;
  stats_before?: Stats;
};

const CHANGE_KIND: Record<string, string> = {
  spelling: "맞춤법",
  style: "문체",
  length: "분량",
  repetition: "반복",
  continuity: "설정",
  other: "기타",
};
const WARNING_KIND: Record<string, string> = { banned: "금지 소재", sensitivity: "민감 사항", continuity: "설정 충돌", length: "분량" };

export function isCopyeditBody(b: unknown): b is CopyeditBody {
  const x = b as CopyeditBody | null;
  return !!x && x.kind === "copyedit" && typeof x.markdown === "string" && typeof x.original === "string";
}

export function isManuscriptBody(b: unknown): b is { markdown: string; stats: Stats; length_fixed?: boolean } {
  const x = b as { stage?: string; markdown?: unknown; stats?: Stats } | null;
  return !!x && x.stage === "manuscript" && typeof x.markdown === "string" && typeof x.stats?.chars === "number";
}

/** 분량 한 줄: 5,210자 (공백 제외 3,980자) · 약 8분 */
export function StatsLine({ stats, fixed }: { stats: Stats; fixed?: boolean }) {
  return (
    <p className={`mb-3 text-[12px] ${stats.in_range === false ? "text-plum" : "text-ink-soft"}`}>
      분량 {stats.chars.toLocaleString()}자
      {typeof stats.chars_no_space === "number" ? ` (공백 제외 ${stats.chars_no_space.toLocaleString()}자)` : ""}
      {stats.read_minutes ? ` · 읽는 데 약 ${stats.read_minutes}분` : ""}
      {stats.in_range === false ? " · 기준(4,500~6,500자)을 벗어났어요" : " · 기준 안"}
      {fixed ? " · 분량을 맞춰 한 번 고쳐 썼어요" : ""}
    </p>
  );
}

type ProseMetrics = { avg_sentence: number; short_ratio: number; da_ratio: number; max_short_run: number; max_da_run: number };
type ProseFix = { find: string; replace: string; reason: string; kind?: string };
export type ProsePolish = { applied?: ProseFix[]; skipped?: ProseFix[]; summary?: string; before?: ProseMetrics; after?: ProseMetrics; error?: string };
const PROSE_KIND: Record<string, string> = { rhythm: "리듬", explain: "설명 문장", repeat: "반복", seam: "이음매", subject: "주어·화자", other: "기타" };

export function isProsePolish(p: unknown): p is ProsePolish {
  return !!p && typeof p === "object" && ("before" in p || "error" in p) && !("verdict" in p);
}

/** ⑥ 집필 문장 다듬기 (소리 내어 읽기): 리듬 지표 전후, 고친 곳, 새로 넣은 용어 풀이, 다음 회에 피할 버릇 표현 */
export function ProsePolishView({ p, terms, habits }: { p: ProsePolish; terms?: { term: string; meaning: string }[]; habits?: string[] }) {
  if (p.error) return <p className="mb-2 text-[12px] text-plum">{p.error}</p>;
  const applied = p.applied ?? [];
  const skipped = p.skipped ?? [];
  const b = p.before;
  const a = p.after;
  return (
    <details className="mb-3 rounded-[5px] border border-line px-4 py-3 text-[13px]">
      <summary className="cursor-pointer font-medium">
        문장 다듬기: 고친 곳 {applied.length}개
        {b && a ? ` · 짧은 문장 최대 ${b.max_short_run}→${a.max_short_run}개 연속 · 평균 문장 ${b.avg_sentence}→${a.avg_sentence}자` : ""}
        {terms?.length ? ` · 용어 풀이 ${terms.length}개 추가` : ""}
      </summary>
      {p.summary ? <p className="mt-2 text-ink-soft">{p.summary}</p> : null}
      {a ? (
        <p className="mt-1 text-[12px] text-ink-soft">
          20자 이하 짧은 문장 {b?.short_ratio ?? "-"}% → {a.short_ratio}% · &lsquo;~다.&rsquo;로 끝나는 문장 {b?.da_ratio ?? "-"}% → {a.da_ratio}%
        </p>
      ) : null}
      <ul className="mt-2 space-y-1.5 text-[12.5px]">
        {applied.map((f, i) => (
          <li key={i} className="border-t border-line pt-1.5">
            <span className="mr-1 rounded-[3px] bg-paper-sunk px-1 text-[11px] text-ink-soft">{PROSE_KIND[f.kind ?? "other"] ?? f.kind}</span>
            <span className="text-ink-faint line-through">{f.find}</span> → <span className="font-medium">{f.replace || "(뺌)"}</span>
            <span className="block text-ink-soft">{f.reason}</span>
          </li>
        ))}
        {skipped.map((f, i) => (
          <li key={`s${i}`} className="border-t border-line pt-1.5 text-ink-soft">
            제안만 (원고에서 그 구절을 한 곳으로 찾지 못함): <q>{f.find}</q> → <q>{f.replace}</q>
          </li>
        ))}
      </ul>
      {terms?.length ? (
        <div className="mt-3 border-t border-line pt-2">
          <p className="font-medium">작품 용어 풀이에 넣은 말 (문체·난이도 화면에서 고치거나 지울 수 있어요)</p>
          <ul className="mt-1 space-y-1 text-[12.5px]">
            {terms.map((t) => (
              <li key={t.term}>
                <b>{t.term}</b>: {t.meaning}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {habits?.length ? <p className="mt-2 text-[12px] text-ink-soft">다음 회에 피할 버릇 표현: {habits.join(", ")}</p> : null}
    </details>
  );
}

/** ⑦ 퇴고·교정 검수: 경고 → 고친 곳(색 표시) → 고친 곳 목록 */
export function CopyeditView({ body }: { body: CopyeditBody }) {
  const diff = diffParagraphs(body.original, body.markdown);
  const sum = diffSummary(diff);
  const warnings = body.warnings ?? [];
  const changes = body.changes ?? [];
  return (
    <div className="space-y-3">
      {warnings.length ? (
        <div className="rounded-[5px] border border-plum px-4 py-3 text-[13px]">
          <p className="font-medium text-plum">대표 확인이 필요한 곳 {warnings.length}개</p>
          <ul className="mt-1.5 space-y-1">
            {warnings.map((w, i) => (
              <li key={i}>
                <span className="font-medium">{WARNING_KIND[w.kind] ?? w.kind}</span> {w.note}
                {w.quote ? <span className="block text-[12px] text-ink-soft">&ldquo;{w.quote}&rdquo;</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-[12px] text-pine">금지 소재·민감 사항 경고는 없어요.</p>
      )}
      {body.summary ? <p className="text-[13px] text-ink-soft">{body.summary}</p> : null}
      {body.stats ? (
        <p className="text-[12px] text-ink-soft">
          {body.stats_before ? `${body.stats_before.chars.toLocaleString()}자 → ` : ""}
          <StatsInline stats={body.stats} /> · 바뀐 문단 {sum.changed}개, 더한 문단 {sum.added}개, 뺀 문단 {sum.removed}개
          {sum.blanks ? `, 빈 줄 바뀐 곳 ${sum.blanks}개` : ""}
        </p>
      ) : null}
      <div className="max-h-[560px] space-y-3 overflow-y-auto rounded-[5px] bg-paper px-4 py-3 text-[14px] leading-[1.8]">
        {diff.map((d, i) =>
          d.kind === "same" ? (
            d.text ? (
              <p key={i} className="text-ink-soft">
                {d.text}
              </p>
            ) : (
              // 일부러 띄운 빈 줄 (독자 화면에서도 한 줄 띄워요)
              <p key={i} aria-label="빈 줄" className="h-[1em]" />
            )
          ) : d.kind === "added" ? (
            <p key={i} className={d.text ? "bg-indigo-soft" : "bg-indigo-soft text-[11px] text-indigo"}>
              {d.text || "↵ 빈 줄 더함"}
            </p>
          ) : d.kind === "removed" ? (
            <p key={i} className={d.text ? "text-plum line-through" : "text-[11px] text-plum"}>
              {d.text || "↵ 빈 줄 뺌"}
            </p>
          ) : (
            <p key={i}>
              {d.pieces.map((p, j) =>
                p.t === "same" ? (
                  <span key={j}>{p.s}</span>
                ) : p.t === "ins" ? (
                  <ins key={j} className="bg-indigo-soft no-underline">
                    {p.s}
                  </ins>
                ) : (
                  <del key={j} className="text-plum">
                    {p.s}
                  </del>
                ),
              )}
            </p>
          ),
        )}
      </div>
      <p className="text-[11px] text-ink-faint">파란 바탕은 더한 글, 빨간 줄은 뺀 글이에요. 회색 문단은 그대로예요. 문단 사이를 평소보다 더 띄운 빈 줄은 독자 화면에서도 그만큼 띄워요 (한 곳에 3줄까지).</p>
      {changes.length ? (
        <details className="rounded-[5px] bg-paper-sunk px-4 py-3 text-[13px]">
          <summary className="cursor-pointer text-[12px] font-medium text-ink-soft">고친 곳 목록 {changes.length}개 (이유와 함께)</summary>
          <ul className="mt-2 space-y-1.5 text-[12px]">
            {changes.map((c, i) => (
              <li key={i}>
                <span className="font-medium">[{CHANGE_KIND[c.kind] ?? c.kind}]</span> <del className="text-plum">{c.before}</del> →{" "}
                <ins className="no-underline">{c.after}</ins> <span className="text-ink-soft">· {c.reason}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

function StatsInline({ stats }: { stats: Stats }) {
  return (
    <span className={stats.in_range === false ? "text-plum" : ""}>
      {stats.chars.toLocaleString()}자{stats.read_minutes ? ` · 약 ${stats.read_minutes}분` : ""}
    </span>
  );
}

type Term = { ko: string; en: string; note?: string };
type Note = { kind: string; quote: string; note: string };
export type TranslateBody = {
  kind: "translate";
  markdown: string;
  glossary?: Term[];
  notes?: Note[];
  summary?: string;
  polish?: Polish;
  stats?: { words: number; paragraphs: number; ko_paragraphs: number };
};

type PolishFix = { find?: string; replace?: string; id?: string; before?: string; after?: string; reason: string };
export type Polish = { verdict?: string; applied?: PolishFix[]; skipped?: PolishFix[]; error?: string };

export function isPolish(p: unknown): p is Polish {
  return !!p && typeof p === "object" && ("verdict" in p || "applied" in p || "error" in p);
}

/** ⑧ 영어판 다듬기 검사: 미국 원어민 편집자 눈으로 고친 곳 (웹소설 영어판, 웹툰 말풍선 공통) */
export function EnglishPolish({ p }: { p: Polish }) {
  const applied = p.applied ?? [];
  const skipped = p.skipped ?? [];
  if (p.error) return <p className="text-[12px] text-plum">{p.error}</p>;
  return (
    <details className="rounded-[5px] border border-line px-4 py-3 text-[13px]">
      <summary className="cursor-pointer font-medium">
        미국 독자 눈으로 다듬기: 고친 곳 {applied.length}개{skipped.length ? ` (못 고친 제안 ${skipped.length}개)` : ""}
      </summary>
      {p.verdict ? <p className="mt-2 text-ink-soft">{p.verdict}</p> : null}
      <ul className="mt-2 space-y-1.5 text-[12.5px]">
        {applied.map((f, i) => (
          <li key={i} className="border-t border-line pt-1.5">
            <span className="text-ink-faint line-through">{f.before ?? f.find}</span> → <span className="font-medium">{f.after ?? f.replace}</span>
            <span className="block text-ink-soft">{f.reason}</span>
          </li>
        ))}
        {skipped.map((f, i) => (
          <li key={`s${i}`} className="border-t border-line pt-1.5 text-ink-soft">
            제안만: <q>{f.find}</q> → <q>{f.replace}</q> ({f.reason})
          </li>
        ))}
      </ul>
    </details>
  );
}

const NOTE_KIND: Record<string, string> = { meaning: "뜻 차이", culture: "문화 용어", banned: "금지 표현", name: "이름·호칭", length: "분량" };

export function isTranslateBody(b: unknown): b is TranslateBody {
  const x = b as TranslateBody | null;
  return !!x && x.kind === "translate" && typeof x.markdown === "string";
}

/** ⑧ 영어판 검수: 대표 확인 메모 → 용어집 → 영어 본문 */
export function TranslateView({ body }: { body: TranslateBody }) {
  const notes = body.notes ?? [];
  const glossary = body.glossary ?? [];
  const st = body.stats;
  return (
    <div className="space-y-3">
      {body.summary ? <p className="text-[13px] text-ink-soft">{body.summary}</p> : null}
      {st ? (
        <p className={`text-[12px] ${Math.abs(st.paragraphs - st.ko_paragraphs) > Math.max(3, st.ko_paragraphs * 0.2) ? "text-plum" : "text-ink-soft"}`}>
          영어 {st.words.toLocaleString()}단어 · 문단 {st.paragraphs}개 (한국어판 {st.ko_paragraphs}개)
        </p>
      ) : null}
      {notes.length ? (
        <div className="rounded-[5px] border border-plum px-4 py-3 text-[13px]">
          <p className="font-medium text-plum">대표 확인이 필요한 곳 {notes.length}개</p>
          <ul className="mt-2 space-y-1.5">
            {notes.map((n, i) => (
              <li key={i}>
                <span className="mr-1.5 rounded-[3px] bg-paper-sunk px-1.5 text-[11px]">{NOTE_KIND[n.kind] ?? n.kind}</span>
                {n.quote ? <q className="text-ink-soft">{n.quote}</q> : null} {n.note}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {body.polish ? <EnglishPolish p={body.polish} /> : null}
      {glossary.length ? (
        <details className="rounded-[5px] border border-line px-4 py-3 text-[13px]">
          <summary className="cursor-pointer font-medium">용어집 {glossary.length}개 (다음 회차도 이대로 옮겨요)</summary>
          <table className="mt-2 w-full text-left text-[12.5px]">
            <tbody>
              {glossary.map((g, i) => (
                <tr key={i} className="border-t border-line">
                  <td className="py-1 pr-3">{g.ko}</td>
                  <td className="py-1 pr-3 font-medium">{g.en}</td>
                  <td className="py-1 text-ink-faint">{g.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ) : null}
      <div className="max-w-[680px] space-y-3 font-serif text-[15px] leading-[1.8]">
        {body.markdown
          .split(/\n{2,}/)
          .map((p) => p.trim())
          .filter(Boolean)
          .map((p, i) => (
            <p key={i} className={i === 0 ? "font-bold" : undefined}>
              {p}
            </p>
          ))}
      </div>
    </div>
  );
}
