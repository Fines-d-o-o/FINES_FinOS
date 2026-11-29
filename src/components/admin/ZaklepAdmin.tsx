"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useDostop, Zaklep } from "@/components/Seja";
import { IskanjeAdmin } from "./IskanjeAdmin";

/** Zaklep Administracije: Super Admin; stran FIN:TV pa vklopljena aplikacija FIN:TV (tudi Super Admin jo mora imeti). */
export function ZaklepAdmin({ children }: { children: ReactNode }) {
  const tv = /^\/administracija\/tv(\/|$)/.test(usePathname());
  const admin = useDostop();
  return (
    <>
      <Zaklep naslov={tv ? "FIN:TV" : "Administracija"} aplikacija={tv ? "tv" : undefined}>
        {children}
      </Zaklep>
      {/* Ctrl+K - iskanje po vsej Administraciji */}
      {admin && <IskanjeAdmin />}
    </>
  );
}
