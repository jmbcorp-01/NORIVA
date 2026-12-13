import { Button, Input, Select } from "@/components/ui";
import { LEVEL_KEYS, levelInfo, STYLE_KEYS, VOICE_STYLES, type Analysis } from "@/lib/voice";
import { publishEasyVersion, rewriteManuscript, writeWithScenes } from "../../actions";

const STATUS: Record<Analysis["status"], [string, string]> = {
  easy: ["목표보다 쉬워요", "text-indigo"],
  ok: ["목표에 맞아요", "text-pine"],
  hard: ["목표보다 어려워요", "text-plum"],
};

/** 난이도 게이지: 1~5단계 막대 위에 어림 난이도(●)와 목표(▲). 글자 수와 사전만 보는 어림값이에요. */
export function VoiceGauge({ a, title = "읽기 난이도" }: { a: Analysis; title?: string }) {
  const pos = (x: number) => `${((x - 1) / 4) * 100}%`;
  const [label, tone] = STATUS[a.status];
  const goal = a.goal ?? a.target;
  return (
    <div className="mb-3 rounded-[5px] border border-line px-3.5 py-3 text-[12.5px]">
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-medium">{title}</span>
        <span className="tabular-nums">어림 {a.score.toFixed(1)}단계</span>
        <span className="text-ink-faint">/ 목표 {goal}단계</span>
        <span className={`font-medium ${tone}`}>{label}</span>
      </p>
      <div className="relative mx-1 mt-3 h-2 rounded-full bg-[linear-gradient(90deg,var(--color-pine-soft,#dfeee6),var(--color-ochre-soft,#f6ecd6),var(--color-plum-soft,#f3e1e6))]" role="img" aria-label={`어림 난이도 ${a.score}단계, 목표 ${goal}단계`}>
        <span className="absolute -top-1 h-4 w-4 -translate-x-1/2 rounded-full border-2 border-paper-raised bg-ink" style={{ left: pos(a.score) }} />
        <span className="absolute top-2.5 -translate-x-1/2 text-[10px] text-ink-soft" style={{ left: pos(a.goal ?? a.target) }}>
          ▲
        </span>
      </div>
      <div className="mx-1 mt-3 flex justify-between text-[10.5px] text-ink-faint">
        {LEVEL_KEYS.map((k) => (
          <span key={k}>{k}</span>
        ))}
      </div>
      {a.vocab_target !== undefined && a.sentence_score !== undefined && a.vocab_score !== undefined ? (
        // 어휘를 따로 정한 작품: 문장과 어휘를 나눠 보여 줘요
        <p className="mt-2 flex flex-wrap gap-x-3 text-ink-soft">
          <span>
            문장 <span className="tabular-nums">{a.sentence_score.toFixed(1)}</span> / 목표 {a.target}단계
          </span>
          <span>
            어휘 <span className="tabular-nums">{a.vocab_score.toFixed(1)}</span> / 목표 {a.vocab_target}단계{" "}
            <span className={`font-medium ${STATUS[a.vocab_status ?? "ok"][1]}`}>{a.vocab_status === "hard" ? "낱말이 어려워요" : a.vocab_status === "easy" ? "낱말이 쉬워요" : "낱말이 맞아요"}</span>
          </span>
        </p>
      ) : null}
      <p className="mt-1.5 text-ink-soft">
        문장 {a.sentences}개 · 평균 {a.avg_sentence}자 (목표 {levelInfo(a.target).avgSentence}자 안팎)
        {a.long_sentences ? ` · ${levelInfo(a.target).maxSentence}자 넘는 문장 ${a.long_sentences}개` : ""}
        {a.hanja_chars ? ` · 한자 ${a.hanja_chars}자` : ""}
      </p>
      {a.hard_words.length ? (
        <p className="mt-1 text-ink-soft">
          목표보다 어려운 말:{" "}
          {a.hard_words.map((w, i) => (
            <span key={w.word}>
              {i ? ", " : ""}
              <span className="underline decoration-plum decoration-wavy underline-offset-4">{w.word}</span>
              {w.count > 1 ? `×${w.count}` : ""}
              {w.easy ? ` → ${w.easy}` : w.level === 0 ? " (대표가 바꾸라고 한 말)" : ""}
            </span>
          ))}
        </p>
      ) : null}
      {a.long_examples.length ? (
        <details className="mt-1">
          <summary className="cursor-pointer text-ink-faint">긴 문장 보기</summary>
          <ul className="mt-1 list-disc pl-4 text-ink-soft">
            {a.long_examples.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

type BubbleCheck = { caps: { dialogue: number; narration: number }; over: { panel: number; part: string; text: string; chars: number; cap: number }[]; analysis?: Analysis };

export function isBubbleCheck(x: unknown): x is BubbleCheck {
  const b = x as BubbleCheck | null;
  return !!b && !!b.caps && Array.isArray(b.over);
}

/** ⑧ 말풍선: 문체 프로필의 글자 수 상한을 넘은 말풍선 */
export function BubbleChecks({ c }: { c: BubbleCheck }) {
  return (
    <div className="mt-3 space-y-2">
      {c.analysis ? <VoiceGauge a={c.analysis} title="대사 난이도" /> : null}
      <div className={`rounded-[5px] px-3.5 py-2.5 text-[12.5px] ${c.over.length ? "bg-plum-soft text-plum" : "bg-pine-soft text-pine"}`}>
        {c.over.length ? (
          <>
            <p className="font-medium">
              글자 수 상한(대사 {c.caps.dialogue}자, 내레이션 {c.caps.narration}자)을 넘은 말풍선 {c.over.length}개
            </p>
            <ul className="mt-1 space-y-0.5 text-ink">
              {c.over.slice(0, 20).map((o, i) => (
                <li key={i}>
                  {o.panel}컷 {o.part === "narration" ? "내레이션" : "대사"} {o.chars}자: {o.text}
                </li>
              ))}
            </ul>
            <p className="mt-1 text-[11.5px] text-ink-soft">아래 &lsquo;직접 고치기&rsquo;에서 줄이거나, ⑥ 콘티를 다시 생성해 대사를 짧게 나눠 주세요.</p>
          </>
        ) : (
          <p>모든 말풍선이 글자 수 상한(대사 {c.caps.dialogue}자, 내레이션 {c.caps.narration}자) 안이에요.</p>
        )}
      </div>
    </div>
  );
}

type Ids = { seriesId: string; episodeId: string; artifactId: string; back: string };

/** ⑥ 집필: 난이도 맞춰 다시 쓰기, 장면별 문체 바꿔 다시 쓰기 */
export function ManuscriptVoiceTools({ ids, target, sceneCount }: { ids: Ids; target: number; sceneCount: number }) {
  const scenes = Math.max(1, Math.min(6, sceneCount));
  return (
    <div className="mt-4 grid gap-3 lg:grid-cols-2">
      <form action={rewriteManuscript} className="space-y-2 rounded-[5px] border border-line px-3.5 py-3">
        <Hidden {...ids} />
        <p className="text-[13px] font-medium">난이도 맞춰 다시 쓰기</p>
        <p className="text-[12px] text-ink-soft">이 원고의 사건·대사·절단은 그대로 두고 문장 길이와 어휘만 바꿔 새 원고로 만들어요. 쓰기 한 번이라 약 $0.2~0.4예요.</p>
        <div className="flex flex-wrap items-center gap-2">
          <Select name="level" defaultValue={String(target)} aria-label="다시 쓸 난이도" className="w-auto">
            {LEVEL_KEYS.map((k) => (
              <option key={k} value={k}>
                {levelInfo(k).label}
                {k === target ? " (작품 목표)" : ""}
              </option>
            ))}
          </Select>
          <Button type="submit">이 난이도로 다시 쓰기</Button>
        </div>
      </form>
      <form action={writeWithScenes} className="space-y-2 rounded-[5px] border border-line px-3.5 py-3">
        <Hidden {...ids} />
        <p className="text-[13px] font-medium">장면별 문체 바꿔 다시 쓰기</p>
        <p className="text-[12px] text-ink-soft">
          장면은 &lsquo;* * *&rsquo;로 나뉜 순서예요 (이 원고는 {sceneCount}장면). 예: 전투 장면은 하드보일드로 짧게. 회차 플롯부터 다시 집필해서 집필 한 번 값(약 $0.5~1)이 들어요.
        </p>
        {Array.from({ length: scenes }, (_, i) => (
          <div key={i} className="grid grid-cols-[64px_1fr_1fr] gap-1.5">
            <Input name={`scene_${i}`} type="number" min={1} max={30} defaultValue={i + 1} aria-label="장면 번호" />
            <Select name={`scene_style_${i}`} defaultValue="" aria-label="장면 문체">
              <option value="">문체 그대로</option>
              {STYLE_KEYS.map((k) => (
                <option key={k} value={k}>
                  {VOICE_STYLES[k].label}
                </option>
              ))}
            </Select>
            <Input name={`scene_note_${i}`} placeholder="메모 (선택)" aria-label="장면 메모" />
          </div>
        ))}
        <Button type="submit">장면별 문체로 다시 쓰기</Button>
      </form>
    </div>
  );
}

function Hidden({ seriesId, episodeId, artifactId, back }: Ids) {
  return (
    <>
      <input type="hidden" name="seriesId" value={seriesId} />
      <input type="hidden" name="episodeId" value={episodeId} />
      <input type="hidden" name="artifactId" value={artifactId} />
      <input type="hidden" name="back" value={back} />
    </>
  );
}

/** 쉬운 버전 공개: 다시 쓴 원고가 작품 난이도보다 쉬우면 독자 '쉬운 글로 보기'로 붙일 수 있어요 */
export function EasyVersionForm({ ids, level, target }: { ids: Ids; level: number; target: number }) {
  if (level >= target) return null;
  return (
    <form action={publishEasyVersion} className="mt-3 space-y-2 rounded-[5px] border border-dashed border-line px-3.5 py-3">
      <Hidden {...ids} />
      <p className="text-[13px] font-medium">독자 &lsquo;쉬운 글로 보기&rsquo;로 공개</p>
      <p className="text-[12px] text-ink-soft">
        이 원고({level}단계)를 공개된 회차의 쉬운 버전으로 붙여요. 본 공개본은 그대로고, 독자가 뷰어에서 골라 읽어요. 퇴고·교정을 거치지 않으니 직접 읽어 본 뒤 공개해 주세요. 금지 표현이 있으면 공개되지 않아요.
      </p>
      <label className="inline-flex min-h-[36px] items-center gap-2 text-[12.5px]">
        <input type="checkbox" name="reviewed" className="h-4 w-4" />
        직접 읽어 봤어요
      </label>
      <div>
        <Button type="submit">쉬운 버전으로 공개</Button>
      </div>
    </form>
  );
}
