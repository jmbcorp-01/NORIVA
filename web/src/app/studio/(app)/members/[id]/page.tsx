import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { Badge, Button, Card, formatDate, Input, Label, Notice, PageHeader, Select } from "@/components/ui";
import { cancelTicketsAction, grantAction, refundAction, restrictAction } from "@/app/studio/member-actions";
import { requireOwner } from "@/lib/auth";
import { audit, memberDetail } from "@/lib/members";
import { ticketCount, ticketPurchases } from "@/lib/rental";
import { quoteWebRefund } from "@/lib/web-pay";

export const dynamic = "force-dynamic";

const STORE: Record<string, string> = { web: "웹(토스)", creem: "웹(Creem)", paddle: "웹(Paddle)", app_store: "App Store", play: "Google Play", test: "시험" };
const STATUS: Record<string, string> = { paid: "결제 완료", refunded: "환불", partial_refunded: "부분 환불", failed: "실패" };
const REASON: Record<string, string> = { charge: "충전", unlock: "회차 열기", refund: "환불", event: "지급", expire: "소멸", rental: "대여권 구매", rental_cancel: "대여권 구매 취소", pass: "패스 혜택" };

export default async function Member({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ done?: string; error?: string }> }) {
  const owner = await requireOwner();
  const { id } = await params;
  const sp = await searchParams;
  const m = await memberDetail(id);
  if (!m) notFound();
  await audit(owner.email, "view_member", id);
  const [tickets, bought] = await Promise.all([ticketCount(id), ticketPurchases(id)]);
  const r = m.reader;
  const restricted = r.restrictedUntil && r.restrictedUntil > new Date();
  // 환불할 수 있는 결제마다 규정대로 계산한 금액을 미리 보여줘요
  const quotes = new Map(
    await Promise.all(
      m.payments
        .filter((p) => p.status === "paid" && (p.store === "web" || p.store === "test"))
        .map(async (p) => [p.id, { normal: await quoteWebRefund(p.id), fault: await quoteWebRefund(p.id, true) }] as const),
    ),
  );

  return (
    <>
      <PageHeader title={r.nickname} sub={`${r.email ?? "이메일 없음"} · 가입 ${formatDate(r.createdAt)} · ${m.identities.map((i) => i.provider).join(", ")}`} />
      <Notice>{sp.error}</Notice>
      {sp.done ? <Notice tone="pine">{sp.done}</Notice> : null}

      <div className="mb-6 grid gap-3 md:grid-cols-3">
        <Card className="p-4 text-[13px]">
          <p className="text-[12px] text-ink-faint">등불</p>
          <p className="mt-1 text-[18px] font-semibold">{(m.wallet.paid + m.wallet.free).toLocaleString()}</p>
          <p className="text-ink-faint">
            충전 {m.wallet.paid} · 보너스 {m.wallet.free} · 대여권 {tickets}장
          </p>
        </Card>
        <Card className="p-4 text-[13px]">
          <p className="text-[12px] text-ink-faint">동의</p>
          <p className="mt-1">약관 {r.termsVersion ?? "동의 전"} {r.termsAgreedAt ? `(${formatDate(r.termsAgreedAt)})` : ""}</p>
          <p>광고성 정보 {r.marketingAgreedAt ? `동의 ${formatDate(r.marketingAgreedAt)}` : "미동의"}</p>
          <p>야간 알림 {r.nightPushAgreedAt ? "동의" : "미동의"}</p>
        </Card>
        <Card className="p-4 text-[13px]">
          <p className="text-[12px] text-ink-faint">상태</p>
          <p className="mt-1">{restricted ? <Badge tone="plum">이용 제한 ~ {formatDate(r.restrictedUntil)}</Badge> : <Badge tone="pine">정상</Badge>}</p>
          {restricted && r.restrictReason ? <p className="mt-1 text-ink-faint">사유: {r.restrictReason}</p> : null}
          <p className="mt-1 text-ink-faint">마지막 로그인 {formatDate(r.lastLoginAt)}</p>
        </Card>
      </div>

      <h2 className="mb-2 text-[15px] font-semibold">결제</h2>
      <Card className="mb-6 divide-y divide-line">
        {m.payments.length ? (
          m.payments.map((p) => {
            const q = quotes.get(p.id);
            return (
              <div key={p.id} className="px-4 py-3 text-[13px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <span className="font-semibold">{p.currency === "KRW" ? `${p.amountKrw.toLocaleString("ko-KR")}원` : `${p.currency} ${(p.amountMinor / 100).toLocaleString("ko-KR")}`}</span> · {STORE[p.store] ?? p.store} · {formatDate(p.createdAt)}{" "}
                    <span className="text-ink-faint">{p.storeTransactionId}</span>
                  </span>
                  <Badge tone={p.status === "paid" ? "pine" : "neutral"}>{STATUS[p.status] ?? p.status}</Badge>
                </div>
                {q ? (
                  <form action={refundAction} className="mt-2 flex flex-wrap items-end gap-2">
                    <input type="hidden" name="readerId" value={r.id} />
                    <input type="hidden" name="paymentId" value={p.id} />
                    <label className="min-w-[220px] flex-1">
                      <Label>환불 사유</Label>
                      <Input name="reason" placeholder="고객 요청 환불" maxLength={200} />
                    </label>
                    <Button name="ourFault" value="0" variant="danger" disabled={!q.normal.ok}>
                      {q.normal.ok ? `규정대로 ${q.normal.amountKrw.toLocaleString("ko-KR")}원 환불${q.normal.feeKrw ? ` (수수료 ${q.normal.feeKrw.toLocaleString("ko-KR")}원)` : ""}` : q.normal.reason === "below_fee" ? "수수료보다 적어 환불 불가" : "남은 등불 없음"}
                    </Button>
                    <Button name="ourFault" value="1" variant="danger" disabled={!q.fault.ok}>
                      {q.fault.ok ? `회사 잘못: ${q.fault.amountKrw.toLocaleString("ko-KR")}원 환불` : "회사 잘못 환불 불가"}
                    </Button>
                  </form>
                ) : p.status === "paid" && p.store === "creem" ? (
                  <p className="mt-1 text-[12px] text-ink-faint">웹(Creem) 결제는 Creem 관리 화면(Transactions)에서 환불해요. 환불되면 여기 상태가 자동으로 바뀌고, 등불 결제를 전액 환불하면 그 등불도 자동으로 회수돼요 (일부 환불은 등불을 직접 회수해 주세요). 패스를 바로 끄려면 Creem에서 구독도 해지해 주세요.</p>
                ) : p.status === "paid" && (p.store === "app_store" || p.store === "play") ? (
                  <p className="mt-1 text-[12px] text-ink-faint">앱스토어 결제는 회원이 스토어에 환불을 요청해요. 스토어에서 환불되면 등불은 자동으로 회수돼요.</p>
                ) : null}
              </div>
            );
          })
        ) : (
          <p className="px-4 py-4 text-[13px] text-ink-faint">결제가 없어요.</p>
        )}
      </Card>

      <div className="mb-6 grid gap-4 md:grid-cols-2">
        <Card className="p-5">
          <h2 className="text-[15px] font-semibold">보너스 등불 지급·회수</h2>
          <p className="mt-1 text-[12.5px] text-ink-faint">오류 보상이나 이벤트에 써요. 회수는 음수로 넣어요. 보너스 등불은 환불되지 않아요.</p>
          <form action={grantAction} className="mt-3 space-y-2">
            <input type="hidden" name="readerId" value={r.id} />
            <input type="hidden" name="key" value={randomUUID()} />
            <label className="block">
              <Label>등불 수</Label>
              <Input name="amount" type="number" min={-10000} max={10000} required />
            </label>
            <label className="block">
              <Label>사유</Label>
              <Input name="note" maxLength={200} required placeholder="예: 3화 그림 오류 보상" />
            </label>
            <Button variant="primary">반영하기</Button>
          </form>
        </Card>
        <Card className="p-5">
          <h2 className="text-[15px] font-semibold">이용 제한</h2>
          <p className="mt-1 text-[12.5px] text-ink-faint">운영정책 3항 기준: 1차 경고, 2차 7일, 3차 30일, 중대한 위반은 영구. 제한하면 바로 로그아웃돼요.</p>
          <form action={restrictAction} className="mt-3 space-y-2">
            <input type="hidden" name="readerId" value={r.id} />
            <label className="block">
              <Label>기간</Label>
              <Select name="days" defaultValue="7">
                <option value="7">7일</option>
                <option value="30">30일</option>
                <option value="forever">영구</option>
                <option value="0">제한 풀기</option>
              </Select>
            </label>
            <label className="block">
              <Label>사유 (회원에게 알릴 내용)</Label>
              <Input name="reason" maxLength={300} />
            </label>
            <Button variant="danger">적용하기</Button>
          </form>
        </Card>
      </div>

      {bought.length ? (
        <>
          <h2 className="mb-2 text-[15px] font-semibold">대여권 구매</h2>
          <Card className="mb-6 divide-y divide-line text-[12.5px]">
            {bought.map((b) => (
              <div key={b.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2">
                <span>
                  {b.delta}회권 · 등불 {b.coinsPaid + b.coinsFree}개 <span className="text-ink-faint">· {formatDate(b.createdAt)}</span>
                </span>
                {b.canceled ? (
                  <Badge>취소함</Badge>
                ) : (
                  <form action={cancelTicketsAction}>
                    <input type="hidden" name="readerId" value={r.id} />
                    <input type="hidden" name="purchaseId" value={b.id} />
                    <Button variant="danger" disabled={tickets < b.delta}>
                      {tickets < b.delta ? "이미 써서 취소 불가" : "취소하고 등불 돌려주기"}
                    </Button>
                  </form>
                )}
              </div>
            ))}
          </Card>
        </>
      ) : null}

      <h2 className="mb-2 text-[15px] font-semibold">등불 내역 (최근 50건)</h2>
      <Card className="mb-6 divide-y divide-line text-[12.5px]">
        {m.transactions.map((t) => (
          <div key={t.id} className="flex justify-between gap-3 px-4 py-2">
            <span>
              {REASON[t.reason] ?? t.reason} <span className="text-ink-faint">{t.reason === "event" ? t.refId : ""}</span>
            </span>
            <span className="flex-none">
              {t.deltaPaid ? `충전 ${t.deltaPaid > 0 ? "+" : ""}${t.deltaPaid} ` : ""}
              {t.deltaFree ? `보너스 ${t.deltaFree > 0 ? "+" : ""}${t.deltaFree} ` : ""}
              <span className="text-ink-faint">→ {t.balanceAfter} · {formatDate(t.createdAt)}</span>
            </span>
          </div>
        ))}
      </Card>

      <h2 className="mb-2 text-[15px] font-semibold">동의 기록</h2>
      <Card className="divide-y divide-line text-[12.5px]">
        {m.consents.map((c) => (
          <div key={c.id} className="flex justify-between px-4 py-2">
            <span>
              {c.kind} {c.agreed ? "동의" : "거부·철회"} <span className="text-ink-faint">{c.version}</span>
            </span>
            <span className="text-ink-faint">{formatDate(c.createdAt)}</span>
          </div>
        ))}
      </Card>
    </>
  );
}
