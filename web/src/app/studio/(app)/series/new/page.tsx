import { ErrorNotice } from "@/components/error-notice";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { Button, Card, Input, Label, Notice, PageHeader, Select, Textarea } from "@/components/ui";
import { GENRES, MAX_TAGS, matchGenre, SOURCE_CATEGORY } from "@/lib/labels";
import { LevelPicker, StylePicker } from "../level-picker";
import { TagPicker } from "../tag-picker";
import { createSeries } from "../../../actions";
import { defaultFreeEpisodes } from "@/lib/sale-defaults";

export default async function NewSeriesPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; candidate?: string }>;
}) {
  const { error, candidate: candidateId } = await searchParams;
  const [sources, free] = await Promise.all([
    db.select().from(schema.sources).orderBy(asc(schema.sources.category), asc(schema.sources.name)),
    defaultFreeEpisodes(),
  ]);
  // 소재 발굴함에서 "이 소재로 작품 기획"을 누르면 후보 내용으로 미리 채워요
  const [cand] =
    candidateId && /^[0-9a-f-]{36}$/.test(candidateId)
      ? await db.select().from(schema.sourceCandidates).where(eq(schema.sourceCandidates.id, candidateId))
      : [];
  const pre = cand?.body;
  const preGenre = pre ? matchGenre(pre.genre) : undefined;
  const preMemo = pre
    ? [
        `소재 발굴함 후보 "${pre.name}"에서 시작해요.`,
        pre.combo ? `조합: ${pre.combo}` : "",
        pre.loglines.length ? `로그라인 후보:\n${pre.loglines.map((l) => `- ${l}`).join("\n")}` : "",
        pre.difference ? `차별점: ${pre.difference}` : "",
        pre.similarHits.length ? `겹치지 않게 할 작품: ${pre.similarHits.join(", ")}` : "",
        pre.factCheck.length ? `고증 주의: ${pre.factCheck.join(" / ")}` : "",
      ]
        .filter(Boolean)
        .join("\n")
    : undefined;

  return (
    <>
      <PageHeader
        title="새 작품 기획"
        sub="장르와 뿌리가 될 소재를 고르면 기획 에이전트가 기획안 3개를 만들어요. 고른 소재가 이야기의 엔진이 돼야 해요 (R-1, R-2)."
      />
      <ErrorNotice>{error}</ErrorNotice>
      {pre ? (
        <Notice tone="indigo">
          소재 발굴 후보 &ldquo;{pre.name}&rdquo;의 내용으로 채워 뒀어요. 장르와 메모를 다듬은 뒤 기획안을 만들어 보세요.
        </Notice>
      ) : null}
      <form action={createSeries} className="space-y-7">
        <fieldset>
          <legend className="mb-2 text-[12px] font-medium text-ink-soft">형식</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {[
              ["webtoon", "웹툰", "기획 → 스토리 → 인물 → 고증 → 화풍 → 인물 시트, 회차마다 플롯 → 콘티 → 작화 → 말풍선 → 검수"],
              ["novel", "웹소설", "기획 → 스토리 → 인물 → 고증, 회차마다 플롯 → 집필 → 퇴고·교정. 그림 단계가 없어 회차당 비용이 훨씬 적어요"],
            ].map(([v, label, desc]) => (
              <label key={v} className="cursor-pointer">
                <input type="radio" name="format" value={v} defaultChecked={v === "webtoon"} className="peer sr-only" />
                <Card className="h-full px-3.5 py-3 transition-colors peer-checked:border-indigo peer-checked:bg-indigo-soft peer-focus-visible:outline-2 peer-focus-visible:outline-indigo">
                  <span className="text-[14px] font-medium">{label}</span>
                  <p className="mt-1 text-[12px] text-ink-soft">{desc}</p>
                </Card>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="grid gap-5 md:grid-cols-2">
          <label>
            <Label hint="비워 두면 기획안에서 정해요">가제 (한국어)</Label>
            <Input name="title" placeholder="예: 소금과 향" />
          </label>
          <label>
            <Label>가제 (영어)</Label>
            <Input name="titleEn" placeholder="Salt & Incense" />
          </label>
          <label>
            <Label>장르</Label>
            <Select name="genre" required defaultValue={preGenre ?? ""}>
              {/* 기본값을 두지 않아요. 예전에는 첫 항목(오컬트·호러)이 그대로 골라져 로맨스 작품도 호러로 만들어졌어요 */}
              <option value="" disabled>
                장르를 고르세요
              </option>
              {GENRES.map((g) => (
                <option key={g}>{g}</option>
              ))}
            </Select>
          </label>
          <fieldset className="md:col-span-2">
            <legend className="mb-1.5 text-[12px] font-medium text-ink-soft">
              태그 <span className="font-normal text-ink-faint">고르지 않아도 돼요, {MAX_TAGS}개까지</span>
            </legend>
            <TagPicker />
            <span className="mt-1 block text-[11.5px] text-ink-faint">
              장르 위에 얹는 이야기 설정이에요. 장르가 분위기를, 뿌리 소재가 장치를, 태그가 설정을 정해요. 예: 로맨틱 코미디 + 도깨비 + 계약결혼
            </span>
          </fieldset>
          <label>
            <Label>톤</Label>
            <Input name="tone" placeholder="예: 설레고 애틋하게, 가끔 웃기게 (이야기 전체의 분위기)" />
          </label>
          <label>
            <Label>대상 독자</Label>
            <Input name="audience" placeholder="예: 20~30대, 한국어·영어 동시" />
          </label>
          <label>
            <Label hint={`비우면 기본값: 웹툰 ${free.webtoon}화, 웹소설 ${free.novel}화`}>처음 무료 회차</Label>
            <Input type="number" name="freeEpisodes" min={0} max={999} placeholder={`웹툰 ${free.webtoon} · 웹소설 ${free.novel}`} />
            <span className="mt-1 block text-[11.5px] text-ink-faint">회차 잠금과 예고편 끝 화면에 쓰여요. 나중에 &lsquo;판매 관리&rsquo;에서 바꿀 수 있어요.</span>
          </label>
        </div>

        <fieldset className="rounded-[6px] border border-line px-4 py-4">
          <legend className="px-1 text-[13px] font-semibold">문체·난이도</legend>
          <p className="mb-3 text-[12px] text-ink-soft">
            모든 회차의 대사·내레이션·본문이 이 문체와 어휘 난이도로 쓰여요. 어휘가 어려우면 독자가 막혀 떠나기 쉬워서, 연령 등급에 맞는 단계를 추천해 드려요.
            말투 카드, 문체 샘플, 웹툰 말풍선·작화 톤은 작품을 만든 뒤 &lsquo;문체·난이도&rsquo; 화면에서 더 정할 수 있어요.
          </p>
          <div className="grid gap-5 md:grid-cols-2">
            <div className="space-y-4">
              <label className="block">
                <Label>문체</Label>
                <StylePicker />
              </label>
            </div>
            <LevelPicker ageName="ageRating" />
          </div>
        </fieldset>

        <fieldset>
          <legend className="mb-2 text-[12px] font-medium text-ink-soft">
            뿌리 소재 <span className="font-normal text-ink-faint">하나 이상</span>
          </legend>
          {sources.length === 0 ? (
            <p className="text-[13px] text-ink-faint">소재 라이브러리에 먼저 소재를 추가해 주세요.</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {sources.map((s) => (
                <label key={s.id} className="cursor-pointer">
                  <input
                    type="checkbox"
                    name="sourceIds"
                    value={s.id}
                    defaultChecked={s.id === cand?.sourceId}
                    className="peer sr-only"
                  />
                  <Card className="h-full px-3.5 py-3 transition-colors peer-checked:border-indigo peer-checked:bg-indigo-soft peer-focus-visible:outline-2 peer-focus-visible:outline-indigo">
                    <div className="flex items-center gap-2">
                      <span className="text-[14px] font-medium">{s.name}</span>
                      <span className="text-[11px] text-ink-faint">{SOURCE_CATEGORY[s.category]}</span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[12px] text-ink-soft">{s.summary}</p>
                  </Card>
                </label>
              ))}
            </div>
          )}
        </fieldset>

        <label className="block">
          <Label hint="기획 에이전트에게 그대로 전달돼요">메모</Label>
          <Textarea
            name="memo"
            rows={pre ? 9 : 4}
            defaultValue={preMemo}
            placeholder="예: 미국에서 자란 한국계 주인공이 할머니의 신당을 물려받는 이야기. 로맨스는 빼고 가족과 빚에 집중."
          />
        </label>
        <Button variant="seal" type="submit">
          기획안 만들기
        </Button>
      </form>
    </>
  );
}
