import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site-url";

/** 검색 엔진 안내: 작품·공지·정책은 열고, 관리 화면·결제·내 정보는 닫아요. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/studio", "/api", "/pay", "/auth", "/me", "/signup", "/coins/checkout"] }],
    sitemap: `${siteUrl()}/sitemap.xml`,
  };
}
