import Link from "next/link";
import { Badge, Button, Card, Empty, formatDate, Input, Notice, PageHeader } from "@/components/ui";
import { closeReport } from "@/app/studio/notice-actions";
import { listReports } from "@/lib/notices";

export const dynamic = "force-dynamic";

const KIND: Record<string, string> = { episode_error: "회차 오류", illegal_share: "불법 공유", harmful: "유해 정보", other: "기타" };

/** 독자 신고. 유해 정보 신고는 청소년 보호정책에 따라 먼저 처리해요. */
export default async function Reports({ searchParams }: { searchParams: Promise<{ tab?: string; saved?: string }> }) {
  const sp = await searchParams;
  const tab = sp.tab === "done" ? "done" : "open";
  const rows = await listReports(tab);
  const sorted = tab === "open" ? [...rows].sort((a, b) => Number(b.kind === "harmful") - Number(a.kind === "harmful")) : rows;
  return (
    <>
      <PageHeader title="신고" sub="독자가 보낸 회차 오류, 불법 공유, 유해 정보 신고예요. 처리하면 메모를 남겨 주세요. 이메일을 남긴 독자에게는 결과를 알려 주세요." />
      {sp.saved ? <Notice tone="pine">처리했어요.</Notice> : null}
      <p className="mb-4 flex gap-3 text-[13px]">
        <Link href="/studio/reports" className={tab === "open" ? "font-semibold" : "text-ink-faint"}>
          처리 전
        </Link>
        <Link href="/studio/reports?tab=done" className={tab === "done" ? "font-semibold" : "text-ink-faint"}>
          처리함
        </Link>
      </p>
      {sorted.length ? (
        <div className="space-y-3">
          {sorted.map((r) => (
            <Card key={r.id} className="p-5 text-[13.5px]">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={r.kind === "harmful" ? "plum" : "neutral"}>{KIND[r.kind] ?? r.kind}</Badge>
                <span className="text-ink-faint">{formatDate(r.createdAt)}</span>
                {r.contact ? <span className="text-ink-faint">· {r.contact}</span> : null}
                {r.readerId ? (
                  <Link href={`/studio/members/${r.readerId}`} className="text-ink-faint underline">
                    회원 보기
                  </Link>
                ) : null}
              </div>
              {r.target ? <p className="mt-2 break-all text-ink-soft">{r.target}</p> : null}
              <p className="mt-2 whitespace-pre-line">{r.body}</p>
              {tab === "open" ? (
                <form action={closeReport} className="mt-3 flex gap-2">
                  <input type="hidden" name="id" value={r.id} />
                  <Input name="note" placeholder="처리 내용 (예: 3화 12컷 다시 올림)" maxLength={1000} />
                  <Button variant="primary">처리 완료</Button>
                </form>
              ) : (
                <p className="mt-2 text-ink-faint">
                  처리: {r.note || "-"} · {formatDate(r.handledAt)}
                </p>
              )}
            </Card>
          ))}
        </div>
      ) : (
        <Empty>{tab === "open" ? "처리할 신고가 없어요." : "처리한 신고가 없어요."}</Empty>
      )}
    </>
  );
}
