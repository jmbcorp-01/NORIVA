"use client";

import { useState } from "react";
import { LEVEL_KEYS, levelInfo, levelWarning, recommendLevel, STYLE_KEYS, VOICE_STYLES, type VoiceStyle } from "@/lib/voice";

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
}: {
  name?: string;
  defaultLevel?: number;
  /** 고정된 연령 등급 (작품 설정 화면) */
  ageRating?: string;
  /** 새 작품 화면: 연령 등급도 여기서 같이 골라요. 고르면 추천 난이도로 바꿔 줘요 */
  ageName?: string;
  webtoon?: boolean;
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
    </div>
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
