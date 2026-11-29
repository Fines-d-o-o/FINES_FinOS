import type { ReactNode } from "react";
import type { Metadata } from "next";
import { Okvir } from "@/components/Okvir";
import { ZaklepAdmin } from "@/components/admin/ZaklepAdmin";

export const metadata: Metadata = { title: "Administracija | FIN:OS" };

export default function AdministracijaLayout({ children }: { children: ReactNode }) {
  // Prijava je ena (domača stran FIN:OS); Administracija sme samo Super Admin, FIN:TV vklopljena aplikacija FIN:TV
  return (
    <Okvir>
      <ZaklepAdmin>{children}</ZaklepAdmin>
    </Okvir>
  );
}
