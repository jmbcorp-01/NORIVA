"use client";

import { useDeferredValue, useMemo, useRef, useState } from "react";
import { BLANK_LINE, linesWithBlanks } from "@/lib/novel-text";
import { analyzeText, levelInfo, matchKey, sentences, splitGloss, type GlossEntry, type Vocab } from "@/lib/voice";

/** 바꿔 넣을 짝: 활용하는 말은 둘 다 '~하다'일 때만 줄기끼리 바꿔요 (괴이한 → 이상한). 그 밖의 활용형은 제안만 해요 */
function replacement(word: string, easy: string): [string, string] | null {
  if (!easy) return null; // 대표가 쉬운 말 없이 적어 둔 말은 직접 고쳐요
  const conj = (w: string) => w.endsWith("하다") || w.endsWith("스럽다") || w.endsWith("다");
  if (!conj(word)) return [word, easy];
  if (word.endsWith("하다") && easy.endsWith("하다") && word.length > 3) return [word.slice(0, -2), easy.slice(0, -2)];
  return null;
}

/**
 * 웹소설 집필 도우미: 고치는 동안 난이도 게이지가 바로 바뀌고, 목표보다 어려운 말에 밑줄을 그어 쉬운 말을 제안해요.
 * 밑줄 친 말을 누르면 원고 안의 그 말을 모두 쉬운 말로 바꿔요. 계산은 이 화면에서만 해서 돈이 들지 않아요.
 */
export function NovelEditor({ name = "body", defaultValue, target, vocab = null }: { name?: string; defaultValue: string; target: number; vocab?: Vocab | null }) {
  const [text, setText] = useState(defaultValue);
  const ref = useRef<HTMLTextAreaElement>(null);
  const deferred = useDeferredValue(text);
  const a = useMemo(() => analyzeText(deferred, target, vocab), [deferred, target, vocab]);
  const info = levelInfo(target);
  // 목표보다 어려운 말만 밑줄 (뜻풀이 대신 쉬운 말을 담아요). 어휘를 따로 정했으면 그 기준과 대표 단어 목록을 따라요
  const marks: GlossEntry[] = useMemo(
    () => a.hard_words.map((w) => ({ term: w.word, meaning: w.easy || "쉬운 말로 바꿔 주세요", key: matchKey(w.word) })).sort((x, y) => y.key.length - x.key.length),
    [a],
  );
  // 미리 보기는 독자 화면과 같은 기준: 평소보다 더 띄운 빈 줄은 빈 줄로 보여요
  const paragraphs = useMemo(() => linesWithBlanks(deferred), [deferred]);
  const blankCount = paragraphs.filter((p) => p === BLANK_LINE).length;
  const replaceAll = (key: string, easy: string) => {
    setText((t) => t.split(key).join(easy));
    ref.current?.focus();
  };
  const pos = (x: number) => `${((x - 1) / 4) * 100}%`;
  const tone = a.status === "hard" ? "text-plum" : a.status === "easy" ? "text-indigo" : "text-pine";
  return (
    <div className="space-y-2">
      <div className="sticky top-0 z-10 rounded-[5px] border border-line bg-paper-raised px-3 py-2 text-[12px]">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-medium">난이도 게이지</span>
          <span className="tabular-nums">어림 {a.score.toFixed(1)}단계</span>
          <span className="text-ink-faint">/ 목표 {a.goal ?? target}단계{a.vocab_target !== undefined ? ` (문장 ${target} · 어휘 ${a.vocab_target})` : ""}</span>
          <span className={`font-medium ${tone}`}>{a.status === "hard" ? "목표보다 어려워요" : a.status === "easy" ? "목표보다 쉬워요" : "목표에 맞아요"}</span>
          <span className="text-ink-faint">
            평균 {a.avg_sentence}자 (목표 {info.avgSentence}자) · 긴 문장 {a.long_sentences}개 · 어려운 말 {a.hard_words.reduce((n, w) => n + w.count, 0)}개
          </span>
        </p>
        <div className="relative mx-1 mt-2 h-1.5 rounded-full bg-paper-sunk" aria-hidden="true">
          <span className="absolute -top-[3px] h-3 w-3 -translate-x-1/2 rounded-full bg-ink transition-[left]" style={{ left: pos(a.score) }} />
          <span className="absolute top-1.5 -translate-x-1/2 text-[9px] text-ink-soft" style={{ left: pos(a.goal ?? target) }}>
            ▲
          </span>
        </div>
      </div>
      <textarea
        ref={ref}
        name={name}
        rows={16}
        value={text}
        onChange={(e) => setText(e.target.value)}
        className="w-full rounded-[5px] border border-line-strong bg-paper-raised px-3 py-2 font-mono text-[13px] leading-relaxed focus:border-indigo focus:outline-none"
      />
      <p className="text-[11px] text-ink-faint">
        문단 사이를 더 띄우려면 엔터를 한 번 더 눌러 빈 줄을 넣으세요. 평소 문단 사이보다 더 넣은 빈 줄만큼 독자 화면에서도 띄워요 (한 곳에 3줄까지).
        {blankCount ? ` 지금 더 띄운 빈 줄 ${blankCount}줄.` : ""}
      </p>
      {marks.length ? (
        <div className="rounded-[5px] bg-paper-sunk px-3 py-2 text-[12px]">
          <p className="mb-1 text-ink-soft">목표보다 어려운 말이에요. 누르면 원고의 그 말을 모두 쉬운 말로 바꿔요. 노란 문단에는 긴 문장이 있어요.</p>
          <div className="flex flex-wrap gap-1.5">
            {a.hard_words.map((w) => {
              const pair = replacement(w.word, w.easy);
              return (
                <button
                  key={w.word}
                  type="button"
                  disabled={!pair}
                  onClick={() => pair && replaceAll(pair[0], pair[1])}
                  className="min-h-[32px] rounded-full border border-line-strong bg-paper-raised px-2.5 hover:border-ink disabled:cursor-default disabled:hover:border-line-strong"
                  title={pair ? `${w.word} → ${w.easy} (모두 바꾸기)` : "어미가 바뀌는 말이라 직접 고쳐 주세요"}
                >
                  <span className="underline decoration-plum decoration-wavy underline-offset-4">{w.word}</span>
                  {w.count > 1 ? <span className="text-ink-faint">×{w.count}</span> : null} → {w.easy}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
      <details className="rounded-[5px] border border-line px-3 py-2">
        <summary className="cursor-pointer text-[12px] text-ink-soft">미리 보기 (문단 간격, 어려운 말, {info.maxSentence}자 넘는 문장)</summary>
        <div className="mt-2 max-h-[420px] space-y-2 overflow-y-auto text-[14px] leading-[1.8]">
          {paragraphs.map((p, i) =>
            p === BLANK_LINE ? (
              <div key={i} aria-label="빈 줄" title="일부러 띄운 빈 줄" className="h-[1.8em] border-l-2 border-dashed border-line-strong" />
            ) : (
              <p key={i} className={sentences(p).some((x) => [...x].length > info.maxSentence) ? "bg-ochre-soft" : ""}>
                {splitGloss(p, marks, true).map((x, j) =>
                  x.g ? (
                    <mark key={j} title={`쉬운 말: ${x.g.meaning}`} className="bg-transparent text-ink underline decoration-plum decoration-wavy underline-offset-4">
                      {x.t}
                    </mark>
                  ) : (
                    <span key={j}>{x.t}</span>
                  ),
                )}
              </p>
            ),
          )}
        </div>
      </details>
    </div>
  );
}
