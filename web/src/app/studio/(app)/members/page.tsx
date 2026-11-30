import Link from "next/link";
import { Badge, Button, Card, Empty, formatDate, Input, Notice, PageHeader } from "@/components/ui";
import { reconcileAction } from "@/app/studio/member-actions";
import { requireOwner } from "@/lib/auth";
import { audit, memberCounts, recentAudit, searchMembers } from "@/lib/members";
import { stuckWebOrders } from "@/lib/web-pay";

export const dynamic = "force-dynamic";

/** 회원·결제: 회원 찾기, 확인이 필요한 웹 결제, 관리자 작업 기록 */
export default async function Members({ searchParams }: { searchParams: Promise<{ q?: string; done?: string }> }) {
  const owner = await requireOwner();
  const sp = await searchParams;
  const q = (sp.q ?? "").trim();
  const [rows, counts, stuck, logs] = await Promise.all([searchMembers(q), memberCounts(), stuckWebOrders(), recentAudit(20)]);
  if (q) await audit(owner.email, "search_members", q, { results: rows.length });
  return (
    <>
      <PageHeader title="회원·결제" sub="회원을 찾아 결제 내역을 보고, 환불·코인 지급·이용 제한을 해요. 회원 정보를 열면 열람 기록이 남아요." />
      {sp.done ? <Notice tone="pine">{sp.done}</Notice> : null}
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-5">
        {[
          ["전체 회원", counts.total.toLocaleString()],
          ["오늘 가입", counts.today.toLocaleString()],
          ["광고성 정보 동의", counts.marketing.toLocaleString()],
          ["이용 제한 중", counts.restricted.toLocaleString()],
          ["이번 달 결제", `${counts.monthKrw.toLocaleString("ko-KR")}원`],
        ].map(([k, v]) => (
          <Card key={k} className="p-4">
            <p className="text-[12px] text-ink-faint">{k}</p>
            <p className="mt-1 text-[18px] font-semibold">{v}</p>
          </Card>
        ))}
      </div>

      {stuck.length ? (
        <Card className="mb-6 p-5">
          <h2 className="text-[15px] font-semibold">확인이 필요한 웹 결제 {stuck.length}건</h2>
          <p className="mt-1 text-[12.5px] text-ink-faint">승인 중에 멈춘 주문이에요. 토스에 다시 물어서, 결제됐으면 코인을 넣고 아니면 그대로 둬요.</p>
          <ul className="mt-3 divide-y divide-line text-[13px]">
            {stuck.map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-3 py-2">
                <span>
                  {o.orderName} · {o.amountKrw.toLocaleString("ko-KR")}원 · {formatDate(o.updatedAt)}
                </span>
                {o.paymentKey ? (
                  <form action={reconcileAction}>
                    <input type="hidden" name="paymentKey" value={o.paymentKey} />
                    <Button>다시 확인</Button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <form className="mb-4 flex max-w-[560px] gap-2">
        <Input name="q" defaultValue={q} placeholder="닉네임, 이메일, 회원 번호, 결제 번호" />
        <Button variant="primary">찾기</Button>
      </form>
      {rows.length ? (
        <Card className="divide-y divide-line">
          {rows.map((r) => (
            <Link key={r.id} href={`/studio/members/${r.id}`} className="flex items-center justify-between gap-3 px-4 py-3 text-[13.5px] hover:bg-paper-sunk">
              <span className="min-w-0">
                <span className="font-semibold">{r.nickname}</span> <span className="text-ink-faint">{r.email ?? ""}</span>
              </span>
              <span className="flex flex-none items-center gap-2 text-[12px] text-ink-faint">
                {r.restrictedUntil && r.restrictedUntil > new Date() ? <Badge tone="plum">제한</Badge> : null}
                {r.termsAgreedAt ? null : <Badge>동의 전</Badge>}
                {formatDate(r.createdAt)}
              </span>
            </Link>
          ))}
        </Card>
      ) : (
        <Empty>찾는 회원이 없어요.</Empty>
      )}

      <h2 className="mb-2 mt-8 text-[15px] font-semibold">관리자 작업 기록</h2>
      <Card className="divide-y divide-line text-[12.5px]">
        {logs.map((l) => (
          <div key={l.id} className="flex justify-between gap-3 px-4 py-2">
            <span>
              {l.action} <span className="text-ink-faint">{l.target}</span>
            </span>
            <span className="flex-none text-ink-faint">{formatDate(l.createdAt)}</span>
          </div>
        ))}
      </Card>
    </>
  );
}
