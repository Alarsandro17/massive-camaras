-- ¿Un hotel puede ver o tocar lo de otro? Pégalo en el SQL Editor tras
-- 01-esquema.sql. Crea dos hoteles de mentira, lo intenta, y lo deshace TODO:
-- termina siempre en error a propósito, con el resultado en el mensaje.
do $$
declare
  a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); u uuid := gen_random_uuid();
  n int; mal text := '';
begin
  insert into auth.users (id, email) values (u, u || '@prueba.invalid');
  insert into public.hoteles (id, nombre) values (a, 'A'), (b, 'B');
  insert into public.perfiles (usuario_id, hotel_id) values (u, a);
  insert into public.camaras (id, hotel_id, nombre) values ('lobby', a, 'de A'), ('lobby', b, 'de B');
  insert into public.eventos (hotel_id, camara_id, tipo, sentido) values (a, 'lobby', 'cruce', 'entrada'), (b, 'lobby', 'cruce', 'entrada');

  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into n from public.hoteles;      if n <> 1 then mal := mal || format(' hoteles:%s', n); end if;
  select count(*) into n from public.camaras;      if n <> 1 then mal := mal || format(' camaras:%s', n); end if;
  select count(*) into n from public.eventos;      if n <> 1 then mal := mal || format(' eventos:%s', n); end if;
  select count(*) into n from public.conteos_hora; if n <> 1 then mal := mal || format(' conteos:%s', n); end if;
  update public.camaras set video_solicitado = true;
  get diagnostics n = row_count;                   if n <> 1 then mal := mal || format(' pedir-video:%s', n); end if;
  begin update public.camaras set entradas = 999; mal := mal || ' cambia-contadores'; exception when insufficient_privilege then null; end;
  begin insert into public.eventos (hotel_id, camara_id, tipo) values (a, 'lobby', 'x'); mal := mal || ' inventa-eventos'; exception when insufficient_privilege then null; end;
  begin insert into public.perfiles (usuario_id, hotel_id) values (gen_random_uuid(), b); mal := mal || ' se-cambia-de-hotel'; exception when insufficient_privilege then null; end;

  set local role anon;
  begin perform 1 from public.camaras; mal := mal || ' anon-ve-camaras'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.conteos_hora; mal := mal || ' anon-ve-conteos'; exception when insufficient_privilege then null; end;

  set local role service_role;
  insert into public.camaras (id, hotel_id, nombre) values ('lobby', a, 'renombrada') on conflict (hotel_id, id) do update set nombre = excluded.nombre;
  select count(*) into n from public.camaras where nombre = 'de B' and hotel_id = b; if n <> 1 then mal := mal || ' pisa-al-otro-hotel'; end if;
  insert into public.eventos (hotel_id, camara_id, tipo) values (a, 'lobby', 'x');
  reset role;
  if mal = '' then raise exception 'SEGURIDAD OK (12 comprobaciones; todo deshecho)';
  else raise exception 'SEGURIDAD MAL:%', mal; end if;
end $$;
