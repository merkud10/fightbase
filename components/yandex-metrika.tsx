"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";

import { trackMetrikaPageHit } from "@/lib/metrika";

function MetrikaPageHit() {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  useEffect(trackMetrikaPageHit, [pathname, searchParams]);

  return null;
}

export function YandexMetrikaHit() {
  return (
    <Suspense fallback={null}>
      <MetrikaPageHit />
    </Suspense>
  );
}
