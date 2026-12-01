import type { MetadataRoute } from "next";
import { listSeries } from "@/lib/reader";
import { siteUrl } from "@/lib/site-url";

// 작품이 늘면 바뀌므로 한 시간마다 새로 만들어요.
export const revalidate = 3600;

const STATIC = ["", "/explore", "/notices", "/support", "/legal/terms", "/legal/privacy", "/legal/refund", "/legal/youth", "/legal/operations"];

/** 검색 엔진에 알려 줄 주소: 공개된 회차가 있는 작품(시험용 작품 제외)과 기본 화면. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = siteUrl();
  const pages: MetadataRoute.Sitemap = STATIC.map((p) => ({ url: `${base}${p}`, changeFrequency: "daily" }));
  try {
    const works = await listSeries("ko");
    for (const s of works) {
      if (s.isDummy) continue;
      pages.push({ url: `${base}/series/${s.slug}`, lastModified: s.latestAt ?? undefined, changeFrequency: "daily" });
    }
  } catch (e) {
    console.error("sitemap: series failed", e);
  }
  return pages;
}
