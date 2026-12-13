"use client";

import { useState } from "react";
import {
  avoidedWords,
  LEVEL_KEYS,
  levelInfo,
  levelWarning,
  recommendLevel,
  STYLE_KEYS,
  VOCAB_KIND_KEYS,
  VOCAB_KINDS,
  VOCAB_MODES,
  vocabOf,
  VOICE_STYLES,
  type VocabMode,
  type VocabSettings,
  type VoiceStyle,
} from "@/lib/voice";

const AGE: [string, string][] = [
  ["all", "전체 이용가"],
  ["12", "12세 이용가"],
  ["15", "15세 이용가"],
];

/** 어휘 난이도 5단계 고르기. 고른 단계의 기준(문장 길이, 한자어, 전문용어, 말풍선 글자 수)을 바로 보여 줘요. */
export function LevelPicker({
  name = "level",
  defaultLevel,
  ageRating,
  ageName,
  webtoon = true,
  vocab,
}: {
  name?: string;
  defaultLevel?: number;
  /** 고정된 연령 등급 (작품 설정 화면) */
  ageRating?: string;
  /** 새 작품 화면: 연령 등급도 여기서 같이 골라요. 고르면 추천 난이도로 바꿔 줘요 */
  ageName?: string;
  webtoon?: boolean;
  /** 작품 설정 화면: 어휘 세부 조정을 같이 보여 줘요 (저장된 값) */
  vocab?: VocabSettings | null;
}) {
  const [age, setAge] = useState(ageRating ?? "15");
  const [level, setLevel] = useState(defaultLevel ?? recommendLevel(age));
  const [touched, setTouched] = useState(defaultLevel !== undefined);
  const info = levelInfo(level);
  const rec = recommendLevel(age);
  const warn = levelWarning(age, level);
  return (
    <div className="space-y-2">
      {ageName ? (
        <label className="block">
          <span className="mb-1.5 block text-[12px] font-medium text-ink-soft">
            연령 등급 <span className="ml-1.5 font-normal text-ink-faint">19세 작품은 만들지 않아요 (docs/07)</span>
          </span>
          <select
            name={ageName}
            value={age}
            onChange={(e) => {
              setAge(e.target.value);
              if (!touched) setLevel(recommendLevel(e.target.value));
            }}
            className="h-9 w-full rounded-[5px] border border-line-strong bg-paper-raised px-3 text-[14px]"
          >
            {AGE.map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <fieldset>
        <legend className="mb-1.5 text-[12px] font-medium text-ink-soft">
          어휘 난이도 <span className="ml-1.5 font-normal text-ink-faint">연령 등급에 맞는 추천: {rec}단계</span>
        </legend>
        <div className="grid grid-cols-5 gap-1">
          {LEVEL_KEYS.map((k) => (
            <label
              key={k}
              className="flex min-h-[44px] cursor-pointer flex-col items-center justify-center rounded-[5px] border border-line px-1 text-center text-[12px] has-[:checked]:border-ink has-[:checked]:bg-paper-sunk"
            >
              <input
                type="radio"
                name={name}
                value={k}
                checked={level === k}
                onChange={() => {
                  setLevel(k);
                  setTouched(true);
                }}
                className="sr-only"
              />
              <span className="font-semibold">{k}단계</span>
              <span className="text-[10.5px] text-ink-faint">{levelInfo(k).label.split(" · ")[1]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="rounded-[5px] bg-paper-sunk px-3 py-2 text-[12px] leading-relaxed text-ink-soft">
        <p className="font-medium text-ink">{info.reader}</p>
        <p>
          문장 평균 {info.avgSentence}자 안팎 (한 문장 {info.maxSentence}자까지)
          {webtoon ? ` · 말풍선 ${info.bubble}자, 내레이션 ${info.narration}자까지` : ""}
        </p>
        <p>한자어: {info.hanja}</p>
        <p>전문용어·고어: {info.jargon}</p>
        {warn ? <p className="mt-1 text-plum">{warn}</p> : null}
      </div>
      {vocab !== undefined ? <VocabControls sentenceLevel={level} saved={vocab ?? {}} /> : null}
    </div>
  );
}

/**
 * 어휘 세부 조정: 문장 길이는 고른 단계 그대로 두고 낱말 수준만 따로 정해요.
 * 예) 문장은 3단계(성인), 어휘는 2단계 → 성인다운 호흡에 쉬운 낱말.
 * 고르는 대로 '이 설정에서 피할 말'을 바로 보여 줘요 (사전만 보는 계산이라 돈이 들지 않아요).
 */
function VocabControls({ sentenceLevel, saved }: { sentenceLevel: number; saved: VocabSettings }) {
  const [vLevel, setVLevel] = useState<string>(saved.level ? String(saved.level) : "");
  const [modes, setModes] = useState<Record<string, VocabMode>>(
    Object.fromEntries(VOCAB_KIND_KEYS.map((k) => [k, saved[k] ?? "level"])) as Record<string, VocabMode>,
  );
  const [keepText, setKeepText] = useState((saved.keep ?? []).join(", "));
  const keep = keepText.split(/[,\n]/).map((w) => w.trim()).filter(Boolean);
  const vocab = vocabOf({ level: sentenceLevel, vocab: { ...(vLevel ? { level: Number(vLevel) } : {}), ...modes, keep } as VocabSettings })!;
  const avoided = avoidedWords(vocab);
  const byKind = VOCAB_KIND_KEYS.map((k) => ({ k, words: avoided.filter((w) => VOCAB_KINDS[k].kinds.includes(w.kind)) }));
  const changed = !!vLevel || VOCAB_KIND_KEYS.some((k) => modes[k] !== "level") || keep.length > 0 || (saved.simplify ?? []).length > 0;
  return (
    <details open={changed} className="rounded-[5px] border border-line px-3 py-2.5 text-[12.5px]">
      <summary className="cursor-pointer font-medium">
        어휘 세부 조정{" "}
        <span className="font-normal text-ink-faint">
          {changed ? `문장 ${sentenceLevel}단계 · 어휘 ${vocab.level}단계` : "문장은 그대로 두고 낱말만 쉽게 (선택)"}
        </span>
      </summary>
      <div className="mt-3 space-y-3">
        <label className="block">
          <span className="mb-1 block text-[12px] font-medium text-ink-soft">어휘 수준</span>
          <select
            name="vocab_level"
            value={vLevel}
            onChange={(e) => setVLevel(e.target.value)}
            className="h-9 w-full rounded-[5px] border border-line-strong bg-paper-raised px-3 text-[14px]"
          >
            <option value="">문장 단계와 같게 ({sentenceLevel}단계)</option>
            {LEVEL_KEYS.map((k) => (
              <option key={k} value={k}>
                {levelInfo(k).label}
                {k < sentenceLevel ? " · 문장보다 쉬운 낱말" : k > sentenceLevel ? " · 문장보다 어려운 낱말" : ""}
              </option>
            ))}
          </select>
          <span className="mt-1 block text-[11.5px] text-ink-faint">
            문장 길이는 {sentenceLevel}단계(평균 {levelInfo(sentenceLevel).avgSentence}자) 그대로, 낱말은 {levelInfo(vocab.level).reader.replace(/ 글$/, "")} 수준으로 써요.
          </span>
        </label>
        <div className="space-y-1.5">
          <span className="block text-[12px] font-medium text-ink-soft">말의 종류마다</span>
          {VOCAB_KIND_KEYS.map((k) => (
            <div key={k} className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="w-[92px] shrink-0 text-[12.5px]">{VOCAB_KINDS[k].label}</span>
              <div className="flex gap-1" role="radiogroup" aria-label={VOCAB_KINDS[k].label}>
                {(Object.keys(VOCAB_MODES) as VocabMode[]).map((m) => (
                  <label
                    key={m}
                    className="flex min-h-[32px] cursor-pointer items-center rounded-full border border-line px-2.5 text-[12px] has-[:checked]:border-ink has-[:checked]:bg-paper-sunk"
                  >
                    <input type="radio" name={`vocab_${k}`} value={m} checked={modes[k] === m} onChange={() => setModes({ ...modes, [k]: m })} className="sr-only" />
                    {VOCAB_MODES[m]}
                  </label>
                ))}
              </div>
              <span className="text-[11px] text-ink-faint">
                {VOCAB_KINDS[k].hint} · 피할 말 {byKind.find((x) => x.k === k)!.words.length}개
              </span>
            </div>
          ))}
          <p className="text-[11px] text-ink-faint">더 쉽게 = 어휘 단계보다 한 단계 쉽게, 그대로 = 분위기를 살리려고 일부러 쓰는 말이라 바꾸지 않아요 (사극의 고어 등).</p>
        </div>
        <label className="block">
          <span className="mb-1 block text-[12px] font-medium text-ink-soft">
            늘 쉬운 말로 바꿀 말 <span className="font-normal text-ink-faint">한 줄에 하나, &lsquo;상념→생각&rsquo;처럼. 쉬운 말은 비워도 돼요</span>
          </span>
          <textarea
            name="vocab_simplify"
            rows={3}
            defaultValue={(saved.simplify ?? []).map((p) => (p.easy ? `${p.word}→${p.easy}` : p.word)).join("\n")}
            placeholder={"상념→생각\n일별→힐끗 봄"}
            className="w-full rounded-[5px] border border-line-strong bg-paper-raised px-3 py-2 text-[13px]"
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-[12px] font-medium text-ink-soft">
            바꾸지 말 말 <span className="font-normal text-ink-faint">작품 용어처럼 어려워도 그대로 쓸 말. 쉼표로 나눠요</span>
          </span>
          <input
            name="vocab_keep"
            value={keepText}
            onChange={(e) => setKeepText(e.target.value)}
            placeholder="포도청, 무녀"
            className="h-9 w-full rounded-[5px] border border-line-strong bg-paper-raised px-3 text-[13px]"
          />
        </label>
        <div className="rounded-[5px] bg-paper-sunk px-3 py-2 text-[12px] text-ink-soft">
          <p className="font-medium text-ink">이 설정에서 쉬운 말로 바꿀 사전 말 {avoided.length}개</p>
          <p className="mt-0.5">
            {avoided
              .slice(0, 14)
              .map((w) => `${w.word}→${w.easy}`)
              .join(", ")}
            {avoided.length > 14 ? " …" : ""}
          </p>
          <p className="mt-1 text-[11px] text-ink-faint">앞으로 쓰는 회차부터 적용돼요. 이미 공개한 회차는 그대로예요. 회차당 비용은 늘지 않아요.</p>
        </div>
      </div>
    </details>
  );
}

/** 문체 고르기 (작품 톤 따름 + 여섯 가지) */
export function StylePicker({ name = "style", defaultStyle = "", allowInherit = false }: { name?: string; defaultStyle?: VoiceStyle | ""; allowInherit?: boolean }) {
  const [style, setStyle] = useState<string>(defaultStyle);
  return (
    <div>
      <select
        name={name}
        value={style}
        onChange={(e) => setStyle(e.target.value)}
        className="h-9 w-full rounded-[5px] border border-line-strong bg-paper-raised px-3 text-[14px]"
      >
        <option value="">{allowInherit ? "작품 기본값 따름" : "작품 톤 따름 (따로 정하지 않음)"}</option>
        {STYLE_KEYS.map((k) => (
          <option key={k} value={k}>
            {VOICE_STYLES[k].label}
          </option>
        ))}
      </select>
      {style ? <p className="mt-1 text-[11.5px] text-ink-faint">{VOICE_STYLES[style as VoiceStyle].desc}</p> : null}
    </div>
  );
}
