export function IconHome({ active }: { active?: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={active ? 1.8 : 1.6} strokeLinejoin="round" aria-hidden="true">
      <path d="M4 11l8-6 8 6v9H4z" />
      <path d="M10 20v-5h4v5" />
    </svg>
  );
}
export function IconCompass({ active }: { active?: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={active ? 1.8 : 1.6} aria-hidden="true">
      <circle cx="12" cy="12" r="8" />
      <path d="M15 9l-2 4-4 2 2-4z" strokeLinejoin="round" />
    </svg>
  );
}
export function IconBack() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <path d="M15 5l-7 7 7 7" />
    </svg>
  );
}
export function IconChevron() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <path d="M9 5l7 7-7 7" />
    </svg>
  );
}
export function IconBooks({ active }: { active?: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={active ? 1.8 : 1.6} strokeLinejoin="round" aria-hidden="true">
      <path d="M5 4h4v16H5zM10 4h4v16h-4zM15.5 5l3.6 1-3.4 14-3.6-1" />
    </svg>
  );
}
export function IconPerson({ active }: { active?: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={active ? 1.8 : 1.6} aria-hidden="true">
      <circle cx="12" cy="9" r="3.5" />
      <path d="M5 20c1.2-3.6 4-5 7-5s5.8 1.4 7 5" strokeLinecap="round" />
    </svg>
  );
}
export function IconBookmark({ filled }: { filled?: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 4h12v16l-6-4-6 4z" />
    </svg>
  );
}
export function IconBell() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 16v-5a6 6 0 0112 0v5l1.5 2h-15zM10 21h4" />
    </svg>
  );
}
export function IconSearch({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-4-4" strokeLinecap="round" />
    </svg>
  );
}
export function IconHeart({ filled }: { filled?: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 20s-7-4.4-7-10a4 4 0 017-2.6A4 4 0 0119 10c0 5.6-7 10-7 10z" />
    </svg>
  );
}
export function IconClock({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="12" cy="13" r="8" />
      <path d="M12 9v4l3 2M9 2h6" strokeLinecap="round" />
    </svg>
  );
}
export function IconLock() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V8a4 4 0 018 0v3" />
    </svg>
  );
}
/** 등불 표시: 불 켜진 둥근 초롱. 작은 크기에서도 또렷하게 굵은 면으로 그려요. */
export function LanternIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="inline-block flex-none">
      <path d="M12 .8v2.4" stroke="#7a4f12" strokeWidth="1.8" strokeLinecap="round" />
      <rect x="7.6" y="2.8" width="8.8" height="2.6" rx="1" fill="#7a4f12" />
      <ellipse cx="12" cy="12.2" rx="8.2" ry="7.4" fill="#f0a521" />
      <ellipse cx="12" cy="12.2" rx="5.2" ry="5.6" fill="#ffd45e" />
      <ellipse cx="12" cy="12.4" rx="2.4" ry="3" fill="#fff6d6" />
      <path d="M12 4.9v14.6" stroke="#c97a12" strokeWidth="1" opacity=".55" />
      <rect x="7.6" y="18.9" width="8.8" height="2.6" rx="1" fill="#7a4f12" />
      <path d="M12 21.4v1.8" stroke="#7a4f12" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}
