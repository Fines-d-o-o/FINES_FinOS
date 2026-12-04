"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowDown, ArrowUp, ArrowUpDown, Info, UserRoundX } from "lucide-react";
import { Kvadratek } from "@/components/cas/Polja";
import { GlavaStrani, NaslovRazdelka } from "@/components/ui/GlavaStrani";
import { PraznoStanje } from "@/components/ui/PraznoStanje";
import { SaveBar } from "@/components/ui/SaveBar";
import { obvesti } from "@/components/ui/Obvestila";
import { getSupabase } from "@/lib/supabase";
import { useZaposleni } from "@/lib/zaposleni";

/** Račun brez zaposlenega (036: fos_servisni_seznam). aplikacije prazno = vse aplikacije. */
type Racun = { id_uporabnika: string; email: string; servisni: boolean; aplikacije: string[]; opomba: string | null; zadnja_prijava: string | null };
type Stanje = { servisni: boolean; vse: boolean; aplikacije: string[]; opomba: string };
type Sort = { po: "email" | "prijava"; smer: 1 | -1 } | null;

const izRacuna = (r: Racun): Stanje => ({ servisni: r.servisni, vse: r.servisni && !r.aplikacije.length, aplikacije: r.aplikacije, opomba: r.opomba ?? "" });
const enako = (a: Stanje, b: Stanje) =>
  a.servisni === b.servisni && (!a.servisni || (a.vse === b.vse && a.opomba.trim() === b.opomba.trim() && (a.vse || [...a.aplikacije].sort().join() === [...b.aplikacije].sort().join())));

function prijava(cas: string | null) {
  if (!cas) return "nikoli";
  return new Date(cas).toLocaleDateString("sl-SI");
}

/**
 * Servisni računi: računi brez zaposlenega (fines@, admin@ ...). Servisni račun ima aplikacije s seznama (Vse = vse,
 * tudi nove); račun brez zaposlenega, ki ni servisni, nima dostopa do nobene aplikacije. Zaposleni so tu izpuščeni -
 * njihove aplikacije se kljukajo na listu zaposlenega (Dostopi). Pravilo je v bazi (fos_ima_aplikacijo_za).
 */
export function ServisniRacuni() {
  const { podatki } = useZaposleni();
  const aplikacije = podatki?.aplikacije ?? [];
  const [racuni, setRacuni] = useState<Racun[] | null>(null);
  const [napaka, setNapaka] = useState<string | null>(null);
  const [osnutek, setOsnutek] = useState<Record<string, Stanje>>({});
  const [shranjujem, setShranjujem] = useState(false);
  const [sort, setSort] = useState<Sort>(null);

  const nalozi = useCallback(async () => {
    const { data, error } = await getSupabase().rpc("fos_servisni_seznam");
    if (error) {
      setNapaka(error.code === "PGRST202" ? "V Supabase (SQL Editor) zaženi 036_servisni_racuni.sql (mapa supabase/migrations)." : error.message);
      return;
    }
    setNapaka(null);
    setRacuni((data ?? []) as Racun[]);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- prvo branje s strežnika
    void nalozi();
  }, [nalozi]);

  const stanje = (r: Racun) => osnutek[r.id_uporabnika] ?? izRacuna(r);
  const nastavi = (r: Racun, s: Partial<Stanje>) => setOsnutek((o) => ({ ...o, [r.id_uporabnika]: { ...stanje(r), ...s } }));
  const spremembe = (racuni ?? []).filter((r) => r.id_uporabnika in osnutek && !enako(osnutek[r.id_uporabnika], izRacuna(r)));

  const prikazani = useMemo(() => {
    const seznam = [...(racuni ?? [])];
    if (!sort) return seznam.sort((a, b) => Number(b.servisni) - Number(a.servisni) || a.email.localeCompare(b.email, "sl"));
    return seznam.sort((a, b) =>
      sort.po === "email" ? sort.smer * a.email.localeCompare(b.email, "sl") : sort.smer * String(a.zadnja_prijava ?? "").localeCompare(String(b.zadnja_prijava ?? "")),
    );
  }, [racuni, sort]);

  const razvrsti = (po: NonNullable<Sort>["po"]) => setSort((s) => (s?.po !== po ? { po, smer: 1 } : s.smer === 1 ? { po, smer: -1 } : null));

  const shrani = async () => {
    setShranjujem(true);
    try {
      for (const r of spremembe) {
        const s = osnutek[r.id_uporabnika];
        if (s.servisni && !s.vse && !s.aplikacije.length) throw new Error(`${r.email}: izberi vsaj eno aplikacijo ali Vse.`);
        const { error } = await getSupabase().rpc("fos_servisni_nastavi", {
          p_id_uporabnika: r.id_uporabnika,
          p_vklop: s.servisni,
          p_aplikacije: s.vse ? [] : s.aplikacije,
          p_opomba: s.opomba,
        });
        if (error) throw new Error(`${r.email}: ${error.message}`);
      }
      obvesti(`Servisni računi shranjeni (${spremembe.length}).`);
      setOsnutek({});
      await nalozi();
    } catch (e) {
      obvesti((e as Error).message, "napaka");
    } finally {
      setShranjujem(false);
    }
  };

  return (
    <>
      <GlavaStrani
        drobtine={[
          { naslov: "FIN:OS", href: "/" },
          { naslov: "Administracija", href: "/administracija" },
          { naslov: "Nastavitve", href: "/administracija/nastavitve" },
          { naslov: "Servisni računi" },
        ]}
        naslov="Servisni računi"
        opis="Računi brez zaposlenega. Servisni račun ima dostop do izbranih aplikacij, ostali do nobene."
      />

      <p className="fos-glass flex items-start gap-2 rounded-[14px] px-4 py-3 text-sm text-ink-300">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-fines-400" aria-hidden />
        <span>
          Dostop do aplikacij (Production, Kontrolne točke, Rabljena oprema, Delovna navodila, FIN:TV) odloča FIN:OS: zaposleni ima aplikacije, ki so mu
          pokljukane na listu zaposlenega (Dostopi), servisni račun aplikacije s tega seznama. Vsak drug račun nima dostopa - aplikacija mu po prijavi
          pokaže samo &quot;Ni dostopa&quot;. Katere strani vidi znotraj aplikacije, se nastavi v aplikaciji sami.
        </span>
      </p>

      <section className="flex flex-col gap-3">
        <NaslovRazdelka desno={<span className="text-xs tabular-nums text-ink-400">{racuni?.filter((r) => r.servisni).length ?? ""}</span>}>Računi brez zaposlenega</NaslovRazdelka>
        {napaka ? (
          <PraznoStanje ton="napaka" icon={AlertTriangle} naslov="Računov ni mogoče prebrati" opis={napaka} />
        ) : !racuni || !podatki ? (
          <div className="fos-glass h-48 animate-pulse rounded-[18px]" aria-label="Nalagam račune" />
        ) : !racuni.length ? (
          <PraznoStanje icon={UserRoundX} naslov="Ni računov brez zaposlenega" opis="Vsi računi so povezani z zaposlenimi." />
        ) : (
          <div className="fos-glass overflow-x-auto rounded-[18px]">
            <table className="w-full min-w-[820px] text-left text-sm">
              <thead className="bg-ink-800/90 text-[11px] font-bold uppercase tracking-wider text-ink-300">
                <tr>
                  <SortTh naslov="Račun" aktiven={sort?.po === "email"} smer={sort?.smer} onClick={() => razvrsti("email")} />
                  <SortTh naslov="Zadnja prijava" aktiven={sort?.po === "prijava"} smer={sort?.smer} onClick={() => razvrsti("prijava")} />
                  <th className="px-3 py-2.5 text-center" title="Servisni račun ima dostop do izbranih aplikacij">Servisni</th>
                  <th className="px-3 py-2.5 text-center" title="Vse aplikacije, tudi nove">Vse</th>
                  {aplikacije.map((a) => (
                    <th key={a.koda} className="px-3 py-2.5 text-center" title={a.opis ?? a.ime}>
                      {a.ime}
                    </th>
                  ))}
                  <th className="px-3 py-2.5">Opomba</th>
                </tr>
              </thead>
              <tbody>
                {prikazani.map((r) => {
                  const s = stanje(r);
                  const spremenjen = r.id_uporabnika in osnutek && !enako(s, izRacuna(r));
                  return (
                    <tr key={r.id_uporabnika} className={`border-t border-white/[0.06] ${spremenjen ? "bg-warn-500/[0.05]" : "hover:bg-white/[0.03]"}`}>
                      <td className="px-3 py-2.5">
                        <span className={`block truncate font-semibold ${s.servisni ? "text-white" : "text-ink-400"}`}>{r.email}</span>
                        {!s.servisni && <span className="text-xs text-nok-500">Brez dostopa do aplikacij</span>}
                      </td>
                      <td className={`whitespace-nowrap px-3 py-2.5 text-xs ${r.zadnja_prijava ? "text-ink-300" : "text-ink-500"}`}>{prijava(r.zadnja_prijava)}</td>
                      <td className="px-3 py-2.5 text-center">
                        <span className="inline-grid">
                          <Kvadratek
                            vklop={s.servisni}
                            hint={s.servisni ? `Odvzemi servisni račun: ${r.email}` : `Označi kot servisni račun: ${r.email}`}
                            onChange={(v) => nastavi(r, v ? { servisni: true, vse: !s.aplikacije.length } : { servisni: false })}
                          />
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <span className="inline-grid">
                          <Kvadratek
                            vklop={s.servisni && s.vse}
                            hint={s.vse ? `Samo izbrane aplikacije: ${r.email}` : `Vse aplikacije, tudi nove: ${r.email}`}
                            disabled={!s.servisni}
                            onChange={(v) => nastavi(r, { vse: v })}
                          />
                        </span>
                      </td>
                      {aplikacije.map((a) => {
                        const vklop = s.servisni && (s.vse || s.aplikacije.includes(a.koda));
                        return (
                          <td key={a.koda} className="px-3 py-2.5 text-center">
                            <span className="inline-grid">
                              <Kvadratek
                                vklop={vklop}
                                hint={`${vklop ? "Izklopi" : "Vklopi"} aplikacijo ${a.ime}: ${r.email}`}
                                disabled={!s.servisni || s.vse}
                                onChange={(v) => nastavi(r, { aplikacije: v ? [...s.aplikacije, a.koda] : s.aplikacije.filter((k) => k !== a.koda) })}
                              />
                            </span>
                          </td>
                        );
                      })}
                      <td className="px-3 py-2.5">
                        <input
                          value={s.opomba}
                          disabled={!s.servisni}
                          onChange={(e) => nastavi(r, { opomba: e.target.value })}
                          placeholder={s.servisni ? "Za kaj se uporablja" : ""}
                          title="Za kaj se račun uporablja"
                          className="h-9 w-full min-w-[12rem] rounded-[10px] border border-white/10 bg-white/[0.04] px-3 text-sm text-white placeholder:text-ink-500 focus:border-fines-400/60 focus:outline-none disabled:opacity-40"
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <SaveBar sprememb={spremembe.length} shranjujem={shranjujem} onShrani={shrani} onPreklici={() => setOsnutek({})} />
    </>
  );
}

function SortTh({ naslov, aktiven, smer, onClick }: { naslov: string; aktiven: boolean; smer?: 1 | -1; onClick: () => void }) {
  const Ikona = !aktiven ? ArrowUpDown : smer === 1 ? ArrowUp : ArrowDown;
  return (
    <th className="px-3 py-2.5">
      <button
        type="button"
        onClick={onClick}
        title={!aktiven ? `Razvrsti po ${naslov.toLowerCase()} naraščajoče` : smer === 1 ? `Razvrsti po ${naslov.toLowerCase()} padajoče` : "Privzeti vrstni red (servisni najprej)"}
        className={`group/s inline-flex items-center gap-1.5 uppercase tracking-wider transition-colors hover:text-fines-300 ${aktiven ? "text-fines-300" : ""}`}
      >
        {naslov}
        <Ikona className={`h-3.5 w-3.5 ${aktiven ? "" : "opacity-40 group-hover/s:opacity-80"}`} aria-hidden />
      </button>
    </th>
  );
}
