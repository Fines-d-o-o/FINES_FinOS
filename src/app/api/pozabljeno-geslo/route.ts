import { NextResponse } from "next/server";
import { adminKlient, BREZ_KLJUCA, javniKlient } from "@/lib/supabaseStreznik";

/**
 * Pozabljeno geslo (prijavno okno FIN:OS): sprejme e-mail ali uporabniško ime (e-mail poišče strežnik) in pošlje povezavo
 * za novo geslo, ki se vrne na domačo stran FIN:OS (naslov mora biti v Supabase → Authentication → Redirect URLs).
 * Odgovor je enak, ne glede na to, ali račun obstaja (ne razkrijemo, katera imena / e-maili so v sistemu).
 */
export async function POST(req: Request) {
  const telo = (await req.json().catch(() => null)) as { uporabnik?: string } | null;
  const uporabnik = telo?.uporabnik?.trim().toLowerCase();
  if (!uporabnik) return NextResponse.json({ napaka: "Vpiši e-mail ali uporabniško ime." }, { status: 400 });

  let email: string | null = uporabnik.includes("@") ? uporabnik : null;
  if (!email) {
    const admin = adminKlient();
    if (!admin) return NextResponse.json({ napaka: BREZ_KLJUCA }, { status: 500 });
    const { data } = await admin.from("fos_zaposleni").select("email").eq("uporabnisko_ime", uporabnik).eq("visible", true).not("id_uporabnika", "is", null).maybeSingle();
    email = data?.email ?? null;
  }
  if (!email) return NextResponse.json({ ok: true });

  const { error } = await javniKlient().auth.resetPasswordForEmail(email, { redirectTo: `${req.headers.get("origin") ?? new URL(req.url).origin}/` });
  if (error?.status === 429) return NextResponse.json({ napaka: "Preveč zahtev. Počakaj nekaj minut in poskusi znova." }, { status: 429 });
  return NextResponse.json({ ok: true });
}
