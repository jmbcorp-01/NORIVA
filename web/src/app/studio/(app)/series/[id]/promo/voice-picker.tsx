"use client";

import { useState } from "react";
import type { PromoLang, PromoState } from "@/db/schema";
import { Card, Input } from "@/components/ui";
import { PROMO_LANGS, PROMO_MOODS, PROMO_VOICES, isMood, voiceName, voiceSample, type PromoMood } from "@/lib/promo";

const LANG_LABEL: Record<PromoLang, string> = { en: "영어판", ko: "한국어판" };

/**
 * 내레이션 고르기: ① 분위기(말투·배경음악) → ② 그 분위기로 읽는 목소리.
 * 분위기를 누르면 아래 목소리 목록이 바로 그 분위기 것으로 바뀌어요. 미리 듣기는 그 분위기 말투로 녹음돼 있어요.
 * 저장은 감춘 칸(mood, voicePick_en/ko)으로 해요. 바꾸면 다음 영상 만들기 때 내레이션을 다시 읽어요.
 */
export function VoicePicker({ state, busy }: { state: PromoState; busy: boolean }) {
  const ai: PromoMood | null = isMood(state.plan?.mood) ? state.plan.mood : null;
  const [mood, setMood] = useState<PromoMood | "">(isMood(state.voiceChoice?.mood) ? state.voiceChoice.mood : "");
  const shown: PromoMood = mood || ai || "mystic";
  const listed = (lang: PromoLang) => {
    const c = state.voiceChoice?.[lang];
    return c && PROMO_VOICES[shown][lang].some((v) => v.id === c) ? c : "";
  };
  const [voice, setVoice] = useState<Record<PromoLang, string>>({ en: listed("en"), ko: listed("ko") });
  const pickMood = (m: PromoMood | "") => {
    setMood(m);
    // 다른 분위기의 목소리는 그 분위기 목록에 없으니 '자동'으로 돌려요
    const next: PromoMood = m || ai || "mystic";
    setVoice((v) => ({
      en: PROMO_VOICES[next].en.some((x) => x.id === v.en) ? v.en : "",
      ko: PROMO_VOICES[next].ko.some((x) => x.id === v.ko) ? v.ko : "",
    }));
  };
  const pick = state.voicePick?.mood === shown ? state.voicePick : undefined;
  const typed = (lang: PromoLang) => {
    const c = state.voiceChoice?.[lang];
    return c && !voiceName(c) ? c : "";
  };
  const chip = (active: boolean) =>
    `rounded-full border px-3 py-1.5 text-[12.5px] ${active ? "border-ink bg-ink text-paper" : "border-line bg-paper-raised text-ink-soft hover:border-line-strong"}`;

  return (
    <Card className="space-y-4 px-4 py-3">
      <input type="hidden" name="mood" value={mood} />
      {PROMO_LANGS.map((lang) => (
        <input key={lang} type="hidden" name={`voicePick_${lang}`} value={voice[lang]} />
      ))}

      <section>
        <h3 className="text-[13px] font-semibold">① 분위기</h3>
        <p className="mt-0.5 text-[12px] text-ink-soft">말투와 배경음악이 정해져요. 누가 읽을지는 아래 ②에서 골라요.</p>
        <div className="mt-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label="분위기">
          <button type="button" disabled={busy} role="radio" aria-checked={!mood} onClick={() => pickMood("")} className={chip(!mood)}>
            장르에 맞춰 자동{ai ? ` (${PROMO_MOODS[ai].label})` : ""}
          </button>
          {(Object.keys(PROMO_MOODS) as PromoMood[]).map((m) => (
            <button key={m} type="button" disabled={busy} role="radio" aria-checked={mood === m} onClick={() => pickMood(m)} className={chip(mood === m)}>
              {PROMO_MOODS[m].label}
            </button>
          ))}
        </div>
      </section>

      <section>
        <h3 className="text-[13px] font-semibold">② &lsquo;{PROMO_MOODS[shown].label}&rsquo; 목소리</h3>
        <p className="mt-0.5 text-[12px] text-ink-soft">
          미리 듣기는 이 분위기 말투로 읽은 거예요. &lsquo;자동&rsquo;이면 작품마다 이 중 하나를 골라서 예고편마다 목소리가 달라요.
        </p>
        <div className="mt-2 grid gap-3 lg:grid-cols-2">
          {PROMO_LANGS.map((lang) => {
            const autoName = pick?.[lang] ? voiceName(pick[lang]) : null;
            return (
              <div key={lang} className="space-y-1.5" role="radiogroup" aria-label={`${LANG_LABEL[lang]} 목소리`}>
                <p className="text-[12px] font-medium">{LANG_LABEL[lang]}</p>
                <label className="flex items-center gap-2 rounded-[4px] border border-line px-3 py-2 text-[12.5px]">
                  <input type="radio" disabled={busy} checked={!voice[lang]} onChange={() => setVoice((v) => ({ ...v, [lang]: "" }))} />
                  <span>
                    <span className="font-medium">자동</span>
                    {autoName ? <span className="ml-1 text-ink-faint">지금: {autoName}</span> : null}
                  </span>
                </label>
                {PROMO_VOICES[shown][lang].map((v) => (
                  <label key={v.id} className="flex items-center gap-2 rounded-[4px] border border-line px-3 py-1.5 text-[12.5px]">
                    <input type="radio" disabled={busy} checked={voice[lang] === v.id} onChange={() => setVoice((x) => ({ ...x, [lang]: v.id }))} />
                    <span className="w-40 flex-none truncate sm:w-52" title={v.name}>
                      {v.name}
                    </span>
                    <audio src={voiceSample(v.id)} controls preload="none" className="h-7 w-full min-w-0" />
                  </label>
                ))}
              </div>
            );
          })}
        </div>
      </section>

      <details className="text-[12px] text-ink-soft">
        <summary className="cursor-pointer">목록에 없는 목소리 직접 넣기 (ElevenLabs 목소리 ID)</summary>
        <p className="mt-1">넣으면 위 ②보다 먼저 써요. 말투와 음악은 ①의 분위기를 따라요.</p>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {PROMO_LANGS.map((lang) => (
            <label key={lang} className="block">
              {lang === "en" ? "영어 목소리 ID" : "한국어 목소리 ID"}
              <Input name={`voice_${lang}`} defaultValue={typed(lang)} placeholder="비우면 위에서 고른 목소리" disabled={busy} className="mt-0.5 w-full" />
            </label>
          ))}
        </div>
      </details>
      <p className="text-[11.5px] text-ink-faint">바꾸면 &lsquo;고른 것·내레이션 저장&rsquo;을 눌러 주세요. 다음 영상 만들기 때 내레이션만 다시 읽어요 (두 언어 합쳐 약 $0.1).</p>
    </Card>
  );
}
