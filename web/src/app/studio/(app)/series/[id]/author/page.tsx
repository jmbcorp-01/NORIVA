import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { db, schema } from "@/db";
import type { AuthorCandidate, AuthorMetrics, AuthorPov, AuthorStyle } from "@/db/schema";
import { AutoRefresh } from "@/components/auto-refresh";
import { ErrorNotice } from "@/components/error-notice";
import { JobProgressBar } from "@/components/job-progress";
import { Badge, Button, Card, Input, Label, LinkButton, Notice, PageHeader, Textarea, cx } from "@/components/ui";
import {
  AUTHOR_JOB_COST,
  AUTHOR_TEXT_FIELDS,
  authorOf,
  authorSummary,
  cleanAuthor,
  HOUSE_STYLE,
  METRIC_DEFAULTS,
  POV_HINT,
  POV_LABEL,
  POV_SHORT,
  TENSE_LABEL,
} from "@/lib/author";
import { AGE_RATING } from "@/lib/labels";
import { typicalSeconds, type JobView } from "@/lib/progress";
import { clearAuthorStyle, pickAuthorStyle, saveAuthorStyle, startAuthorStyle } from "../../../../actions";
import { AuthorMatchCard } from "../../author-views";

const SAVED: Record<string, string> = {
  "1": "설계서를 저장했어요. 다음에 쓰는 회차부터 이 목소리로 써요.",
  picked: "작가 스타일을 정했어요. ⑥ 집필부터 ⑦ 퇴고, ⑧ 영어판까지 모든 회차가 이 목소리를 따라요. 아래에서 언제든 고칠 수 있어요.",
  cleared: "작가 스타일을 뺐어요. 다음 회차부터 예전처럼 공통 문체 규칙으로 써요.",
};

/** 웹소설 작가 스타일: 후보 3개를 같은 장면으로 비교해 고르고, 설계서를 직접 고쳐요 (docs/08). */
export default async function AuthorPage({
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
  const base = `/studio/series/${id}`;
  const novel = s.format === "novel";
  const author = authorOf(s.brief, s.format);
  const draft = s.brief.authorStyleDraft;
  const [job] = await db
    .select()
    .from(schema.jobs)
    .where(and(eq(schema.jobs.type, "author_style"), eq(schema.jobs.seriesId, id)))
    .orderBy(desc(schema.jobs.createdAt))
    .limit(1);
  const busy = !!job && (job.status === "queued" || job.status === "running");
  const typical = busy ? await typicalSeconds(["author_style"]) : {};
  const approved = await db
    .select({ stage: schema.artifacts.stage })
    .from(schema.artifacts)
    .where(
      and(
        eq(schema.artifacts.seriesId, id),
        isNull(schema.artifacts.episodeId),
        inArray(schema.artifacts.stage, ["concept", "story", "characters"]),
        inArray(schema.artifacts.status, ["approved", "edited"]),
      ),
    );
  const has = (st: string) => approved.some((a) => a.stage === st);
  const [written] = await db
    .select({ id: schema.artifacts.id })
    .from(schema.artifacts)
    .where(and(eq(schema.artifacts.seriesId, id), eq(schema.artifacts.stage, "manuscript")))
    .limit(1);
  const candidates = (draft?.candidates ?? []) as AuthorCandidate[];
  // 새 후보를 만드는 동안에는 예전 후보를 숨겨요 (새 후보가 저장되면 바로 보여요)
  const showDraft = candidates.length > 0 && (!busy || draft?.jobId === job?.id);

  return (
    <>
      <AutoRefresh active={busy} seconds={8} />
      <PageHeader
        title="작가 스타일"
        sub={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <Link href={base} className="text-indigo underline-offset-4 hover:underline">
              {s.title}
            </Link>
            <Badge tone="pine">웹소설</Badge>
            <Badge>{s.genre}</Badge>
            <Badge>{AGE_RATING[s.brief.ageRating]}</Badge>
            {author ? <Badge tone="indigo">{author.name}</Badge> : <Badge tone="ochre">아직 정하지 않음</Badge>}
          </span>
        }
        actions={<LinkButton href={`${base}/voice`}>문체·난이도</LinkButton>}
      />
      <ErrorNotice>{error}</ErrorNotice>
      {saved && SAVED[saved] ? <Notice tone="pine">{SAVED[saved]}</Notice> : null}
      {started && busy ? <Notice tone="indigo">후보를 만들기 시작했어요. 1~3분 걸려요. 이 화면에 그대로 있으면 저절로 바뀌어요.</Notice> : null}
      {!novel ? <Notice tone="ochre">작가 스타일은 웹소설 작품에서 정해요. 웹툰은 문체·난이도 화면을 써 주세요.</Notice> : null}

      {novel && !author ? (
        <Card className="mb-6 px-5 py-5">
          <h2 className="font-serif text-[17px] font-semibold">이 작품을 쓸 작가의 목소리를 정해요</h2>
          <p className="mt-1.5 max-w-[680px] text-[13px] leading-relaxed text-ink-soft">
            정하지 않으면 지금 작품들처럼 공통 문체({HOUSE_STYLE.pov}, {HOUSE_STYLE.tense}, 서술의 {HOUSE_STYLE.past}가 &lsquo;~었다.&rsquo;)로 써요.
            작가 스타일을 정하면 ⑥ 집필, 문장 다듬기, ⑦ 퇴고, ⑧ 영어판이 모두 그 목소리를 따르고, 회차마다 문체 일치도를 보여 드려요.
          </p>
          <ol className="mt-4 grid gap-2 text-[13px] sm:grid-cols-3">
            {[
              ["1", "후보 만들기", `서로 다른 문체 후보 3개를 만들어요 (${AUTHOR_JOB_COST})`],
              ["2", "같은 장면 읽고 고르기", "세 후보가 같은 장면을 써요. 읽어 보고 마음에 드는 목소리를 골라요"],
              ["3", "필요하면 고치기", "고른 설계서의 시점, 리듬, 예시 문단을 직접 다듬어요"],
            ].map(([n, t, d]) => (
              <li key={n} className="rounded-[5px] border border-line px-3.5 py-3">
                <span className="font-serif text-[15px] font-semibold text-seal">{n}</span> <span className="font-medium">{t}</span>
                <p className="mt-1 text-[12px] leading-relaxed text-ink-soft">{d}</p>
              </li>
            ))}
          </ol>
          {written ? (
            <p className="mt-3 text-[12px] text-ochre">이미 집필한 회차가 있는 작품이에요. 정하면 다음에 쓰는 회차부터 바뀌고, 이미 쓴 회차는 그대로예요. 연재 중간에 목소리가 바뀌면 독자가 어색해할 수 있어요.</p>
          ) : null}
        </Card>
      ) : null}

      {author ? <CurrentAuthor a={author} seriesId={id} /> : null}

      {busy && job ? (
        <Card className="mb-6 px-5 py-4">
          <p className="mb-2 text-[13.5px] font-medium">작가 스타일 후보 만드는 중</p>
          <JobProgressBar job={job as JobView} typical={typical.author_style} />
          <p className="mt-2 text-[12px] text-ink-faint">후보 설계 → 시험 문단 세 편 순서로 써요. 다 쓴 후보부터 아래에 바로 보여요.</p>
        </Card>
      ) : null}
      {job?.status === "failed" ? <Notice tone="plum">후보 만들기가 멈췄어요: {job.error}. 이미 쓴 후보는 아래에 남아 있어요.</Notice> : null}

      {showDraft ? (
        <section className="mb-8">
          <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 className="font-serif text-[17px] font-semibold">후보 비교</h2>
              {draft?.scene?.title ? (
                <p className="mt-1 max-w-[760px] text-[13px] text-ink-soft">
                  <span className="font-medium text-ink">같은 장면: {draft.scene.title}</span> · {draft.scene.summary}
                </p>
              ) : null}
            </div>
            <p className="text-[12px] text-ink-faint">
              참고: 지금 작품들은 {HOUSE_STYLE.pov} · {HOUSE_STYLE.tense} · 문장 {HOUSE_STYLE.avg}
            </p>
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            {candidates.map((c, i) => (
              <CandidateCard key={i} c={c} i={i} seriesId={id} chosen={!!author && author.name === c.name} pending={busy && !c.passage && !c.passage_error} />
            ))}
          </div>
        </section>
      ) : null}

      {novel ? (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
          <Card id="make" className="h-fit px-5 py-5">
            <h2 className="text-[14px] font-semibold">{candidates.length ? "새 후보 만들기" : "후보 만들기"}</h2>
            <p className="mb-4 mt-1 text-[12px] text-ink-soft">
              승인한 기획·스토리·인물을 읽고 서로 다른 후보 3개를 설계한 뒤, 같은 장면을 세 문체로 700~900자씩 써요. {AUTHOR_JOB_COST}.
              {candidates.length ? " 새로 만들면 지금 후보는 사라져요 (정한 작가 스타일은 그대로)." : ""}
            </p>
            {!has("concept") ? (
              <p className="text-[12.5px] text-plum">① 기획안을 먼저 승인해 주세요.</p>
            ) : (
              <form action={startAuthorStyle} className="space-y-4">
                <input type="hidden" name="seriesId" value={id} />
                {!has("story") || !has("characters") ? (
                  <p className="text-[12px] text-ochre">② 스토리와 ③ 인물까지 승인한 뒤에 만들면 시험 장면에 실제 인물과 사건이 들어가 비교하기 좋아요.</p>
                ) : null}
                <label className="block">
                  <Label hint="비워도 돼요">바라는 방향</Label>
                  <Input name="direction" className="w-full" placeholder="예: 1인칭으로 가볍게 / 사극 말맛을 살려서 / 건조하고 서늘하게" />
                </label>
                <details className="rounded-[5px] border border-line px-3 py-2.5">
                  <summary className="cursor-pointer text-[13px] font-medium">내 글에서 뽑기 (선택)</summary>
                  <p className="mt-2 text-[12px] text-ink-soft">
                    대표가 직접 쓴 글을 붙이면 첫 번째 후보를 그 글의 시점·리듬·말투로 만들어요. 내용은 쓰지 않아요. 다른 작가의 글(특히 살아 있는 작가의 작품)은 넣지 마세요.
                  </p>
                  <Textarea name="sample" rows={6} className="mt-2" placeholder="3,000자까지" />
                </details>
                <Button type="submit" variant={author ? "quiet" : "seal"} disabled={busy}>
                  {busy ? "만드는 중…" : `후보 3개 만들기 · ${AUTHOR_JOB_COST}`}
                </Button>
              </form>
            )}
          </Card>

          <AuthorForm a={author} seriesId={id} />
        </div>
      ) : null}
    </>
  );
}

function CurrentAuthor({ a, seriesId }: { a: AuthorStyle; seriesId: string }) {
  const rows = AUTHOR_TEXT_FIELDS.filter((f) => a[f.key]);
  return (
    <Card className="mb-8 overflow-hidden">
      <div className="border-b border-line bg-paper-sunk/60 px-5 py-4">
        <p className="text-[11.5px] font-medium text-ink-faint">지금 이 작품의 작가 스타일</p>
        <h2 className="mt-0.5 font-serif text-[20px] font-semibold">{a.name}</h2>
        {a.pitch ? <p className="mt-1 text-[13.5px] text-ink-soft">{a.pitch}</p> : null}
        <p className="mt-2 text-[12px] text-ink-soft">{authorSummary(a)}</p>
      </div>
      <div className="grid gap-6 px-5 py-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <dl className="space-y-2.5 text-[13px]">
          {rows.map((f) => (
            <div key={f.key}>
              <dt className="text-[11.5px] font-medium text-ink-faint">{f.label}</dt>
              <dd className="leading-relaxed">{String(a[f.key])}</dd>
            </div>
          ))}
          {a.signatures.length ? <Chips label="서명 기법" items={a.signatures} tone="indigo" /> : null}
          {a.avoid.length ? <Chips label="쓰지 않는 표현" items={a.avoid} tone="plum" /> : null}
        </dl>
        <div>
          <p className="mb-1.5 text-[11.5px] font-medium text-ink-faint">예시 문단 (모든 회차의 목소리 기준)</p>
          <Reading text={a.exemplar || "아직 예시 문단이 없어요. 아래 설계서에서 적어 주세요."} />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3">
        <LinkButton href="#edit">설계서 고치기</LinkButton>
        <LinkButton href="#make">다른 후보 만들기</LinkButton>
        <details className="ml-auto text-[12.5px]">
          <summary className="cursor-pointer text-ink-faint hover:text-plum">작가 스타일 빼기</summary>
          <form action={clearAuthorStyle} className="mt-2 flex items-center gap-2">
            <input type="hidden" name="seriesId" value={seriesId} />
            <span className="text-ink-soft">다음 회차부터 공통 문체로 돌아가요.</span>
            <Button type="submit" variant="danger">
              빼기
            </Button>
          </form>
        </details>
      </div>
    </Card>
  );
}

function CandidateCard({ c, i, seriesId, chosen, pending }: { c: AuthorCandidate; i: number; seriesId: string; chosen: boolean; pending: boolean }) {
  const m = c.metrics ?? METRIC_DEFAULTS;
  return (
    <Card className={cx("flex flex-col", chosen && "border-ink shadow-[0_0_0_1px_var(--ink)]")}>
      <div className="border-b border-line px-4 py-3.5">
        <div className="flex items-start justify-between gap-2">
          <h3 className="font-serif text-[16px] font-semibold leading-snug">
            <span className="mr-1.5 text-ink-faint">{String.fromCharCode(65 + i)}</span>
            {c.name}
          </h3>
          {chosen ? <Badge tone="pine">지금 쓰는 스타일</Badge> : null}
        </div>
        {c.pitch ? <p className="mt-1 text-[12.5px] leading-relaxed text-ink-soft">{c.pitch}</p> : null}
        <div className="mt-2 flex flex-wrap gap-1">
          <Badge tone="indigo">{POV_SHORT[c.pov] ?? c.pov}</Badge>
          <Badge tone="indigo">{c.tense === "present" ? "현재형" : "과거형"}</Badge>
          <Badge>
            문장 {m.avg_lo}~{m.avg_hi}자
          </Badge>
          <Badge>
            대사 {m.dialogue_lo}~{m.dialogue_hi}%
          </Badge>
        </div>
      </div>
      <div className="flex-1 px-4 py-3">
        {c.passage ? (
          <Reading text={c.passage} compact />
        ) : pending ? (
          <div className="grid h-[200px] place-items-center rounded-[5px] bg-paper text-[12.5px] text-ink-faint">시험 문단 쓰는 중…</div>
        ) : (
          <p className="text-[12.5px] text-plum">{c.passage_error ?? "시험 문단이 없어요"}</p>
        )}
        {c.match ? <AuthorMatchCard m={c.match} compact /> : null}
        <details className="mt-2 text-[12.5px]">
          <summary className="cursor-pointer text-ink-soft hover:text-ink">설계서 자세히</summary>
          <dl className="mt-2 space-y-1.5">
            {AUTHOR_TEXT_FIELDS.filter((f) => c[f.key]).map((f) => (
              <div key={f.key}>
                <dt className="text-[11px] text-ink-faint">{f.label}</dt>
                <dd className="leading-relaxed">{String(c[f.key])}</dd>
              </div>
            ))}
            {c.signatures?.length ? <Chips label="서명 기법" items={c.signatures} tone="indigo" /> : null}
            {c.avoid?.length ? <Chips label="쓰지 않는 표현" items={c.avoid} tone="plum" /> : null}
          </dl>
        </details>
      </div>
      <form action={pickAuthorStyle} className="border-t border-line px-4 py-3">
        <input type="hidden" name="seriesId" value={seriesId} />
        <input type="hidden" name="index" value={i} />
        <Button type="submit" variant={chosen ? "quiet" : "primary"} className="w-full" disabled={!c.passage}>
          {chosen ? "다시 이 스타일로 정하기" : "이 스타일로 정하기"}
        </Button>
      </form>
    </Card>
  );
}

/** 독자 화면처럼 문단마다 띄워서 읽혀요 */
function Reading({ text, compact }: { text: string; compact?: boolean }) {
  const paras = text.split(/\n+/).map((p) => p.trim()).filter(Boolean);
  return (
    <div
      className={cx(
        "space-y-2.5 overflow-y-auto rounded-[5px] bg-paper px-4 py-3.5 font-serif text-ink",
        compact ? "max-h-[360px] text-[14px] leading-[1.8]" : "max-h-[440px] text-[14.5px] leading-[1.85]",
      )}
      tabIndex={0}
    >
      {paras.map((p, i) => (
        <p key={i}>{p}</p>
      ))}
    </div>
  );
}

function Chips({ label, items, tone }: { label: string; items: string[]; tone: "indigo" | "plum" }) {
  return (
    <div>
      <p className="mb-1 text-[11px] font-medium text-ink-faint">{label}</p>
      <div className="flex flex-wrap gap-1">
        {items.map((x) => (
          <Badge key={x} tone={tone}>
            {x}
          </Badge>
        ))}
      </div>
    </div>
  );
}

const METRIC_FIELDS: { label: string; hint: string; keys: [keyof AuthorMetrics, (keyof AuthorMetrics)?]; unit: string; step?: number; house: string }[] = [
  { label: "서술 문장 평균 길이", hint: "대사를 뺀 문장", keys: ["avg_lo", "avg_hi"], unit: "자", house: HOUSE_STYLE.avg },
  { label: "짧은 문장(20자 이하) 비율 상한", hint: "짧게 끊는 문체면 높게", keys: ["short_max"], unit: "%", house: "52~82%" },
  { label: "'~었다.' 끝맺음 비율 상한", hint: "현재형이면 20 이하", keys: ["past_max"], unit: "%", house: HOUSE_STYLE.past },
  { label: "대사 줄 비율", hint: "전체 줄 가운데 대사", keys: ["dialogue_lo", "dialogue_hi"], unit: "%", house: "20~47%" },
  { label: "문단당 문장 수", hint: "서술 문단 평균", keys: ["para_lo", "para_hi"], unit: "문장", step: 0.1, house: HOUSE_STYLE.para },
];

function AuthorForm({ a, seriesId }: { a: AuthorStyle | null; seriesId: string }) {
  const v = a ?? cleanAuthor({ name: "새 작가 스타일" })!;
  const m = v.metrics;
  return (
    <Card id="edit" className="px-5 py-5">
      <details open={!!a}>
        <summary className="cursor-pointer text-[14px] font-semibold">
          {a ? "설계서 고치기" : "후보 없이 직접 쓰기"}
          {!a ? <span className="ml-2 text-[12px] font-normal text-ink-faint">시점·리듬·예시 문단을 처음부터 적어요</span> : null}
        </summary>
        <p className="mb-4 mt-1 text-[12px] text-ink-soft">
          {a ? "고치면 다음에 쓰는 회차부터 반영돼요. 이미 쓴 회차는 그대로예요." : "후보 없이 설계서를 처음부터 쓸 수도 있어요."} 숫자 목표값은 작업기가 결과 글을 재서 문체 일치도를 매길 때 써요.
        </p>
        <form action={saveAuthorStyle} className="space-y-5">
          <input type="hidden" name="seriesId" value={seriesId} />
          <div className="grid gap-3 sm:grid-cols-[1fr_1.4fr]">
            <label className="block">
              <Label hint="사람 이름이 아니라 문체 이름">스타일 이름</Label>
              <Input name="name" defaultValue={a ? v.name : ""} placeholder="예: 투덜대는 1인칭 현재형" required />
            </label>
            <label className="block">
              <Label>한 줄 소개</Label>
              <Input name="pitch" defaultValue={v.pitch} placeholder="독자가 읽으며 받는 느낌" />
            </label>
          </div>

          <fieldset>
            <legend className="mb-1.5 text-[12px] font-medium text-ink-soft">시점</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {(Object.keys(POV_LABEL) as AuthorPov[]).map((k) => (
                <label
                  key={k}
                  className="flex cursor-pointer items-start gap-2 rounded-[5px] border border-line px-3 py-2.5 text-[13px] has-[:checked]:border-ink has-[:checked]:bg-paper-sunk"
                >
                  <input type="radio" name="pov" value={k} defaultChecked={v.pov === k} className="mt-0.5 h-4 w-4" />
                  <span>
                    <span className="font-medium">{POV_LABEL[k]}</span>
                    <span className="block text-[11.5px] text-ink-faint">{POV_HINT[k]}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-1.5 text-[12px] font-medium text-ink-soft">시제</legend>
            <div className="flex flex-wrap gap-2">
              {(["past", "present"] as const).map((k) => (
                <label
                  key={k}
                  className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-[5px] border border-line px-3 text-[13px] has-[:checked]:border-ink has-[:checked]:bg-paper-sunk"
                >
                  <input type="radio" name="tense" value={k} defaultChecked={v.tense === k} className="h-4 w-4" />
                  {TENSE_LABEL[k]}
                </label>
              ))}
            </div>
          </fieldset>

          <div className="grid gap-3 sm:grid-cols-2">
            {AUTHOR_TEXT_FIELDS.map((f) => (
              <label key={f.key} className="block">
                <Label hint={f.hint}>{f.label}</Label>
                <Textarea name={f.key} rows={2} defaultValue={String(v[f.key] ?? "")} placeholder={f.placeholder} />
              </label>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <Label hint="한 줄에 하나, 4개까지">서명 기법</Label>
              <Textarea name="signatures" rows={3} defaultValue={v.signatures.join("\n")} placeholder={"장면 끝을 엉뚱한 한 줄로 닫는다\n회차 첫 문장은 사물 클로즈업"} />
            </label>
            <label className="block">
              <Label hint="한 줄에 하나, 8개까지">쓰지 않는 표현</Label>
              <Textarea name="avoid" rows={3} defaultValue={v.avoid.join("\n")} placeholder={"고개를 끄덕였다\n'그러니까'로 낱말 풀이 끼워 넣기"} />
            </label>
          </div>

          <fieldset className="rounded-[5px] border border-line px-4 py-3.5">
            <legend className="px-1 text-[12px] font-medium text-ink-soft">리듬 목표값</legend>
            <div className="space-y-2.5">
              {METRIC_FIELDS.map((f) => (
                <div key={f.label} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-line pb-2.5 text-[13px] last:border-b-0 last:pb-0">
                  <span className="min-w-[220px] flex-1">
                    {f.label}
                    <span className="block text-[11.5px] text-ink-faint">
                      {f.hint} · 지금 작품들 {f.house}
                    </span>
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1.5">
                    {f.keys[1] ? (
                      <>
                        <NumberBox name={`m_${f.keys[0]}`} value={m[f.keys[0]]} step={f.step} label={`${f.label} 최소`} />
                        <span className="text-ink-faint">~</span>
                      </>
                    ) : null}
                    <NumberBox name={`m_${f.keys[1] ?? f.keys[0]}`} value={m[f.keys[1] ?? f.keys[0]]} step={f.step} label={f.keys[1] ? `${f.label} 최대` : f.label} />
                    <span className="w-8 text-[12px] text-ink-faint">{f.unit}</span>
                  </span>
                </div>
              ))}
            </div>
          </fieldset>
          <label className="block">
            <Label hint="200~3,000자. 모든 회차가 이 문단의 목소리를 따라 써요 (내용은 베끼지 않아요)">예시 문단</Label>
            <Textarea name="exemplar" rows={9} defaultValue={v.exemplar} className="font-serif leading-[1.85]" placeholder="이 작가의 목소리로 쓴 문단을 붙여 넣으세요. 후보를 고르면 시험 문단이 여기에 들어가요." />
          </label>
          <Button type="submit" variant="seal">
            {a ? "설계서 저장" : "이 설계서로 정하기"}
          </Button>
        </form>
      </details>
    </Card>
  );
}

function NumberBox({ name, value, step, label }: { name: string; value: number; step?: number; label: string }) {
  return (
    <input
      type="number"
      name={name}
      defaultValue={value}
      step={step ?? 1}
      aria-label={label}
      className="h-9 w-[76px] rounded-[5px] border border-line-strong bg-paper-raised px-2 text-right text-[14px] tabular-nums focus:border-indigo focus:outline-none"
    />
  );
}
