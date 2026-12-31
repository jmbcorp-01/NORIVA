import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { ErrorNotice } from "@/components/error-notice";
import { Badge, Button, Card, Input, Label, Notice, PageHeader, Select, Textarea } from "@/components/ui";
import { AGE_RATING } from "@/lib/labels";
import { FORMAT_LABEL, type SeriesFormat } from "@/lib/pipeline";
import { LEVEL_KEYS, levelInfo, MOOD_TONE, MOODS, POLITENESS, recommendLevel, TONES, voiceOf, voiceSummary, type SpeechCard } from "@/lib/voice";
import { saveVoice } from "../../../../actions";
import { authorOf } from "@/lib/author";
import { LevelPicker, StylePicker } from "../../level-picker";

const EMPTY_CARD: SpeechCard = { name: "", politeness: "", dialect: "", archaic: false, tics: "", sample: "" };

/** 작품 문체 프로필: 한 번 정하면 모든 회차의 글 단계(플롯, 콘티, 집필, 퇴고, 말풍선 검사)가 따라요. */
export default async function VoicePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const { id } = await params;
  const { error, saved } = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const [s] = await db.select().from(schema.series).where(eq(schema.series.id, id));
  if (!s) notFound();
  const format = (s.format ?? "webtoon") as SeriesFormat;
  const webtoon = format === "webtoon";
  const v = voiceOf(s.brief);
  const author = authorOf(s.brief, format);
  const level = v?.level ?? recommendLevel(s.brief.ageRating);
  // 말투 카드 이름 추천: 승인한 ④+ 인물 시트의 인물 (웹툰)
  const [sheet] = await db
    .select({ body: schema.artifacts.body })
    .from(schema.artifacts)
    .where(and(eq(schema.artifacts.seriesId, id), eq(schema.artifacts.stage, "sheets"), inArray(schema.artifacts.status, ["approved", "edited"])))
    .orderBy(desc(schema.artifacts.createdAt))
    .limit(1);
  const castNames = ((sheet?.body as { characters?: { name?: string; kind?: string }[] } | undefined)?.characters ?? [])
    .filter((c) => (c.kind ?? "person") === "person" && c.name)
    .map((c) => c.name!);
  const cards = [...(v?.speech ?? [])];
  for (const n of castNames) if (!cards.some((c) => c.name === n)) cards.push({ ...EMPTY_CARD, name: n });
  while (cards.length < (v?.speech?.length ?? 0) + 2 || cards.length < 3) cards.push(EMPTY_CARD);
  const part = (p: "dialogue" | "narration" | "sfx") => v?.parts?.[p] ?? {};

  return (
    <>
      <PageHeader
        title="문체·난이도"
        sub={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <Link href={`/studio/series/${id}`} className="text-indigo underline-offset-4 hover:underline">
              {s.title}
            </Link>
            <Badge>{FORMAT_LABEL[format]}</Badge>
            <Badge>{AGE_RATING[s.brief.ageRating]}</Badge>
            {v ? <Badge tone="indigo">{voiceSummary(v)}</Badge> : <Badge tone="ochre">아직 정하지 않음</Badge>}
          </span>
        }
      />
      <ErrorNotice>{error}</ErrorNotice>
      {saved ? <Notice tone="pine">저장했어요. 다음에 만드는 결과부터 반영돼요. 이미 만든 결과는 그대로라, 바꾸려면 그 단계를 다시 생성해 주세요.</Notice> : null}
      {!v ? (
        <Notice tone="ochre">
          아직 문체·난이도를 정하지 않은 작품이에요. 정하기 전까지는 예전처럼 작품 톤만 따라 써요. 연령 등급({AGE_RATING[s.brief.ageRating]})에 맞춰 {recommendLevel(s.brief.ageRating)}단계를 골라 뒀어요.
        </Notice>
      ) : null}

      {format === "novel" ? (
        author ? (
          <Notice tone="indigo">
            작가 스타일 &lsquo;{author.name}&rsquo;을 쓰는 작품이에요. 아래 &lsquo;문체&rsquo;와 &lsquo;내 문체 샘플&rsquo;은 작가 스타일이 대신하고, 어휘 난이도·말투 카드·용어 풀이는 그대로 적용돼요.{" "}
            <Link href={`/studio/series/${id}/author`} className="underline underline-offset-4">
              작가 스타일 보기
            </Link>
          </Notice>
        ) : (
          <Notice tone="neutral">
            웹소설은 <Link href={`/studio/series/${id}/author`} className="font-medium underline underline-offset-4">작가 스타일</Link>로 시점·시제·리듬까지 정할 수 있어요. 같은 장면을 세 문체로 써 보고 고를 수 있어요.
          </Notice>
        )
      ) : null}

      <form action={saveVoice} className="space-y-6">
        <input type="hidden" name="seriesId" value={id} />

        <Card className="px-5 py-5">
          <h2 className="mb-1 text-[14px] font-semibold">작품 기본값</h2>
          <p className="mb-4 text-[12px] text-ink-soft">모든 회차의 {webtoon ? "대본·콘티·말풍선" : "플롯·본문·퇴고"}에 적용돼요. 글 점검에서 문장 길이와 어려운 말을 같이 검사해요 (추가 비용 없음).</p>
          <div className="grid gap-6 md:grid-cols-2">
            <div className="space-y-4">
              <label className="block">
                <Label>문체</Label>
                <StylePicker defaultStyle={v?.style ?? ""} />
              </label>
              <label className="block">
                <Label hint="2,000자까지. 이 글의 문장 길이·어미·리듬을 따라 써요. 내용은 베끼지 않아요">내 문체 샘플</Label>
                <Textarea name="sample" rows={7} defaultValue={v?.sample ?? ""} placeholder="대표가 직접 쓴 문단을 붙여 넣으세요. 예: 비가 왔다. 수로는 우산을 펴지 않았다. 젖는 게 차라리 나았다." />
              </label>
            </div>
            <LevelPicker defaultLevel={level} ageRating={s.brief.ageRating} webtoon={webtoon} vocab={v?.vocab ?? null} />
          </div>
        </Card>

        {webtoon ? (
          <Card className="px-5 py-5">
            <h2 className="mb-1 text-[14px] font-semibold">웹툰: 대사·내레이션·효과음</h2>
            <p className="mb-4 text-[12px] text-ink-soft">
              비워 두면 작품 기본값을 따라요. 예를 들어 대사는 쉽게, 내레이션은 문학적으로 쓸 수 있어요. 말풍선 글자 수 상한은 그 칸의 난이도를 따라가고, ⑧ 말풍선과 ⑨ 검수에서 넘친 말풍선을 알려 줘요.
            </p>
            <div className="grid gap-4 md:grid-cols-3">
              {(
                [
                  ["d", "dialogue", "대사"],
                  ["n", "narration", "내레이션"],
                  ["x", "sfx", "효과음"],
                ] as const
              ).map(([k, p, label]) => (
                <div key={k} className="space-y-2 rounded-[5px] border border-line px-3 py-3">
                  <p className="text-[13px] font-medium">{label}</p>
                  <StylePicker name={`${k}_style`} defaultStyle={part(p).style ?? ""} allowInherit />
                  {p !== "sfx" ? (
                    <Select name={`${k}_level`} defaultValue={part(p).level ? String(part(p).level) : ""} aria-label={`${label} 난이도`}>
                      <option value="">난이도: 작품 기본값</option>
                      {LEVEL_KEYS.map((n) => (
                        <option key={n} value={n}>
                          {levelInfo(n).label} · {p === "dialogue" ? `말풍선 ${levelInfo(n).bubble}자` : `${levelInfo(n).narration}자`}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <p className="text-[11.5px] text-ink-faint">효과음은 짧은 의성어·의태어로 써요.</p>
                  )}
                </div>
              ))}
            </div>

            <h3 className="mb-1 mt-6 text-[13px] font-semibold">작화 톤 프리셋 (장면 분위기별)</h3>
            <p className="mb-3 text-[12px] text-ink-soft">
              ⑦ 작화가 콘티를 컷 목록으로 정리할 때 장면마다 분위기(긴장, 일상, 회상 …)를 고르고, 켜 두면 그 분위기에 맞는 색·빛 지시를 컷 그림 지시에 더해요.
              그림 결과가 달라지니 시험 컷으로 먼저 확인해 주세요. 꺼 두면 예전과 같아요.
            </p>
            <label className="mb-3 inline-flex min-h-[40px] cursor-pointer items-center gap-2 text-[13px]">
              <input type="checkbox" name="tone_on" defaultChecked={!!v?.artTone?.on} className="h-4 w-4" />
              분위기에 따라 작화 톤 자동으로 고르기
            </label>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {Object.entries(MOODS).map(([m, label]) => (
                <label key={m} className="block">
                  <span className="mb-1 block text-[12px] text-ink-soft">{label}</span>
                  <Select name={`tone_${m}`} defaultValue={v?.artTone?.map?.[m] ?? ""}>
                    <option value="">추천: {TONES[MOOD_TONE[m]]?.label}</option>
                    {Object.entries(TONES).map(([t, x]) => (
                      <option key={t} value={t}>
                        {x.label}
                      </option>
                    ))}
                    <option value="none">톤 지시 넣지 않음</option>
                  </Select>
                </label>
              ))}
            </div>
          </Card>
        ) : null}

        <Card className="px-5 py-5">
          <h2 className="mb-1 text-[14px] font-semibold">인물 말투 카드</h2>
          <p className="mb-4 text-[12px] text-ink-soft">
            인물마다 말투를 적어 두면 모든 회차의 대사가 같은 말투로 이어져요. 글 점검에서 말투 카드를 어긴 대사를 찾아 고쳐 써요. 이름을 비우면 지워져요.
            {castNames.length ? " 인물 시트의 인물 이름을 미리 넣어 뒀어요." : ""}
          </p>
          <div className="space-y-3">
            {cards.map((c, i) => (
              <div key={i} className="grid gap-2 rounded-[5px] border border-line px-3 py-3 md:grid-cols-[140px_130px_1fr_1fr]">
                <Input name={`sp_name_${i}`} defaultValue={c.name} placeholder="인물 이름" aria-label="인물 이름" />
                <Select name={`sp_pol_${i}`} defaultValue={c.politeness} aria-label="존댓말·반말">
                  {(["", "formal", "casual", "mixed"] as const).map((k) => (
                    <option key={k} value={k}>
                      {k ? POLITENESS[k] : "존댓말·반말"}
                    </option>
                  ))}
                </Select>
                <Input name={`sp_dialect_${i}`} defaultValue={c.dialect} placeholder="사투리 (예: 경상도, 제주)" aria-label="사투리" />
                <Input name={`sp_tics_${i}`} defaultValue={c.tics} placeholder="말버릇 (예: 말끝마다 '그치?')" aria-label="말버릇" />
                <Input name={`sp_sample_${i}`} defaultValue={c.sample} placeholder="예시 대사 한 줄" aria-label="예시 대사" className="md:col-span-3" />
                <label className="inline-flex min-h-[36px] items-center gap-2 text-[12.5px] text-ink-soft">
                  <input type="checkbox" name={`sp_archaic_${i}`} defaultChecked={c.archaic} className="h-4 w-4" />
                  옛말투(사극 어미)
                </label>
              </div>
            ))}
          </div>
        </Card>

        <Card className="px-5 py-5">
          <h2 className="mb-1 text-[14px] font-semibold">작품 용어 풀이</h2>
          <p className="mb-3 text-[12px] text-ink-soft">
            이 작품에만 나오는 말과 뜻을 적어 두면, 독자가 본문이나 말풍선에서 그 말을 길게 누를 때 뜻이 떠요. 무속·민속 용어는 NORIVA 기본 사전에
            있어서 따로 적지 않아도 돼요. 한 줄에 &lsquo;용어: 뜻&rsquo;. 회차에 실제로 뜨는 풀이를 보면서 고치려면 회차 화면의 &lsquo;단어 풀이&rsquo;를 쓰세요.
          </p>
          <Textarea
            name="glossary"
            rows={6}
            defaultValue={(v?.glossary ?? s.brief.glossary ?? []).map((g) => `${g.term}: ${g.meaning}`).join("\n")}
            placeholder={"소금 고리: 귀신이 넘지 못하게 소금으로 그린 원\n향불지기: 신당의 향을 꺼뜨리지 않고 지키는 사람"}
          />
        </Card>

        <Button variant="seal" type="submit">
          문체·난이도 저장
        </Button>
      </form>
    </>
  );
}
