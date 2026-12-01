import { Button, Card, formatDate, Input, Label, Notice, PageHeader, Select, Textarea } from "@/components/ui";
import { deleteNotice, saveNotice } from "@/app/studio/notice-actions";
import { allNotices, NOTICE_KINDS } from "@/lib/notices";

export const dynamic = "force-dynamic";

const KIND: Record<string, string> = { notice: "공지", maintenance: "점검", policy: "약관·정책", event: "이벤트" };

/** 공지사항 쓰기. 약관을 바꿀 때는 시행 7일 전(불리하면 30일 전)에 '약관·정책' 공지를 올려요. */
export default async function Notices({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const sp = await searchParams;
  const rows = await allNotices();
  const form = (n?: (typeof rows)[number]) => (
    <form action={saveNotice} className="space-y-3">
      {n ? <input type="hidden" name="id" value={n.id} /> : null}
      <div className="grid gap-3 md:grid-cols-[140px_1fr]">
        <label className="block">
          <Label>종류</Label>
          <Select name="kind" defaultValue={n?.kind ?? "notice"}>
            {NOTICE_KINDS.map((k) => (
              <option key={k} value={k}>
                {KIND[k]}
              </option>
            ))}
          </Select>
        </label>
        <label className="block">
          <Label>제목</Label>
          <Input name="title" defaultValue={n?.title} maxLength={120} required />
        </label>
      </div>
      <label className="block">
        <Label>내용</Label>
        <Textarea name="body" defaultValue={n?.body} rows={6} />
      </label>
      <div className="flex flex-wrap items-end gap-4">
        <label className="block">
          <Label hint="비우면 바로 공개 (한국 시간)">공개 시각</Label>
          <Input name="publishAt" type="datetime-local" />
        </label>
        <label className="flex items-center gap-2 pb-2 text-[13px]">
          <input type="checkbox" name="pinned" defaultChecked={n?.pinned} /> 맨 위에 고정
        </label>
        <Button variant="primary">{n ? "고치기" : "올리기"}</Button>
      </div>
    </form>
  );
  return (
    <>
      <PageHeader title="공지사항" sub="점검, 휴재, 약관 변경, 이벤트를 독자에게 알려요. 독자 화면의 '공지사항'에 바로 나와요." />
      {sp.saved ? <Notice tone="pine">저장했어요.</Notice> : null}
      {sp.error ? <Notice>제목과 공개 시각을 확인해 주세요.</Notice> : null}
      <Card className="mb-6 p-5">
        <h2 className="mb-3 text-[15px] font-semibold">새 공지</h2>
        {form()}
      </Card>
      <div className="space-y-3">
        {rows.map((n) => (
          <Card key={n.id} className="p-5">
            <details>
              <summary className="cursor-pointer text-[14px]">
                <span className="font-semibold">
                  [{KIND[n.kind] ?? n.kind}] {n.pinned ? "📌 " : ""}
                  {n.title}
                </span>{" "}
                <span className="text-[12px] text-ink-faint">
                  {formatDate(n.publishAt)}
                  {n.publishAt > new Date() ? " 공개 예정" : ""}
                </span>
              </summary>
              <div className="mt-4">{form(n)}</div>
              <form action={deleteNotice} className="mt-3">
                <input type="hidden" name="id" value={n.id} />
                <Button variant="danger">지우기</Button>
              </form>
            </details>
          </Card>
        ))}
      </div>
    </>
  );
}
