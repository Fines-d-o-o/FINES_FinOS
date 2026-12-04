"use client";

import { useEffect, useState, useSyncExternalStore, type FormEvent, type InputHTMLAttributes, type ReactNode } from "react";
import Image from "next/image";
import { motion } from "motion/react";
import type { AuthError } from "@supabase/supabase-js";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpenCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Eye,
  EyeOff,
  Factory,
  KeyRound,
  LayoutDashboard,
  LogIn,
  Mail,
  Recycle,
  UserRound,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { getSupabase, supabaseConfigured } from "@/lib/supabase";
import { FINES_APLIKACIJE, medijAplikacije, type FinesAplikacija } from "@/lib/finesAplikacije";
import { APP_VERSION } from "@/lib/verzije";
import { Button } from "./ui/Button";
import { POLJE, PoljeNaslov } from "./ui/Polje";

// Prijavno okno FIN:OS po skupnem vzoru Fines aplikacij (standard »Prijava in dostop«): ISTA postavitev kot PrijavaOkvir
// v Production / Work Instructions / Rabljena oprema / Kontrolne točke (kartica s prijavo v dveh korakih, ozek trak
// aplikacij s 3D logotipi, vrtiljak aplikacij čez celo širino, noga) - samo v temi FIN:OS (steklo, sij, animacije).

const APLIKACIJA = "fos";
const NAJMANJ_ZNAKOV = 8;
const VRTILJAK_MS = 7000;
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;

const IKONE: Record<FinesAplikacija["ikona"], LucideIcon> = {
  os: LayoutDashboard,
  produkcija: Factory,
  kontrola: ClipboardCheck,
  oprema: Recycle,
  navodila: BookOpenCheck,
};

// naslov ob odprtju strani, preden ga Supabase počisti: povezava za novo geslo (#...type=recovery) ali napaka povezave
const ZACETNI_HASH = typeof window !== "undefined" ? new URLSearchParams(window.location.hash.slice(1)) : null;

function napakaPovezave(): string | null {
  if (!ZACETNI_HASH?.get("error")) return null;
  return ZACETNI_HASH.get("error_code") === "otp_expired"
    ? "Povezava za novo geslo je potekla ali je bila že uporabljena. Zahtevaj novo povezavo."
    : "Povezava za novo geslo ni veljavna. Zahtevaj novo povezavo.";
}

function sporocilo(error: AuthError): string {
  switch (error.code) {
    case "same_password":
      return "Novo geslo mora biti drugačno od starega.";
    case "weak_password":
      return "Geslo je prešibko. Uporabi daljše geslo (vsaj 8 znakov, črke in številke).";
    case "over_request_rate_limit":
      return "Preveč zahtev. Počakaj nekaj minut in poskusi znova.";
    default:
      return error.message === "Invalid login credentials" ? "Napačno geslo." : error.message;
  }
}

/** true = prišel s povezave za novo geslo (seja že obstaja); ostane true do koncaj(). */
export function useObnovaGesla(): { obnova: boolean; koncaj: () => void } {
  const [obnova, setObnova] = useState(() => ZACETNI_HASH?.get("type") === "recovery");
  useEffect(() => {
    if (!supabaseConfigured) return;
    const { data } = getSupabase().auth.onAuthStateChange((dogodek) => {
      if (dogodek === "PASSWORD_RECOVERY") setObnova(true);
      if (dogodek === "SIGNED_OUT") setObnova(false);
    });
    return () => data.subscription.unsubscribe();
  }, []);
  return { obnova, koncaj: () => setObnova(false) };
}

/** 3D logotip aplikacije iz bucketa fines-mediji; dokler se ne naloži (ali ga ni), oranžna ploščica z ikono. */
function AppLogo({ app, velikost, className = "" }: { app: FinesAplikacija; velikost: number; className?: string }) {
  const src = medijAplikacije(SUPABASE_URL, app.koda, "logo");
  const [napaka, setNapaka] = useState(false);
  const Ikona = IKONE[app.ikona];
  if (!src || napaka)
    return (
      <span
        style={{ width: velikost, height: velikost }}
        className={`flex shrink-0 items-center justify-center rounded-[28%] bg-[linear-gradient(135deg,#f19a66,#ca5010_55%,#8f380b)] text-snow shadow-[0_6px_18px_-6px_rgb(238_122_58/0.8)] ${className}`}
      >
        <Ikona style={{ width: velikost * 0.5, height: velikost * 0.5 }} aria-hidden />
      </span>
    );
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" width={velikost} height={velikost} onError={() => setNapaka(true)} className={`shrink-0 select-none drop-shadow-[0_8px_16px_rgb(0_0_0/0.45)] ${className}`} />
  );
}

/** Vrtiljak se premika SAMO s časovnikom in puščicama levo / desno (miška, fokus, poteg ga ne premikajo). */
function useVrtiljak(n: number, zacetek: number) {
  const [i, setI] = useState(zacetek);
  const manjGibanja = useSyncExternalStore(
    (p) => {
      const m = window.matchMedia("(prefers-reduced-motion: reduce)");
      m.addEventListener("change", p);
      return () => m.removeEventListener("change", p);
    },
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => true,
  );
  const skrito = useSyncExternalStore(
    (p) => {
      document.addEventListener("visibilitychange", p);
      return () => document.removeEventListener("visibilitychange", p);
    },
    () => document.hidden,
    () => true,
  );
  const tece = !manjGibanja && !skrito && n > 1;
  useEffect(() => {
    if (!tece) return;
    const t = setTimeout(() => setI((x) => (x + 1) % n), VRTILJAK_MS);
    return () => clearTimeout(t);
  }, [i, tece, n]);
  return {
    i,
    tece,
    naprej: () => setI((x) => (x + 1) % n),
    nazaj: () => setI((x) => (x - 1 + n) % n),
  };
}
type Vrtiljak = ReturnType<typeof useVrtiljak>;

/** Okvir prijave: črta, kartica (logo, znak FIN:OS, naslov, vsebina), trak in vrtiljak Fines aplikacij, noga z verzijo. */
function PrijavaOkvir({ naslov, onSubmit, children }: { naslov: string; onSubmit: (e: FormEvent<HTMLFormElement>) => void; children: ReactNode }) {
  const indeks = Math.max(0, FINES_APLIKACIJE.findIndex((a) => a.koda === APLIKACIJA));
  const app = FINES_APLIKACIJE[indeks];
  const vrtiljak = useVrtiljak(FINES_APLIKACIJE.length, (indeks + 1) % FINES_APLIKACIJE.length);
  return (
    // stran ni drsna: kartica in trak v naravni višini, vrtiljak zapolni preostanek zaslona (container query)
    <div className="relative flex h-dvh flex-col items-center overflow-x-clip overflow-y-auto">
      <span aria-hidden className="absolute inset-x-0 top-0 z-10 h-1 bg-[linear-gradient(90deg,#8f380b,#ca5010_30%,#ee7a3a_60%,#ca5010)]" />
      {/* zgornji del zapolni prostor nad bannerjem in je sredinsko poravnan */}
      <div className="relative flex w-full flex-[1_0_auto] flex-col items-center justify-center px-3 py-5 sm:px-4 sm:py-8">
        <motion.form
          onSubmit={onSubmit}
          className="fos-glass relative flex w-full max-w-sm flex-col gap-4 overflow-hidden rounded-[24px] p-5 sm:max-w-md sm:gap-5 sm:p-10"
          initial={{ opacity: 0, y: 30, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ type: "spring", stiffness: 200, damping: 22 }}
        >
          <span className="self-center rounded-xl bg-snow px-3.5 py-2 shadow-[0_6px_20px_-8px_rgb(0_0_0/0.5)]">
            <Image src="/fines-logo.png" alt="FINES d.o.o. logotip" width={136} height={36} priority className="h-auto w-[110px] sm:w-[140px]" />
          </span>
          <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.04] p-2">
            <AppLogo app={app} velikost={48} className="sm:h-14 sm:w-14" />
            <span className="flex min-w-0 flex-col">
              <span className="truncate font-display text-base font-bold text-white">{app.ime}</span>
              <span className="truncate text-xs text-ink-400">{app.opis}</span>
            </span>
          </div>
          <h1 className="text-center font-display text-xl font-bold text-white sm:text-2xl">{naslov}</h1>
          {children}
        </motion.form>
        <AplikacijeTrak vrtiljak={vrtiljak} />
      </div>

      <AplikacijeVrtiljak vrtiljak={vrtiljak} />

      <p className="relative shrink-0 py-2 text-center text-xs text-ink-500">FINES d.o.o. · FIN:OS · v{APP_VERSION}</p>
    </div>
  );
}

/** Trak aplikacij - širok in nizek steklen "dok"; aplikacija v vrtiljaku ima spodaj črto časovnika. Miška vrtiljaka ne premika. */
function AplikacijeTrak({ vrtiljak }: { vrtiljak: Vrtiljak }) {
  return (
    <nav aria-label="Fines aplikacije" className="relative mt-5 w-full max-w-3xl sm:mt-6">
      <span className="absolute -top-2 left-4 z-10 rounded-full border border-white/10 bg-[#141416] px-2 text-[10px] font-bold uppercase leading-4 tracking-[0.18em] text-ink-400">
        Fines aplikacije
      </span>
      <ul className="fos-glass grid grid-cols-5 gap-1 rounded-2xl p-1.5">
        {FINES_APLIKACIJE.map((a, i) => {
          const tukaj = a.koda === APLIKACIJA;
          const vsebina = (
            <>
              <span className="relative shrink-0">
                <AppLogo app={a} velikost={36} className="transition-transform duration-300 group-hover:-translate-y-0.5 group-hover:scale-110 sm:h-10 sm:w-10" />
                {tukaj && <span aria-hidden className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-fines-500 ring-2 ring-[#141416]" />}
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="text-[10.5px] font-semibold leading-tight text-ink-100 sm:text-[13px]">{a.kratko}</span>
                {tukaj ? (
                  <span className="hidden text-[11px] font-bold text-fines-400 sm:block">Tukaj si</span>
                ) : (
                  <span className="hidden items-center gap-0.5 text-[11px] text-ink-500 transition-colors group-hover:text-fines-400 sm:flex">
                    {a.url ? <>Odpri <ArrowUpRight className="h-3 w-3" aria-hidden /></> : "Kmalu"}
                  </span>
                )}
              </span>
              <span aria-hidden className="absolute inset-x-2 bottom-0.5 h-[3px] overflow-hidden rounded-full">
                {vrtiljak.i === i && (
                  <span
                    key={vrtiljak.i}
                    className={`absolute inset-y-0 left-0 rounded-full bg-fines-400 ${vrtiljak.tece ? "fos-vrtiljak-napredek" : "w-full"}`}
                    style={{ animationDuration: `${VRTILJAK_MS}ms` }}
                  />
                )}
              </span>
            </>
          );
          const razred =
            "group relative flex h-full flex-col items-center gap-1 rounded-xl px-1 pb-2 pt-1.5 text-center transition-all duration-200 sm:flex-row sm:gap-2.5 sm:px-2.5 sm:text-left";
          return (
            <motion.li key={a.koda} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.25 + i * 0.06, duration: 0.45 }}>
              {tukaj ? (
                <div aria-current="page" title={`${a.ime} – tukaj si`} className={`${razred} bg-fines-500/10 ring-1 ring-fines-400/40`}>
                  {vsebina}
                  <span className="sr-only">Tukaj si</span>
                </div>
              ) : a.url ? (
                <a
                  href={a.url}
                  title={`Odpri ${a.ime} – ${a.opis}`}
                  className={`${razred} hover:bg-white/[0.06] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fines-400`}
                >
                  {vsebina}
                </a>
              ) : (
                <div title={`${a.ime} – naslov še ni vpisan`} className={`${razred} opacity-50`}>
                  {vsebina}
                </div>
              )}
            </motion.li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Vrtiljak aplikacij čez celo širino (vedno temen - fotografije; besedilo snow = vedno belo, tudi v svetli temi). */
function AplikacijeVrtiljak({ vrtiljak }: { vrtiljak: Vrtiljak }) {
  const n = FINES_APLIKACIJE.length;
  return (
    <section
      aria-roledescription="vrtiljak"
      aria-label="Predstavitev Fines aplikacij"
      className="fos-vrtiljak relative min-h-0 w-full max-h-[300px] flex-[0_1_34vh] overflow-hidden border-y border-snow/10 bg-[#0b0b0d] text-snow"
    >
      {FINES_APLIKACIJE.map((a, k) => {
        const aktivna = k === vrtiljak.i;
        const nalozi = aktivna || k === (vrtiljak.i + 1) % n || k === (vrtiljak.i - 1 + n) % n;
        return <Prosojnica key={a.koda} app={a} st={k + 1} n={n} aktivna={aktivna} nalozi={nalozi} />;
      })}
      <div className="fos-vrtiljak-kontrole absolute inset-x-0 bottom-0 z-20 flex items-center gap-3 px-5 pb-3 sm:px-[6vw] sm:pb-5">
        <div aria-hidden className="flex flex-1 gap-1.5 sm:max-w-md">
          {FINES_APLIKACIJE.map((a, k) => (
            <span key={a.koda} className="relative h-1 flex-1 overflow-hidden rounded-full bg-snow/20">
              <span
                key={k === vrtiljak.i ? `a${vrtiljak.i}` : "n"}
                className={`absolute inset-y-0 left-0 rounded-full bg-fines-400 ${k === vrtiljak.i ? (vrtiljak.tece ? "fos-vrtiljak-napredek" : "w-full") : k < vrtiljak.i ? "w-full opacity-50" : "w-0"}`}
                style={{ animationDuration: `${VRTILJAK_MS}ms` }}
              />
            </span>
          ))}
        </div>
        {([["Prejšnja aplikacija", ChevronLeft, vrtiljak.nazaj], ["Naslednja aplikacija", ChevronRight, vrtiljak.naprej]] as const).map(([h, I, f]) => (
          <button
            key={h}
            type="button"
            title={h}
            aria-label={h}
            onClick={f}
            className="flex h-10 w-10 items-center justify-center rounded-full border border-snow/15 bg-snow/5 backdrop-blur transition hover:border-fines-400 hover:bg-fines-500/20"
          >
            <I className="h-5 w-5" aria-hidden />
          </button>
        ))}
      </div>
    </section>
  );
}

function Prosojnica({ app, st, n, aktivna, nalozi }: { app: FinesAplikacija; st: number; n: number; aktivna: boolean; nalozi: boolean }) {
  const src = medijAplikacije(SUPABASE_URL, app.koda, "banner");
  const [napaka, setNapaka] = useState(false);
  const Ikona = IKONE[app.ikona];
  const vstop = aktivna ? "fos-vrtiljak-vstop" : "";
  return (
    <div
      aria-hidden={!aktivna}
      aria-roledescription="prosojnica"
      aria-label={`${st} od ${n}: ${app.ime}`}
      className={`absolute inset-0 transition-opacity duration-700 ease-out ${aktivna ? "z-10 opacity-100" : "pointer-events-none opacity-0"}`}
    >
      <div className="absolute inset-0 overflow-hidden sm:left-[36%]">
        {src && nalozi && !napaka ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt="" onError={() => setNapaka(true)} className={`h-full w-full object-cover ${aktivna ? "fos-vrtiljak-zoom" : ""}`} />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-[radial-gradient(circle_at_60%_45%,rgb(238_122_58/0.45),transparent_65%)]">
            <Ikona className="h-24 w-24 text-snow/15" aria-hidden />
          </div>
        )}
        <span aria-hidden className="absolute inset-0 bg-[linear-gradient(0deg,#0b0b0d_15%,rgb(11_11_13/0.6)_55%,rgb(11_11_13/0.2))] sm:bg-[linear-gradient(90deg,#0b0b0d,rgb(11_11_13/0.55)_30%,transparent_65%)]" />
        <span aria-hidden className="absolute inset-0 bg-[radial-gradient(circle_at_85%_15%,rgb(238_122_58/0.25),transparent_45%)] mix-blend-screen" />
      </div>
      <div key={aktivna ? "a" : "n"} className="fos-vrtiljak-besedilo absolute inset-x-0 bottom-12 top-0 flex flex-col justify-end gap-2.5 px-5 sm:bottom-14 sm:right-auto sm:w-[52%] sm:justify-center sm:pl-[6vw]">
        <span aria-hidden className="fos-vrtiljak-zastavica fos-vrtiljak-skrij-3 h-9 w-7 shrink-0 bg-fines-500" />
        <div className={`fos-vrtiljak-skrij-1 flex items-center gap-3 ${vstop}`}>
          <AppLogo app={app} velikost={40} />
          <span className="text-xs font-semibold uppercase tracking-[0.18em] text-snow/60">
            {app.ime} · {String(st).padStart(2, "0")}/{String(n).padStart(2, "0")}
          </span>
        </div>
        <h2 className={`fos-vrtiljak-naslov font-display font-extrabold leading-[1.05] tracking-tight ${vstop}`} style={{ animationDelay: "80ms" }}>
          {app.naslov[0]}
          <br />
          <span className="text-fines-400">{app.naslov[1]}</span>
        </h2>
        <ul className={`fos-vrtiljak-skrij-2 flex flex-col gap-1 text-sm text-snow/75 ${vstop}`} style={{ animationDelay: "160ms" }}>
          {app.lastnosti.map((l) => (
            <li key={l} className="flex items-center gap-2">
              <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-fines-400" />
              {l}
            </li>
          ))}
        </ul>
        <div className={`fos-vrtiljak-skrij-0 mt-1 ${vstop}`} style={{ animationDelay: "240ms" }}>
          {app.koda === APLIKACIJA ? (
            <span className="inline-flex h-10 items-center rounded-lg border border-snow/20 bg-snow/10 px-4 text-sm font-semibold">Tukaj si</span>
          ) : app.url ? (
            <a
              href={app.url}
              tabIndex={aktivna ? 0 : -1}
              title={`Odpri ${app.ime}`}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-[linear-gradient(135deg,#f19a66,#ca5010_55%,#8f380b)] px-4 text-sm font-semibold text-snow shadow-[0_10px_24px_-10px_rgb(238_122_58/0.9)] transition hover:-translate-y-0.5"
            >
              Odpri {app.kratko}
              <ArrowUpRight className="h-4 w-4" aria-hidden />
            </a>
          ) : (
            <span className="inline-flex h-10 items-center rounded-lg border border-snow/15 px-4 text-sm text-snow/55">Naslov še ni vpisan</span>
          )}
        </div>
      </div>
    </div>
  );
}

function Obvestilo({ ton, children }: { ton: "ok" | "nok"; children: ReactNode }) {
  const Ikona = ton === "ok" ? CheckCircle2 : XCircle;
  const barve = ton === "ok" ? "border-ok-500/40 bg-ok-500/10 text-ok-500" : "border-nok-500/40 bg-nok-500/10 text-nok-500";
  return (
    <p role={ton === "nok" ? "alert" : "status"} className={`flex items-start gap-2 rounded-[10px] border px-3 py-2 text-sm ${barve}`}>
      <Ikona className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

function PoljeGeslo({
  naslov,
  pokazi,
  setPokazi,
  ...vnos
}: { naslov: string; pokazi: boolean; setPokazi: (v: boolean) => void } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <PoljeNaslov naslov={naslov}>
      <div className="relative">
        <input {...vnos} type={pokazi ? "text" : "password"} className={`${POLJE} pr-10`} />
        <button
          type="button"
          title={pokazi ? "Skrij vpisano geslo" : "Pokaži vpisano geslo"}
          aria-label={pokazi ? "Skrij vpisano geslo" : "Pokaži vpisano geslo"}
          onClick={() => setPokazi(!pokazi)}
          className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-ink-400 transition-colors hover:text-fines-300"
        >
          {pokazi ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
        </button>
      </div>
    </PoljeNaslov>
  );
}

/** 2. korak: vpisan e-mail / uporabniško ime z »Zamenjaj« (+ skrito polje za upravitelja gesel). */
function Identiteta({ vrednost, onZamenjaj }: { vrednost: string; onZamenjaj: () => void }) {
  return (
    <div className="fos-prijava-korak flex items-center gap-3 rounded-full border border-white/10 bg-white/[0.04] p-1.5">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-fines-500/15 text-fines-400">
        <UserRound className="h-4 w-4" aria-hidden />
      </span>
      <span className="min-w-0 flex-1 truncate text-sm font-semibold text-white">{vrednost}</span>
      <input type="text" autoComplete="username" value={vrednost} readOnly tabIndex={-1} aria-hidden className="sr-only" />
      <button type="button" title="Prijava z drugim uporabnikom" onClick={onZamenjaj} className="h-8 shrink-0 rounded-full px-3 text-xs font-semibold text-fines-400 transition-colors hover:bg-fines-500/15">
        Zamenjaj
      </button>
    </div>
  );
}

/**
 * Prijavno okno FIN:OS - ENO za celo aplikacijo, na domači strani (Administracija in Moj Fines). V dveh korakih:
 * 1. e-mail ali uporabniško ime → Naprej (ali račun obstaja), 2. geslo; »Pozabljeno geslo« za vpisanega uporabnika.
 */
export function Prijava({ naslov }: { naslov: string }) {
  const [korak, setKorak] = useState<"ime" | "geslo" | "pozabljeno">("ime");
  const [uporabnik, setUporabnik] = useState("");
  const [geslo, setGeslo] = useState("");
  const [pokaziGeslo, setPokaziGeslo] = useState(false);
  const [napaka, setNapaka] = useState<string | null>(() => napakaPovezave());
  const [poslano, setPoslano] = useState(false);
  const [delam, setDelam] = useState(false);

  function pojdi(nov: "ime" | "geslo" | "pozabljeno") {
    setKorak(nov);
    setNapaka(null);
    setPoslano(false);
    if (nov === "ime") setGeslo("");
  }

  async function naprej(e: FormEvent) {
    e.preventDefault();
    setNapaka(null);
    setDelam(true);
    // fos_prijava_obstaja vrne samo da / ne; napaka (npr. migracija 038 še ni pognana) = naprej na geslo
    const { data, error } = await getSupabase().rpc("fos_prijava_obstaja", { p_vnos: uporabnik.trim() });
    setDelam(false);
    if (!error && data !== true) return setNapaka("Uporabnik s tem e-mailom ali imenom ne obstaja. Preveri vpis ali se obrni na administratorja.");
    pojdi("geslo");
  }

  async function potrdi(e: FormEvent) {
    e.preventDefault();
    setNapaka(null);
    setDelam(true);
    const sb = getSupabase();
    const vnos = uporabnik.trim();
    let sporocilo: string | null = null;
    if (vnos.includes("@")) {
      const { error } = await sb.auth.signInWithPassword({ email: vnos, password: geslo });
      if (error) sporocilo = error.message === "Invalid login credentials" ? "Napačno geslo." : error.message;
    } else {
      // uporabniško ime: e-mail poišče strežnik
      const odg = await fetch("/api/prijava", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ uporabnik: vnos, geslo }) });
      const telo = (await odg.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; napaka?: string };
      if (odg.ok && telo.access_token && telo.refresh_token) {
        const { error } = await sb.auth.setSession({ access_token: telo.access_token, refresh_token: telo.refresh_token });
        if (error) sporocilo = error.message;
      } else sporocilo = telo.napaka ?? "Prijava ni uspela.";
    }
    if (sporocilo) {
      setNapaka(sporocilo);
      setDelam(false);
    }
  }

  async function potrdiPozabljeno(e: FormEvent) {
    e.preventDefault();
    setNapaka(null);
    setDelam(true);
    // strežnik poišče e-mail tudi za uporabniško ime
    const odg = await fetch("/api/pozabljeno-geslo", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ uporabnik: uporabnik.trim() }) });
    const telo = (await odg.json().catch(() => ({}))) as { napaka?: string };
    if (odg.ok) setPoslano(true);
    else setNapaka(telo.napaka ?? "Povezave ni bilo mogoče poslati.");
    setDelam(false);
  }

  const identiteta = <Identiteta vrednost={uporabnik.trim()} onZamenjaj={() => pojdi("ime")} />;

  if (korak === "pozabljeno")
    return (
      <PrijavaOkvir naslov="Pozabljeno geslo" onSubmit={potrdiPozabljeno}>
        {identiteta}
        <p className="text-sm text-ink-300">Na e-mail tega uporabnika ti bomo poslali povezavo, s katero nastaviš novo geslo.</p>
        {poslano && <Obvestilo ton="ok">Povezava je poslana. Preveri pošto (tudi neželeno); če e-maila ne dobiš, se obrni na administratorja.</Obvestilo>}
        {napaka && <Obvestilo ton="nok">{napaka}</Obvestilo>}
        <Button type="submit" variant="sync" hint="Pošlji e-mail s povezavo za novo geslo" icon={Mail} size="lg" disabled={delam}>
          {delam ? "Pošiljam ..." : poslano ? "Pošlji znova" : "Pošlji povezavo"}
        </Button>
        <Button type="button" variant="neutral" hint="Nazaj na vpis gesla" icon={ArrowLeft} onClick={() => pojdi("geslo")}>
          Nazaj na prijavo
        </Button>
      </PrijavaOkvir>
    );

  if (korak === "geslo")
    return (
      <PrijavaOkvir naslov="Vpiši geslo" onSubmit={potrdi}>
        {identiteta}
        <div className="fos-prijava-korak">
          <PoljeGeslo
            naslov="Geslo"
            autoComplete="current-password"
            autoFocus
            required
            value={geslo}
            onChange={(e) => setGeslo(e.target.value)}
            title="Vpiši geslo"
            pokazi={pokaziGeslo}
            setPokazi={setPokaziGeslo}
          />
        </div>
        {napaka && <Obvestilo ton="nok">{napaka}</Obvestilo>}
        <Button type="submit" hint="Prijavi se v FIN:OS" icon={LogIn} size="lg" disabled={delam}>
          {delam ? "Prijavljam ..." : "Prijava"}
        </Button>
        <Button type="button" variant="neutral" hint="Pošlji si povezavo za novo geslo" icon={KeyRound} onClick={() => pojdi("pozabljeno")}>
          Pozabljeno geslo
        </Button>
      </PrijavaOkvir>
    );

  return (
    <PrijavaOkvir naslov={naslov} onSubmit={naprej}>
      <PoljeNaslov naslov="E-mail ali uporabniško ime">
        <input autoComplete="username" autoCapitalize="none" autoFocus required value={uporabnik} onChange={(e) => setUporabnik(e.target.value)} title="Vpiši e-mail ali uporabniško ime" className={POLJE} />
      </PoljeNaslov>
      {napaka && <Obvestilo ton="nok">{napaka}</Obvestilo>}
      <Button type="submit" hint="Naprej na vpis gesla" icon={ArrowRight} size="lg" disabled={delam}>
        {delam ? "Preverjam ..." : "Naprej"}
      </Button>
    </PrijavaOkvir>
  );
}

/** Novo geslo - po povezavi iz e-maila (seja že obstaja); po shranjevanju naprej v FIN:OS, Prekliči odjavi. */
export function NovoGeslo({ onKoncano }: { onKoncano: () => void }) {
  const [geslo, setGeslo] = useState("");
  const [ponovi, setPonovi] = useState("");
  const [pokazi, setPokazi] = useState(false);
  const [napaka, setNapaka] = useState<string | null>(null);
  const [delam, setDelam] = useState(false);

  async function potrdi(e: FormEvent) {
    e.preventDefault();
    setNapaka(null);
    if (geslo.length < NAJMANJ_ZNAKOV) return setNapaka(`Geslo mora imeti vsaj ${NAJMANJ_ZNAKOV} znakov.`);
    if (geslo !== ponovi) return setNapaka("Gesli se ne ujemata.");
    setDelam(true);
    const { error } = await getSupabase().auth.updateUser({ password: geslo });
    if (error) {
      setNapaka(sporocilo(error));
      setDelam(false);
    } else onKoncano();
  }

  async function preklici() {
    await getSupabase().auth.signOut();
    onKoncano();
  }

  return (
    <PrijavaOkvir naslov="Novo geslo" onSubmit={potrdi}>
      <p className="text-sm text-ink-300">Vpiši novo geslo (vsaj {NAJMANJ_ZNAKOV} znakov). Velja za vse Fines aplikacije.</p>
      <PoljeGeslo naslov="Novo geslo" autoComplete="new-password" required value={geslo} onChange={(e) => setGeslo(e.target.value)} title="Vpiši novo geslo" pokazi={pokazi} setPokazi={setPokazi} />
      <PoljeGeslo naslov="Ponovi geslo" autoComplete="new-password" required value={ponovi} onChange={(e) => setPonovi(e.target.value)} title="Še enkrat vpiši novo geslo" pokazi={pokazi} setPokazi={setPokazi} />
      {napaka && <Obvestilo ton="nok">{napaka}</Obvestilo>}
      <Button type="submit" variant="success" hint="Shrani novo geslo in nadaljuj" icon={KeyRound} size="lg" disabled={delam}>
        {delam ? "Shranjujem ..." : "Shrani geslo"}
      </Button>
      <Button type="button" variant="neutral" hint="Prekliči in se vrni na prijavo" icon={ArrowLeft} onClick={preklici} disabled={delam}>
        Prekliči
      </Button>
    </PrijavaOkvir>
  );
}
