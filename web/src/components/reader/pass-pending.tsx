"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** 결제 직후: 알림이 도착해 패스가 켜질 때까지 몇 초마다 새로 고쳐요 (최대 1분) */
export function PassPendingRefresh() {
  const router = useRouter();
  useEffect(() => {
    let n = 0;
    const id = setInterval(() => {
      n += 1;
      if (n > 20) clearInterval(id);
      else router.refresh();
    }, 3000);
    return () => clearInterval(id);
  }, [router]);
  return null;
}
