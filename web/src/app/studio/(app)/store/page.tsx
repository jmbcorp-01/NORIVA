import { asc, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { Badge, Button, Card, Input, Label, Notice, PageHeader } from "@/components/ui";
import { createProduct, deleteProduct, updateProduct, updateRental, updateSaleDefaults, updateSeriesSale, updateWebPay, updateReaderWebtoon } from "@/app/studio/store-actions";
import { webtoonOnReader } from "@/lib/reader-visibility";
import { creemConfigured, creemEnv } from "@/lib/creem";
import { webPaySettings } from "@/lib/web-pay-mode";
import { livePassOffer, savedPassOffer } from "@/lib/web-pass-offer";
import { defaultFreeEpisodes } from "@/lib/sale-defaults";
import { freeCta } from "@/lib/free-episodes";
import { rentalForNewSeries, rentalPacks } from "@/lib/rental";
import { storeConfigured } from "@/lib/store-verify";
import { testPaymentsEnabled } from "@/lib/commerce";

export const dynamic = "force-dynamic";

/** 판매 관리: 등불 상품(스토어 상품 ID 포함)과 작품별 판매 설정 */
export default async function Store({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  const sp = await searchParams;
  const { coinProducts, series, episodes } = schema;
  const [products, seriesRows, defaults] = await Promise.all([
    db.select().from(coinProducts).orderBy(asc(coinProducts.sort), asc(coinProducts.priceKrw)),
    db
      .select({
        id: series.id,
        title: series.title,
        paid: series.paid,
        freeEpisodes: series.freeEpisodes,
        waitFree: series.waitFree,
        rental: series.rental,
        waitFreeExclude: series.waitFreeExclude,
        earlyPrice: series.earlyPrice,
        format: series.format,
        isDummy: series.isDummy,
        price: sql<number>`coalesce(max(${episodes.priceCoins}), 3)::int`,
        count: sql<number>`count(${episodes.id})::int`,
        published: sql<number>`count(${episodes.id}) filter (where ${episodes.status} in ('published', 'scheduled') and ${episodes.publishAt} <= now())::int`,
      })
      .from(series)
      .leftJoin(episodes, eq(episodes.seriesId, series.id))
      .groupBy(series.id)
      .orderBy(asc(series.isDummy), asc(series.title)),
    defaultFreeEpisodes(),
  ]);
  const [packs, rentalNew] = await Promise.all([rentalPacks(), rentalForNewSeries()]);
  const webPay = await webPaySettings();
  const webtoonOn = await webtoonOnReader();
  // 독자에게 공개된 회차가 있는 웹툰 작품 수 (실제 작품 / 샘플)
  const liveWebtoons = seriesRows.filter((r) => r.format === "webtoon" && r.published > 0);
  const liveWebtoonReal = liveWebtoons.filter((r) => !r.isDummy).length;
  const [passSaved, passLive] = await Promise.all([savedPassOffer(), livePassOffer()]);
  const creem = creemConfigured();
  const apple = storeConfigured("app_store");
  const google = storeConfigured("play");

  return (
    <>
      <PageHeader title="판매 관리" sub="등불 상품과 작품별 판매 조건을 정해요. 독자 화면의 등불 충전과 회차 잠금에 바로 반영돼요." />
      <Notice>{sp.error}</Notice>
      {sp.saved ? <Notice tone="pine">저장했어요.</Notice> : null}

      <Card className="mb-6 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold">독자 화면에 웹툰 보이기</h2>
            <p className="mt-1 text-[12.5px] leading-relaxed text-ink-faint">
              끄면 독자 화면(웹·앱)에서 웹툰 탭이 사라지고, 홈·탐색·검색·서재에 웹소설만 보여요. 웹툰 작품·회차 주소로 들어와도 &lsquo;없는 페이지&rsquo;로 보여요.
              스튜디오에서 웹툰을 만들고 발행하는 일은 그대로 할 수 있어요. 켜면 바로 다시 보여요.
            </p>
          </div>
          <Badge tone={webtoonOn ? "pine" : "neutral"}>{webtoonOn ? "보이는 중" : "숨김"}</Badge>
        </div>
        <p className="mt-3 text-[12.5px] text-ink-soft">
          공개된 회차가 있는 웹툰: <b>{liveWebtoonReal}편</b>
          {liveWebtoons.length > liveWebtoonReal ? ` (샘플 ${liveWebtoons.length - liveWebtoonReal}편 따로)` : ""}
          {webtoonOn ? " · 지금 독자에게 보여요" : " · 지금 독자에게 숨겨져 있어요"}
        </p>
        <form action={updateReaderWebtoon} className="mt-3">
          <input type="hidden" name="on" value={webtoonOn ? "0" : "1"} />
          <Button variant={webtoonOn ? "quiet" : "primary"}>{webtoonOn ? "웹툰 숨기기" : "웹툰 보이기"}</Button>
        </form>
      </Card>

      <Card className="mb-6 p-5">
        <h2 className="text-[15px] font-semibold">결제 연결 상태</h2>
        <div className="mt-3 flex flex-wrap gap-2 text-[13px]">
          <Badge tone={apple ? "pine" : "neutral"}>iOS App Store {apple ? "연결됨" : "설정 전"}</Badge>
          <Badge tone={google ? "pine" : "neutral"}>Android Google Play {google ? "연결됨" : "설정 전"}</Badge>
          <Badge tone={testPaymentsEnabled() ? "ochre" : "neutral"}>시험 결제 {testPaymentsEnabled() ? "켜짐" : "꺼짐"}</Badge>
        </div>
        <p className="mt-3 text-[12.5px] leading-relaxed text-ink-faint">
          앱 출시 때 App Store Connect와 Play Console에 아래 &apos;스토어 상품 ID&apos;와 같은 ID로 소모성 상품을 만들고, 키를 AWS Secrets Manager에 넣으면 연결돼요
          (APPLE_IAP_ISSUER_ID, APPLE_IAP_KEY_ID, APPLE_IAP_PRIVATE_KEY, APPLE_BUNDLE_ID / GOOGLE_PLAY_PACKAGE, GOOGLE_PLAY_SERVICE_ACCOUNT).
          스토어 가격은 정해진 가격 단계에서 골라야 해서, 여기 원화 가격도 그 단계에 맞춰 주세요.
        </p>
      </Card>

      <Card className="mb-6 p-5">
        <h2 className="text-[15px] font-semibold">웹 결제</h2>
        <p className="mt-1 text-[12.5px] leading-relaxed text-ink-faint">
          웹(k-noriva.com)에서 결제를 어떻게 받을지 정해요. 앱 안에서는 이 설정과 상관없이 App Store·Google Play 결제만 보여요 (스토어 규정상 앱 안에는 웹 결제나
          앱 설치 안내를 넣지 않아요). 같은 계정이라 앱에서 충전한 등불은 웹에서도 바로 써요.
        </p>
        <form action={updateWebPay} className="mt-4 space-y-3">
          <label className="flex items-start gap-2 text-[13.5px]">
            <input type="radio" name="mode" value="app" defaultChecked={webPay.mode === "app"} className="mt-1" />
            <span>
              <b>앱에서 충전하도록 안내</b> · 웹에서는 결제하지 않고, 등불 충전 화면과 패스 화면에 &lsquo;등불 충전은 NORIVA 앱에서&rsquo; 안내와 스토어 버튼을 보여요. 패스
              광고는 숨겨요. 읽기는 웹에서도 그대로 돼요.
            </span>
          </label>
          <label className={`flex items-start gap-2 text-[13.5px] ${creem ? "" : "opacity-60"}`}>
            <input type="radio" name="mode" value="creem" defaultChecked={webPay.saved === "creem"} disabled={!creem} className="mt-1" />
            <span>
              <b>Creem으로 패스·등불 판매</b> · 웹에서 NORIVA 패스와, 아래 등불 상품 가운데 &lsquo;웹 Creem 상품 ID&rsquo;와 &lsquo;웹 가격&rsquo;을 적은 묶음을 Creem 결제 창으로 팔아요. 두 칸이 빈 묶음은 웹에서 팔지 않아요.{" "}
              {creem ? <Badge tone={creemEnv() === "live" ? "pine" : "ochre"}>{creemEnv() === "live" ? "실제 결제" : "시험 모드"}</Badge> : <Badge tone="neutral">Creem 키 설정 전</Badge>}
            </span>
          </label>
          <div className="grid gap-3 md:grid-cols-2">
            <label>
              <Label>App Store 주소 (출시 후)</Label>
              <Input name="iosUrl" type="url" placeholder="https://apps.apple.com/kr/app/..." defaultValue={webPay.iosUrl} />
            </label>
            <label>
              <Label>Google Play 주소 (출시 후)</Label>
              <Input name="androidUrl" type="url" placeholder="https://play.google.com/store/apps/details?id=kr.noriva.app" defaultValue={webPay.androidUrl} />
            </label>
          </div>
          <div className="rounded-[6px] border border-line p-3 text-[12.5px] leading-relaxed">
            <p>
              <b>웹 패스 가격·무료 체험</b> · Creem 대시보드의 패스 상품에서 자동으로 읽어요 (10분마다). Creem에서 바꾸면 사이트도 따라 바뀌어요.
            </p>
            <p className="mt-1">
              지금 Creem 값:{" "}
              <b>
                {passLive.usd ? `월 US$${passLive.usd}` : "가격 못 읽음"} · {passLive.trialDays !== null ? `체험 ${passLive.trialDays}일` : "체험 기간 못 읽음"}
              </b>
            </p>
            <p className="mt-1 text-ink-faint">못 읽은 값은 아래 예비 값을 보여 줘요. 예비 값은 Creem 설정과 같게 적어 두세요.</p>
            <div className="mt-2 grid gap-3 md:grid-cols-2">
              <label>
                <Label>예비 가격 (US$)</Label>
                <Input name="passUsd" inputMode="decimal" defaultValue={passSaved.usd} />
              </label>
              <label>
                <Label>예비 무료 체험 (일)</Label>
                <Input name="passTrialDays" type="number" min={0} max={90} defaultValue={passSaved.trialDays} />
              </label>
            </div>
          </div>
          <p className="text-[12px] text-ink-faint">스토어 주소가 비어 있으면 버튼 대신 &lsquo;App Store나 Google Play에서 NORIVA를 검색해 주세요&rsquo;라고 안내해요.</p>
          <Button variant="primary">저장</Button>
        </form>
        <p className="mt-3 text-[12.5px] text-ink-soft">
          지금 웹 결제: <b>{webPay.mode === "creem" ? "Creem 패스·등불 판매" : "앱에서 충전하도록 안내"}</b>
          {webPay.saved === "creem" && !creem ? " (Creem을 골랐지만 키가 없어서 앱 안내로 보여요)" : ""}
        </p>
      </Card>

      <h2 className="mb-3 text-[16px] font-semibold">등불 상품</h2>
      <div className="space-y-3">
        {products.map((p) => (
          <Card key={p.id} className="p-4">
            <form action={updateProduct} className="grid grid-cols-2 gap-3 md:grid-cols-[80px_80px_100px_1fr_1fr_1fr_90px_90px_60px]">
              <input type="hidden" name="id" value={p.id} />
              <ProductFields p={p} />
              <div className="col-span-2 flex items-center gap-3 md:col-span-9">
                <label className="flex items-center gap-1.5 text-[13px]">
                  <input type="checkbox" name="active" defaultChecked={p.active} /> 판매 중
                </label>
                <Button variant="primary">저장</Button>
                <Button variant="danger" formAction={deleteProduct}>
                  삭제
                </Button>
              </div>
            </form>
          </Card>
        ))}
        <Card className="border-dashed p-4">
          <p className="mb-3 text-[13px] font-semibold">새 상품 추가</p>
          <form action={createProduct} className="grid grid-cols-2 gap-3 md:grid-cols-[80px_80px_100px_1fr_1fr_1fr_90px_90px_60px]">
            <ProductFields />
            <div className="col-span-2 flex items-center gap-3 md:col-span-9">
              <label className="flex items-center gap-1.5 text-[13px]">
                <input type="checkbox" name="active" defaultChecked /> 판매 중
              </label>
              <Button variant="seal">추가</Button>
            </div>
          </form>
        </Card>
      </div>

      <h2 className="mb-3 mt-10 text-[16px] font-semibold">무료 회차 기본값</h2>
      <Card className="mb-6 p-5">
        <form action={updateSaleDefaults} className="flex flex-wrap items-end gap-4">
          <label className="w-[150px]">
            <Label>웹툰 처음 무료 회차</Label>
            <Input type="number" name="freeWebtoon" min={0} max={999} defaultValue={defaults.webtoon} />
          </label>
          <label className="w-[150px]">
            <Label>웹소설 처음 무료 회차</Label>
            <Input type="number" name="freeNovel" min={0} max={999} defaultValue={defaults.novel} />
          </label>
          <label className="flex items-center gap-1.5 text-[13px]">
            <input type="checkbox" name="applyAll" /> 지금 있는 작품에도 모두 적용 (샘플 제외)
          </label>
          <Button variant="primary">저장</Button>
        </form>
        <p className="mt-3 text-[12.5px] leading-relaxed text-ink-faint">
          새 작품을 만들 때 이 값이 그 작품의 무료 회차로 들어가요 (새 작품 화면에서 바꿀 수도 있어요). 작품마다 다르게 하려면 아래 작품별 설정에서 바꿔요.
          무료 회차는 회차 잠금, 작품 상세 페이지의 &lsquo;무료&rsquo; 안내, 예고편 끝 화면(예: {freeCta({ paid: true, freeEpisodes: defaults.novel }).cta.ko} /{" "}
          {freeCta({ paid: true, freeEpisodes: defaults.novel }).cta.en})에 함께 쓰여요. 이미 만든 예고편은 홍보 영상 화면에서 다시 만들면 끝 화면만 바뀌어요 (작품당 약 $0.1).
        </p>
      </Card>

      <h2 className="mb-3 text-[16px] font-semibold">대여권</h2>
      <Card className="mb-6 p-5">
        <form action={updateRental} className="flex flex-wrap items-end gap-4">
          {packs.map((p) => (
            <label key={p.size} className="w-[120px]">
              <Label>{p.size}회권 (등불)</Label>
              <Input type="number" name={`price${p.size}`} min={1} max={10000} required defaultValue={p.price} />
            </label>
          ))}
          <label className="flex items-center gap-1.5 text-[13px]">
            <input type="checkbox" name="forNew" defaultChecked={rentalNew} /> 새 작품도 대여권으로 시작
          </label>
          <label className="flex items-center gap-1.5 text-[13px]">
            <input type="checkbox" name="applyAll" /> 지금 있는 작품에 모두 켜기 (샘플 제외)
          </label>
          <Button variant="primary">저장</Button>
        </form>
        <p className="mt-3 text-[12.5px] leading-relaxed text-ink-faint">
          독자가 등불로 대여권을 사서, 한 장으로 회차 하나를 연 때부터 24시간 봐요. 선공개 회차도 열 수 있어요. 대여권을 켠 작품은 등불 소장을 팔지 않고
          대여권·패스·기다무로만 열려요 (이미 소장한 회차는 그대로 볼 수 있어요). &lsquo;유료&rsquo;인 작품의 무료 회차 다음부터 적용돼요.
        </p>
      </Card>

      <h2 className="mb-3 text-[16px] font-semibold">작품별 판매 설정</h2>
      <p className="mb-3 text-[12.5px] text-ink-faint">
        유료를 끄면 모든 회차가 무료예요 (오픈 베타). 이때 예고편 끝 화면은 &lsquo;무료로 보기&rsquo;로 나와요. 선공개 회차는 기다무로 열 수 없어요. 웹소설 기본값은 1화 등불 1개, 선공개
        등불 2개, 최신 10화 기다무 제외예요. 대여권을 켠 작품은 &lsquo;1화 등불&rsquo;과 &lsquo;선공개 등불&rsquo;을 쓰지 않아요.
      </p>
      <div className="space-y-2">
        {seriesRows.map((s) => (
          <Card key={s.id} className="p-4">
            <form action={updateSeriesSale} className="flex flex-wrap items-end gap-4">
              <input type="hidden" name="id" value={s.id} />
              <div className="min-w-[180px] flex-1">
                <p className="text-[14px] font-semibold">
                  {s.title} {s.format === "novel" ? <Badge tone="indigo">웹소설</Badge> : null} {s.isDummy ? <Badge tone="plum">샘플</Badge> : null}
                </p>
                <p className="text-[12px] text-ink-faint">
                  회차 {s.count}개 · 예고편 끝 화면: {freeCta(s).cta.ko}
                </p>
              </div>
              <label className="flex items-center gap-1.5 text-[13px]">
                <input type="checkbox" name="paid" defaultChecked={s.paid} disabled={s.isDummy} /> 유료
              </label>
              <label className="w-[110px]">
                <Label>처음 무료 회차</Label>
                <Input type="number" name="freeEpisodes" min={0} defaultValue={s.freeEpisodes} />
              </label>
              <label className="flex items-center gap-1.5 text-[13px]">
                <input type="checkbox" name="rental" defaultChecked={s.rental} /> 대여권
              </label>
              <label className="w-[100px]">
                <Label>1화 등불</Label>
                <Input type="number" name="priceCoins" min={0} max={100} defaultValue={s.price} />
              </label>
              <label className="w-[100px]">
                <Label>선공개 등불</Label>
                <Input type="number" name="earlyPrice" min={0} max={100} defaultValue={s.earlyPrice} />
              </label>
              <label className="flex items-center gap-1.5 text-[13px]">
                <input type="checkbox" name="waitFree" defaultChecked={s.waitFree} /> 기다무
              </label>
              <label className="w-[130px]">
                <Label>기다무 빼는 최신 회차</Label>
                <Input type="number" name="waitFreeExclude" min={0} max={100} defaultValue={s.waitFreeExclude} />
              </label>
              <Button variant="primary" disabled={s.isDummy}>
                저장
              </Button>
            </form>
          </Card>
        ))}
      </div>
    </>
  );
}

function ProductFields({ p }: { p?: typeof schema.coinProducts.$inferSelect }) {
  return (
    <>
      <label>
        <Label>등불</Label>
        <Input type="number" name="coins" min={1} required defaultValue={p?.coins} />
      </label>
      <label>
        <Label>보너스</Label>
        <Input type="number" name="bonusCoins" min={0} defaultValue={p?.bonusCoins ?? 0} />
      </label>
      <label>
        <Label>가격(원)</Label>
        <Input type="number" name="priceKrw" min={100} step={100} required defaultValue={p?.priceKrw} />
      </label>
      <label>
        <Label>iOS 상품 ID</Label>
        <Input name="appleProductId" placeholder="kr.noriva.coins.10" defaultValue={p?.appleProductId} />
      </label>
      <label>
        <Label>Android 상품 ID</Label>
        <Input name="googleProductId" placeholder="coins_10" defaultValue={p?.googleProductId} />
      </label>
      <label>
        <Label>웹 Creem 상품 ID</Label>
        <Input name="creemProductId" placeholder="prod_… (웹 판매 안 하면 비움)" defaultValue={p?.creemProductId} />
      </label>
      <label>
        <Label>웹 가격(US$)</Label>
        <Input name="priceUsd" inputMode="decimal" placeholder="3.99" defaultValue={p?.priceUsdCents ? (p.priceUsdCents / 100).toFixed(2) : ""} />
      </label>
      <label>
        <Label>배지</Label>
        <Input name="badge" maxLength={12} placeholder="많이 사요" defaultValue={p?.badge} />
      </label>
      <label>
        <Label>순서</Label>
        <Input type="number" name="sort" min={0} defaultValue={p?.sort ?? 0} />
      </label>
    </>
  );
}
