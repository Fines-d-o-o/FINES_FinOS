-- 038: prijava v dveh korakih + bucket za generirane slike (standard »Prijava in dostop«, »Generirane slike«)
-- Poženi ročno v Supabase → SQL Editor. Aplikacije delujejo tudi pred tem (prijava gre naravnost na geslo, slike
-- se nadomestijo z ikonami).

-- 1) Ali račun obstaja (1. korak prijave: e-mail / uporabniško ime → naprej na geslo).
--    Kliče se PRED prijavo (vloga anon), zato vrne SAMO true/false - nikoli e-maila ali imena.
--    Enaki pogoji kot prava prijava: e-mail v auth.users (ni izbrisan / blokiran); uporabniško ime (brez @, samo FIN:OS)
--    kot /api/prijava: viden zaposleni s povezanim računom.
create or replace function public.fos_prijava_obstaja(p_vnos text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when coalesce(trim(p_vnos), '') = '' or length(p_vnos) > 254 then false
    when position('@' in p_vnos) > 0 then exists (
      select 1 from auth.users u
      where lower(u.email) = lower(trim(p_vnos))
        and u.deleted_at is null
        and (u.banned_until is null or u.banned_until < now())
    )
    else exists (
      select 1 from public.fos_zaposleni z
      where z.uporabnisko_ime = lower(trim(p_vnos))
        and z.visible
        and z.id_uporabnika is not null
    )
  end;
$$;

revoke all on function public.fos_prijava_obstaja(text) from public;
grant execute on function public.fos_prijava_obstaja(text) to anon, authenticated;

-- 2) Bucket za generirane slike aplikacij (logotipi, bannerji prijavnega okna ...): JAVEN za branje, ker se prijavno
--    okno pokaže pred prijavo. Samo slike blagovne znamke - nikoli podatki. Pisanje samo s service_role
--    (brez politik za anon / authenticated). Poti z verzijo (aplikacije/v1/...), ker CDN slike dolgo hrani.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fines-mediji', 'fines-mediji', true, 5242880, array['image/webp', 'image/png', 'image/jpeg', 'image/svg+xml'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
