import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { PromoLang, PromoShot } from "@/db/schema";
import { AutoRefresh } from "@/components/auto-refresh";
import { ErrorNotice } from "@/components/error-notice";
import { JobProgressBar } from "@/components/job-progress";
import { Badge, Button, Card, Input, Notice, PageHeader, Textarea } from "@/components/ui";
import { mediaUrl } from "@/lib/media";
import { FORMAT_LABEL, type SeriesFormat } from "@/lib/pipeline";
import { typicalSeconds, type JobView } from "@/lib/progress";
import {
  PROMO_BUDGET_USD,
  PROMO_LANGS,
  PROMO_MOODS,
  PROMO_STATUS_LABEL,
  TTS_PRICE_PER_1K,
  ctaStale,
  estimateRender,
  estimateShots,
  isMood,
  moodOf,
  moodSample,
  PROMO_VOICES,
  voiceName,
  voiceOf,
  voiceSample,
  withFreeCta,
  withGenreMood,
  type PromoMood,
} from "@/lib/promo";
import type { PromoState } from "@/db/schema";
import { activePromoJob, lastPromoJob, latestPromo } from "@/lib/promo-store";
import { decidePromo, redoPromoShots, savePromo, startPromo } from "../../../../promo-actions";
import { RenderButton } from "./render-button";

const KIND_LABEL: Record<PromoShot["kind"], string> = { cover: "표지", character: "인물", scene: "장면" };
const LANG_LABEL: Record<PromoLang, string> = { en: "영어판", ko: "한국어판" };
const STATUS_TONE = { drafting: "indigo", picking: "ochre", rendering: "indigo", review: "seal", approved: "pine", rejected: "neutral", failed: "plum" } as const;

/** 홍보 영상 (docs/09-promo.md): 콘티와 컷을 보고 고른 뒤, 고른 컷만 움직이는 영상으로 만들고, 보고 승인해요. */
export default async function PromoPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; saved?: string; started?: string }>;
}) {
  const { id } = await params;
  const { error, saved, started } = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const [s] = await db.select().from(schema.series).where(eq(schema.series.id, id));
  if (!s) notFound();
  const format = (s.format ?? "webtoon") as SeriesFormat;
  const [promo, active, last] = await Promise.all([latestPromo(id), activePromoJob(id), lastPromoJob(id)]);
  const typical = active ? await typicalSeconds([active.type]) : {};
  const sale = { paid: s.paid, freeEpisodes: s.freeEpisodes, isDummy: s.isDummy };
  // 끝 화면은 '판매 관리'의 무료 회차 설정을 따라요 (작업기 align_cta와 같게)
  const endStale = ctaStale(promo?.state ?? {}, sale);
  const st = withFreeCta(withGenreMood(promo?.state ?? {}, s.genre), sale);
  const plan = st.plan;
  const shots = st.shots ?? [];
  const busy = !!active;
  const est = estimateRender(st);
  const shotsEst = estimateShots(format);
  const clipless = shots.filter((x) => x.still && !x.clip).map((x) => x.id);
  const voiceUsd = (est.chars / 1000) * TTS_PRICE_PER_1K;
  const coverChanged = !!promo && !!s.coverUrl && promo.coverKey !== s.coverUrl;
  const base = `/studio/series/${id}`;

  return (
    <>
      <AutoRefresh active={busy} seconds={10} />
      <PageHeader
        title="홍보 영상"
        sub={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <Link href={base} className="text-indigo underline-offset-4 hover:underline">
              {s.title}
            </Link>
            <Badge>{FORMAT_LABEL[format]}</Badge>
            {promo ? <Badge tone={STATUS_TONE[promo.status]}>{PROMO_STATUS_LABEL[promo.status]}</Badge> : null}
            {promo ? <span className="ml-2 text-ink-faint">지금까지 ${(st.spent ?? 0).toFixed(2)} / 한도 ${PROMO_BUDGET_USD}</span> : null}
          </span>
        }
      />
      <ErrorNotice>{error}</ErrorNotice>
      {saved ? <p className="mb-3 text-[12px] text-pine">저장했어요.</p> : null}
      {started && busy ? <p className="mb-3 text-[12px] text-pine">시작했어요. 이 화면은 저절로 새로고침돼요.</p> : null}

      <p className="mb-5 max-w-3xl text-[13px] leading-relaxed text-ink-soft">
        쇼츠·틱톡용 세로 예고편(약 25초)을 영어판과 한국어판으로 만들어요. ① AI가 콘티를 쓰고 컷마다 정지 그림을 그려요 (약 ${shotsEst.low}~
        {shotsEst.high}). ② 쓸 컷을 고르고 내레이션을 고쳐요. ③ 고른 컷만 5초씩 움직이는 영상으로 만들고 목소리를 입혀요 (컷당 $0.56). ④ 보고 승인하면 작품
        상세 페이지에 붙어요.
      </p>

      {active ? (
        <Card className="mb-6 px-4 py-3">
          <JobProgressBar job={active as JobView} typical={typical[active.type]} />
          <p className="mt-2 text-[12px] text-ink-faint">
            {active.type === "promo_render" ? "영상 만들기는 보통 10~20분 걸려요." : "컷 그리기는 보통 3~6분 걸려요."} 창을 닫아도 계속돼요.
          </p>
        </Card>
      ) : null}

      {promo?.error && !busy ? <Notice tone="plum">멈춘 이유: {promo.error}</Notice> : null}
      {!busy && last?.status === "failed" && !promo?.error ? <Notice tone="plum">마지막 작업 실패: {last.error}</Notice> : null}
      {st.musicNote ? (
        <Notice tone="ochre">
          배경음악을 만들지 못해 낮은 울림 소리로 대신했어요. ElevenLabs 키에 Music 권한을 켜면 다음 영상부터 음악이 들어가요.
        </Notice>
      ) : null}
      {endStale && plan ? (
        <Notice tone="ochre">
          무료 회차 설정이 바뀌어서, 만들어 둔 영상의 끝 화면({promo?.state.plan?.cta.ko})이 지금 설정({plan.cta.ko})과 달라요. 아래 &lsquo;고른 컷으로 영상
          만들기&rsquo;를 다시 누르면 컷 영상은 그대로 두고 끝 화면과 내레이션만 새로 만들어요 (약 ${voiceUsd.toFixed(2)}). 승인하면 상세 페이지 예고편도 바뀌어요.{" "}
          <Link href="/studio/store" className="text-indigo underline-offset-4 hover:underline">
            판매 관리
          </Link>
        </Notice>
      ) : null}
      {coverChanged ? (
        <Notice tone="ochre">표지가 바뀌었어요. 새 표지로 다시 만들려면 아래 &lsquo;콘티부터 새로&rsquo;를 눌러 주세요.</Notice>
      ) : null}

      {!promo || (!plan && !busy) ? (
        <Card className="max-w-xl space-y-3 px-4 py-4">
          {!s.coverUrl ? (
            <p className="text-[13px] text-ink-soft">
              표지를 먼저 정해 주세요. 홍보 영상은 표지 그림에서 출발해요.{" "}
              <Link href={`${base}#cover`} className="text-indigo underline-offset-4 hover:underline">
                표지 정하기
              </Link>
            </p>
          ) : (
            <form action={startPromo} className="space-y-2">
              <input type="hidden" name="seriesId" value={id} />
              <Input name="direction" placeholder="원하는 느낌 (비워도 돼요. 예: 주인공 얼굴은 마지막에만, 바다 장면 위주)" className="w-full" aria-label="홍보 영상 요청" />
              <Button type="submit" variant="primary" disabled={busy}>
                콘티와 컷 그리기 · 약 ${shotsEst.low}~{shotsEst.high}
              </Button>
            </form>
          )}
        </Card>
      ) : null}

      {promo && plan ? (
        <div className="space-y-8">
          {st.outputs?.en ? <Outputs promoId={promo.id} seriesId={id} state={st} status={promo.status} busy={busy} /> : null}

          <section>
            <h2 className="mb-1 text-[14px] font-semibold">콘티</h2>
            <p className="mb-3 text-[13px] text-ink-soft">
              {plan.title.en} / {plan.title.ko} · {plan.tagline.en} · 끝 화면: {plan.cta.en} / {plan.cta.ko}{" "}
              <Link href="/studio/store" className="text-[12px] text-indigo underline-offset-4 hover:underline">
                (무료 회차는 판매 관리에서 바꿔요)
              </Link>
            </p>
            {(st.cast ?? []).length ? (
              <div className="mb-4">
                <p className="mb-2 text-[12px] font-medium text-ink-soft">
                  등장인물 {format === "novel" ? "(웹소설은 표지 화풍으로 인물 카드를 새로 그려요)" : "(잠근 인물 시트를 그대로 써요)"}
                </p>
                <div className="flex flex-wrap gap-3">
                  {(st.cast ?? []).map((c) => (
                    <div key={c.name} className="w-28 text-[12px]">
                      {c.image ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={mediaUrl(c.image)} alt={c.name} className="aspect-[3/4] w-full rounded-[4px] border border-line object-cover" loading="lazy" />
                      ) : (
                        <div className="flex aspect-[3/4] w-full items-center justify-center rounded-[4px] border border-dashed border-line p-2 text-center text-ink-faint">
                          {c.error ? "못 그렸어요" : "준비 중"}
                        </div>
                      )}
                      <p className="mt-1 font-medium">{c.name}</p>
                      {c.source === "card" && !busy ? (
                        <label className="flex items-center gap-1 text-ink-faint">
                          <input type="checkbox" form="promo-form" name="redoCast" value={c.name} /> 다시 그리기
                        </label>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            <form id="promo-form" action={savePromo} className="space-y-4">
              <input type="hidden" name="seriesId" value={id} />
              <input type="hidden" name="promoId" value={promo.id} />
              <VoicePicker state={st} busy={busy} />
              <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {shots.map((x, i) => (
                  <li key={x.id}>
                    <Card className="space-y-2 px-3 py-3">
                      <div className="flex items-center justify-between text-[12px]">
                        <span className="font-medium">
                          컷 {i + 1} <Badge tone={x.kind === "character" ? "indigo" : "neutral"}>{KIND_LABEL[x.kind]}</Badge>
                        </span>
                        {x.clip ? <span className="text-pine">영상 있음</span> : x.clipError ? <span className="text-plum" title={x.clipError}>영상 실패 (정지 그림으로)</span> : null}
                      </div>
                      {x.clip ? (
                        <video src={mediaUrl(x.clip)} poster={x.still ? mediaUrl(x.still) : undefined} controls muted playsInline preload="none" className="aspect-[3/4] w-full rounded-[4px] border border-line bg-black object-cover" />
                      ) : x.still ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={mediaUrl(x.still)} alt={`컷 ${i + 1}`} className="aspect-[3/4] w-full rounded-[4px] border border-line object-cover" loading="lazy" />
                      ) : (
                        <div className="flex aspect-[3/4] w-full items-center justify-center rounded-[4px] border border-dashed border-line p-3 text-center text-[12px] text-ink-faint">
                          {x.stillError ? `못 그렸어요: ${x.stillError.slice(0, 80)}` : "그리는 중"}
                        </div>
                      )}
                      {x.characters.length ? <p className="text-[11.5px] text-ink-faint">나오는 인물: {x.characters.join(", ")}</p> : null}
                      <details className="text-[11.5px] text-ink-faint">
                        <summary className="cursor-pointer">그림·움직임 지시 보기</summary>
                        <p className="mt-1 leading-relaxed">{x.prompt}</p>
                        <p className="mt-1 leading-relaxed">움직임: {x.motion}</p>
                      </details>
                      {PROMO_LANGS.map((lang) => (
                        <label key={lang} className="block text-[11.5px] text-ink-soft">
                          {lang === "en" ? "영어 내레이션" : "한국어 내레이션"}
                          <Textarea name={`n_${lang}_${x.id}`} defaultValue={x.narration[lang]} rows={2} disabled={busy} className="mt-0.5 w-full text-[13px]" />
                        </label>
                      ))}
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px]">
                        <label className="inline-flex items-center gap-1.5 font-medium">
                          <input type="checkbox" name="pick" value={x.id} defaultChecked={!!x.picked} disabled={!x.still || busy} /> 영상에 넣기
                        </label>
                        {x.kind !== "cover" && !busy ? (
                          <label className="inline-flex items-center gap-1.5 text-ink-faint">
                            <input type="checkbox" name="redoShot" value={x.id} /> 다시 그리기
                          </label>
                        ) : null}
                      </div>
                    </Card>
                  </li>
                ))}
              </ol>
              {!busy ? (
                <div className="flex flex-wrap items-start gap-3">
                  <RenderButton clipless={clipless} voiceUsd={voiceUsd} spent={st.spent ?? 0} budget={PROMO_BUDGET_USD} />
                  <Button type="submit">고른 것·내레이션 저장</Button>
                  <Button type="submit" formAction={redoPromoShots}>
                    체크한 컷·인물 다시 그리기 · 한 장 $0.15
                  </Button>
                </div>
              ) : null}
            </form>
          </section>

          {!busy ? (
            <section className="max-w-xl">
              <details>
                <summary className="cursor-pointer text-[13px] font-medium text-ink-soft">콘티부터 새로 만들기</summary>
                <form action={startPromo} className="mt-2 space-y-2">
                  <input type="hidden" name="seriesId" value={id} />
                  <Input name="direction" placeholder="바꾸고 싶은 점 (예: 더 무섭게, 인물 컷은 둘만)" className="w-full" aria-label="새 콘티 요청" />
                  <Button type="submit" variant="danger">
                    콘티부터 새로 · 약 ${shotsEst.low}~{shotsEst.high}
                  </Button>
                  <p className="text-[11.5px] text-ink-faint">지금 컷·영상은 버리고 새로 그려요. 승인해 둔 영상은 새 영상을 승인할 때까지 상세 페이지에 그대로 있어요.</p>
                </form>
              </details>
            </section>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/** 내레이션 분위기와 목소리. 미리 듣기로 들어 보고 고를 수 있어요. 바꾸면 다음 영상 만들기 때 내레이션 전체를 다시 읽어요 */
function VoicePicker({ state, busy }: { state: PromoState; busy: boolean }) {
  const ai = isMood(state.plan?.mood) ? state.plan.mood : null;
  const chosen = state.voiceChoice?.mood ?? "";
  const moods = Object.entries(PROMO_MOODS) as [PromoMood, (typeof PROMO_MOODS)[PromoMood]][];
  const mood = moodOf(state);
  return (
    <Card className="space-y-3 px-4 py-3">
      <div>
        <h3 className="text-[13px] font-semibold">내레이션 분위기</h3>
        <p className="mt-0.5 text-[12px] text-ink-soft">
          {ai ? `작품 장르에 맞춰 '${PROMO_MOODS[ai].label}'(으)로 정했어요. ` : ""}
          분위기마다 어울리는 목소리와 말투로 읽고, 배경음악도 맞춰요. 바꾸면 다음 영상 만들기 때 내레이션을 다시 읽어요 (두 언어 합쳐 약 $0.1).
        </p>
      </div>
      <fieldset disabled={busy} className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        <label className="flex items-start gap-2 rounded-[4px] border border-line px-3 py-2 text-[12.5px]">
          <input type="radio" name="mood" value="" defaultChecked={!chosen} className="mt-0.5" />
          <span>
            <span className="font-medium">AI 선택 따르기</span>
            {ai ? <span className="block text-ink-faint">{PROMO_MOODS[ai].label}</span> : null}
          </span>
        </label>
        {moods.map(([key, m]) => (
          <label key={key} className="flex items-start gap-2 rounded-[4px] border border-line px-3 py-2 text-[12.5px]">
            <input type="radio" name="mood" value={key} defaultChecked={chosen === key} className="mt-0.5" />
            <span className="min-w-0 flex-1 space-y-1">
              <span className="font-medium">
                {m.label}
                {ai === key ? <span className="ml-1 text-ink-faint">(AI 추천)</span> : null}
              </span>
              {PROMO_LANGS.map((lang) => (
                <span key={lang} className="flex items-center gap-1.5 text-[11px] text-ink-faint">
                  {lang === "en" ? "영어" : "한국어"}
                  <audio src={moodSample(key, lang)} controls preload="none" className="h-7 w-full min-w-0" />
                </span>
              ))}
            </span>
          </label>
        ))}
      </fieldset>
      <div className="space-y-2 border-t border-line pt-3">
        <h3 className="text-[13px] font-semibold">목소리</h3>
        <p className="text-[12px] text-ink-soft">
          &lsquo;{PROMO_MOODS[mood].label}&rsquo; 분위기 목소리예요. 자동으로 두면 작품마다 이 중 하나를 골라서 예고편마다 목소리가 달라요. 분위기를 바꾸면 저장한 뒤
          목록이 바뀌어요.
        </p>
        <fieldset disabled={busy} className="grid gap-3 lg:grid-cols-2">
          {PROMO_LANGS.map((lang) => {
            const chosenVoice = state.voiceChoice?.[lang] ?? "";
            const auto = voiceOf({ ...state, voiceChoice: { ...state.voiceChoice, [lang]: undefined } }, lang);
            return (
              <div key={lang} className="space-y-1.5">
                <p className="text-[12px] font-medium">{lang === "en" ? "영어판" : "한국어판"}</p>
                <label className="flex items-center gap-2 rounded-[4px] border border-line px-3 py-2 text-[12.5px]">
                  <input type="radio" name={`voicePick_${lang}`} value="" defaultChecked={!chosenVoice || !voiceName(chosenVoice)} />
                  <span>
                    <span className="font-medium">자동 (작품마다 골라요)</span>
                    {auto && voiceName(auto) ? <span className="ml-1 text-ink-faint">지금: {voiceName(auto)}</span> : null}
                  </span>
                </label>
                {PROMO_VOICES[mood][lang].map((v) => (
                  <label key={v.id} className="flex items-center gap-2 rounded-[4px] border border-line px-3 py-1.5 text-[12.5px]">
                    <input type="radio" name={`voicePick_${lang}`} value={v.id} defaultChecked={chosenVoice === v.id} />
                    <span className="w-40 flex-none truncate sm:w-52" title={v.name}>
                      {v.name}
                    </span>
                    <audio src={voiceSample(v.id)} controls preload="none" className="h-7 w-full min-w-0" />
                  </label>
                ))}
              </div>
            );
          })}
        </fieldset>
        <details className="text-[12px] text-ink-soft">
          <summary className="cursor-pointer">목록에 없는 목소리 직접 넣기 (ElevenLabs 목소리 ID)</summary>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {PROMO_LANGS.map((lang) => {
              const c = state.voiceChoice?.[lang];
              return (
                <label key={lang} className="block">
                  {lang === "en" ? "영어 목소리 ID" : "한국어 목소리 ID"}
                  <Input name={`voice_${lang}`} defaultValue={c && !voiceName(c) ? c : ""} placeholder="비우면 위에서 고른 목소리" disabled={busy} className="mt-0.5 w-full" />
                </label>
              );
            })}
          </div>
        </details>
      </div>
    </Card>
  );
}

function Outputs({
  promoId,
  seriesId,
  state,
  status,
  busy,
}: {
  promoId: string;
  seriesId: string;
  state: NonNullable<Awaited<ReturnType<typeof latestPromo>>>["state"];
  status: keyof typeof PROMO_STATUS_LABEL;
  busy: boolean;
}) {
  const out = state.outputs ?? {};
  const live = state.published?.en?.video === out.en?.video;
  return (
    <section>
      <h2 className="mb-1 text-[14px] font-semibold">완성 영상</h2>
      <p className="mb-3 text-[12.5px] text-ink-soft">
        {state.published
          ? live
            ? "이 영상이 작품 상세 페이지에 보이고 있어요."
            : "상세 페이지에는 예전에 승인한 영상이 보이고 있어요. 아래 새 영상을 승인하면 바뀌어요."
          : "보고 괜찮으면 승인해 주세요. 승인하면 작품 상세 페이지에 붙어요."}
      </p>
      <div className="flex flex-wrap gap-4">
        {PROMO_LANGS.map((lang) => {
          const o = out[lang];
          if (!o) return null;
          const meta = state.plan?.meta?.[lang];
          return (
            <Card key={lang} className="w-[300px] space-y-2 px-3 py-3">
              <p className="text-[12.5px] font-medium">
                {LANG_LABEL[lang]} · {o.seconds}초
              </p>
              <video src={mediaUrl(o.small)} poster={mediaUrl(o.poster)} controls playsInline preload="none" className="aspect-[9/16] w-full rounded-[4px] bg-black" />
              <div className="flex gap-3 text-[12px]">
                <a href={mediaUrl(o.video)} download className="text-indigo underline-offset-4 hover:underline">
                  원본 받기 (1080p)
                </a>
                <a href={mediaUrl(o.poster)} download className="text-indigo underline-offset-4 hover:underline">
                  표지 이미지
                </a>
              </div>
              {meta ? (
                <details className="text-[12px] text-ink-soft">
                  <summary className="cursor-pointer">쇼츠·틱톡에 올릴 글</summary>
                  <p className="mt-1 font-medium text-ink">{meta.title}</p>
                  <p className="mt-1 whitespace-pre-line">{meta.description}</p>
                  <p className="mt-1 text-indigo">{meta.hashtags.map((h) => `#${h}`).join(" ")}</p>
                </details>
              ) : null}
            </Card>
          );
        })}
      </div>
      {!busy ? (
        <form action={decidePromo} className="mt-3 flex flex-wrap gap-2">
          <input type="hidden" name="seriesId" value={seriesId} />
          <input type="hidden" name="promoId" value={promoId} />
          {status === "review" ? (
            <>
              <Button type="submit" name="decision" value="approve" variant="primary">
                승인하고 상세 페이지에 붙이기
              </Button>
              <Button type="submit" name="decision" value="reject">
                다시 만들게요
              </Button>
            </>
          ) : null}
          {state.published ? (
            <Button type="submit" name="decision" value="unpublish" variant="danger">
              상세 페이지에서 내리기
            </Button>
          ) : null}
        </form>
      ) : null}
    </section>
  );
}
