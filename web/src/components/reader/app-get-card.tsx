import type { Dict } from "@/lib/i18n";
import { LanternIcon } from "./icons";
import { btn } from "./parts";

/**
 * 웹 전용: '등불 충전은 NORIVA 앱에서' 안내와 스토어 버튼.
 * 앱 안에서는 절대 보이면 안 돼요 (애플·구글 규정: 앱 안에서 다른 결제 경로나 앱 설치 안내 금지). 부르는 쪽이 isAppRequest()로 막아요.
 * 스토어 주소가 없으면(출시 전) 버튼 대신 '스토어에서 NORIVA 검색' 안내를 보여요.
 */
export function AppGetCard({ t, iosUrl, androidUrl, className = "" }: { t: Dict; iosUrl: string; androidUrl: string; className?: string }) {
  const links = [
    { href: iosUrl, label: t.appStore },
    { href: androidUrl, label: t.googlePlay },
  ].filter((l) => l.href);
  return (
    <div className={`rounded-[10px] border border-line bg-paper-raised p-4 ${className}`}>
      <p className="flex items-center gap-2 text-[15px] font-bold">
        <LanternIcon size={18} /> {t.appGetTitle}
      </p>
      <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-soft">{t.appGetBody}</p>
      {links.length ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {links.map((l) => (
            <a key={l.label} href={l.href} target="_blank" rel="noopener noreferrer" className={`${btn.small} bg-ink text-paper`}>
              {l.label}
            </a>
          ))}
        </div>
      ) : (
        <p className="mt-2 text-[12.5px] font-semibold text-ink">{t.appGetSearch}</p>
      )}
    </div>
  );
}
