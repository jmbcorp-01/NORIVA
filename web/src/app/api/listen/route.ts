import { NextResponse } from "next/server";
import { canRead } from "@/lib/commerce";
import { getLocale } from "@/lib/i18n";
import { episodeHeading, listenItems, listenNextFrom } from "@/lib/listen";
import { getEpisode } from "@/lib/reader";
import { currentReader } from "@/lib/reader-auth";

export const dynamic = "force-dynamic";

/**
 * 웹소설 듣기: 한 회차를 읽어 줄 덩어리로 나눠 줘요. 화면을 꺼 둔 채 다음 화로 넘어갈 때도 이걸 불러요.
 * 뷰어와 같은 기준으로 볼 수 있는 회차만 주고, 다음 화를 이어 들을 수 있는지도 함께 알려 줘요.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const slug = url.searchParams.get("slug") ?? "";
  const ep = url.searchParams.get("ep") ?? "";
  if (!slug || slug.length > 120 || !/^\d{1,4}$/.test(ep)) return NextResponse.json({ error: "bad request" }, { status: 400 });
  const locale = await getLocale();
  const data = await getEpisode(slug, Number(ep), locale);
  if (!data || data.kind !== "novel") return NextResponse.json({ error: "not found" }, { status: 404 });
  const reader = await currentReader();
  const gate = await canRead(reader?.id ?? null, slug, data.episode.number);
  if (!gate.ok) return NextResponse.json({ error: "locked" }, { status: 403 });
  const nextGate = data.next !== null ? await canRead(reader?.id ?? null, slug, data.next) : null;
  return NextResponse.json(
    {
      slug,
      ep: data.episode.number,
      seriesTitle: data.series.title,
      title: data.episode.title,
      lang: data.textLocale,
      panelCount: data.paragraphs.length,
      items: listenItems(data.paragraphs, episodeHeading(data.textLocale, data.episode.number, data.episode.title)),
      next: listenNextFrom(data.next, nextGate?.access ?? null),
    },
    { headers: { "cache-control": "private, no-store" } },
  );
}
