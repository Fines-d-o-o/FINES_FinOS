"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { Session } from "@supabase/supabase-js";
import { Home, LogOut, ShieldX } from "lucide-react";
import { getSupabase, supabaseConfigured } from "@/lib/supabase";
import { osveziTv } from "@/lib/tv";
import { jeUrednik, urednikiNastavljeni } from "@/lib/uredniki";
import { Button, ButtonLink } from "./ui/Button";
import { PraznoStanje } from "./ui/PraznoStanje";

// undefined = še preverjam, null = ni prijave
const SejaKontekst = createContext<Session | null | undefined>(undefined);
// dostop do Administracije: undefined = še preverjam
const DostopKontekst = createContext<boolean | undefined>(undefined);
// vklopljene aplikacije prijavljenega uporabnika (034: fos_moje_aplikacije); undefined = še preverjam
const AplikacijeKontekst = createContext<string[] | undefined>(undefined);
// funkcije prijavljenega uporabnika (008: super_admin, kadrovanje ...)
const FunkcijeKontekst = createContext<string[]>([]);

/** Prijavljen uporabnik (Supabase Auth) ali null (tudi, dokler se seja še preverja). */
export function useSeja() {
  return useContext(SejaKontekst) ?? null;
}

/** Seja s stanjem preverjanja: undefined = še preverjam, null = ni prijave. */
export function useSejaStanje() {
  return useContext(SejaKontekst);
}

/** Parameter domače strani: kam po prijavi (pot, s katere je bil uporabnik preusmerjen na prijavo). */
export const NAPREJ = "naprej";

/** Varna pot za vrnitev po prijavi (samo pot znotraj aplikacije, ne drug strežnik). */
export function potNaprej(iskanje: string): string | null {
  const pot = new URLSearchParams(iskanje).get(NAPREJ);
  return pot && pot.startsWith("/") && !pot.startsWith("//") ? pot : null;
}

/** true = prijavljen uporabnik sme v Administracijo in ureja (NEXT_PUBLIC_FOS_UREDNIKI ali Super Admin). */
export function useDostop() {
  return useContext(DostopKontekst) === true;
}

/** Dostop do Administracije: undefined = še preverjam (FIN:ME počaka, preden odloči, ali sme "Ogled kot"). */
export function useDostopStanje() {
  return useContext(DostopKontekst);
}

/** true = prijavljen uporabnik ima funkcijo (Nastavitve -> Pravice in dostopi). Zasilni račun nima nobene. */
export function useFunkcija(koda: string) {
  return useContext(FunkcijeKontekst).includes(koda);
}

/** Vklopljena aplikacija (zaposleni -> Dostopi), npr. "tv": undefined = še preverjam. Super Admin brez stikala nima dostopa. */
export function useAplikacija(koda: string): boolean | undefined {
  return useContext(AplikacijeKontekst)?.includes(koda);
}

export async function odjava() {
  await getSupabase().auth.signOut();
}

/** Seja za celo aplikacijo (root layout). Sama ne zaklene ničesar - zaklep je `Zaklep`. */
export function Seja({ children }: { children: ReactNode }) {
  const [seja, setSeja] = useState<Session | null | undefined>(undefined);
  const [funkcije, setFunkcije] = useState<{ uporabnik: string; kode: string[]; aplikacije: string[] | null } | null>(null);
  const [osvezi, setOsvezi] = useState(0);

  useEffect(() => {
    if (!supabaseConfigured) return;
    const sb = getSupabase();
    sb.auth.getSession().then(({ data }) => setSeja(data.session));
    const { data } = sb.auth.onAuthStateChange((_dogodek, s) => setSeja(s));
    return () => data.subscription.unsubscribe();
  }, []);

  // po spremembi dostopov (osveziZaposlene) jih preberi znova
  useEffect(() => {
    const ob = () => {
      setOsvezi((n) => n + 1);
      osveziTv(); // zasloni so ob izklopljenem FIN:TV prazni - po vklopu jih preberi takoj
    };
    window.addEventListener("fos-dostopi", ob);
    return () => window.removeEventListener("fos-dostopi", ob);
  }, []);

  // funkcije (ln_fos_zaposleni_funkcije) - preveri baza za prijavljenega uporabnika
  const idUporabnika = seja?.user.id;
  useEffect(() => {
    if (!idUporabnika) return;
    let ziv = true;
    const sb = getSupabase();
    Promise.all([sb.rpc("fos_moje_funkcije"), sb.rpc("fos_moje_aplikacije")]).then(async ([{ data, error }, apl]) => {
      // pred 008 je samo Super Admin (stolpec)
      const kode = !error ? ((data as string[] | null) ?? []) : (await sb.rpc("fos_je_super_admin")).data === true ? ["super_admin"] : [];
      // pred 034 (funkcije ni) FIN:TV sme Super Admin; ob drugi napaki nič; od 036 nikoli null (servisni račun = njegove aplikacije)
      const aplikacije = apl.error ? (apl.error.code === "PGRST202" && kode.includes("super_admin") ? ["tv"] : apl.error.code === "PGRST202" ? null : []) : (apl.data as string[] | null);
      if (ziv) setFunkcije({ uporabnik: idUporabnika, kode, aplikacije });
    });
    return () => {
      ziv = false;
    };
  }, [idUporabnika, osvezi]);

  const kode = funkcije && funkcije.uporabnik === seja?.user.id ? funkcije.kode : undefined;
  const dostop = !seja ? false : jeUrednik(seja.user.email) ? true : kode ? kode.includes("super_admin") : undefined;

  // račun brez zaposlenega: samo zasilni seznam (uredniki.ts)
  const aplikacije = !seja ? [] : kode ? (funkcije!.aplikacije ?? (jeUrednik(seja.user.email) ? ["tv"] : [])) : undefined;

  return (
    <SejaKontekst.Provider value={supabaseConfigured ? seja : null}>
      <DostopKontekst.Provider value={dostop}>
        <AplikacijeKontekst.Provider value={aplikacije}>
          <FunkcijeKontekst.Provider value={(seja && kode) || []}>{children}</FunkcijeKontekst.Provider>
        </AplikacijeKontekst.Provider>
      </DostopKontekst.Provider>
    </SejaKontekst.Provider>
  );
}

/**
 * Zaklep dela aplikacije (Administracija, FIN:ME). Prijava je ENA - na domači strani FIN:OS: brez prijave zaklep
 * preusmeri na domačo stran (?naprej= = vrnitev po prijavi). Prijavljen uporabnik brez dostopa (ni Super Admin in ni
 * na zasilnem seznamu NEXT_PUBLIC_FOS_UREDNIKI) dobi "Ni dovoljenja" z vrnitvijo na začetno stran in odjavo.
 */
export function Zaklep({ children, naslov, samoPrijava, aplikacija }: { children: ReactNode; naslov: string; /** Odloča vklopljena aplikacija (npr. "tv") namesto Super Admina. */ aplikacija?: string; /** FIN:ME: dovolj je prijava (kdo je kdo, ugotovi JazOkvir). */ samoPrijava?: boolean }) {
  const seja = useContext(SejaKontekst);
  const administracija = useContext(DostopKontekst);
  const aplikacije = useContext(AplikacijeKontekst);
  const dostop = aplikacija ? aplikacije?.includes(aplikacija) : administracija;

  if (!supabaseConfigured)
    return <p className="grid min-h-dvh place-items-center p-6 text-center text-sm text-nok-500">Supabase ni nastavljen (manjkata NEXT_PUBLIC_SUPABASE_URL in NEXT_PUBLIC_SUPABASE_ANON_KEY).</p>;
  if (seja === undefined) return null;
  if (!seja) return <NaPrijavo />;
  if (samoPrijava) return <>{children}</>;
  if (dostop === undefined) return null;
  if (!dostop)
    return (
      <div className="mx-auto w-full max-w-lg py-10">
        <PraznoStanje
          ton="napaka"
          icon={ShieldX}
          naslov={`Nimaš dovoljenja: ${naslov}`}
          opis={
              aplikacija
                ? `Uporabnik ${seja.user.email ?? ""} nima vklopljene aplikacije ${naslov} (Zaposleni -> Dostopi). Velja tudi za Super Admina.`
                : urednikiNastavljeni
              ? `Uporabnik ${seja.user.email ?? ""} nima dovoljenja za ta del FIN:OS - dostop ima samo Super Admin. Moj Fines je odprt vsem zaposlenim.`
              : `Uporabnik ${seja.user.email ?? ""} ni Super Admin. (Zasilni seznam NEXT_PUBLIC_FOS_UREDNIKI na strežniku ni nastavljen.)`
          }
          akcija={
            <>
              <ButtonLink href="/" hint="Vrni se na začetno stran FIN:OS" variant="neutral" icon={Home}>
                Na začetno stran
              </ButtonLink>
              <Button hint="Odjavi se in prijavi z drugim uporabnikom" variant="primary" icon={LogOut} onClick={odjava}>
                Odjava
              </Button>
            </>
          }
        />
      </div>
    );
  return <>{children}</>;
}

/** Brez prijave: na domačo stran (prijava), po prijavi nazaj na to stran. */
function NaPrijavo() {
  const router = useRouter();
  useEffect(() => {
    const pot = window.location.pathname + window.location.search;
    router.replace(`/?${NAPREJ}=${encodeURIComponent(pot)}`);
  }, [router]);
  return null;
}
