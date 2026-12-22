-- ===========================================================================
-- MASSIVE CAMARAS · esquema para Supabase
--
-- Pégalo entero en el SQL Editor de Supabase y ejecútalo.
--
-- Principio de diseño: el aparato del hotel escribe con la SERVICE KEY (que
-- salta RLS); el dashboard lee con la ANON KEY y RLS filtra por hotel. Así un
-- cliente nunca puede ver los datos de otro, aunque manipule el navegador.
-- ===========================================================================

-- ---------------------------------------------------------------- hoteles
create table if not exists public.hoteles (
  id          uuid primary key default gen_random_uuid(),
  nombre      text not null,
  zona_horaria text not null default 'America/Lima',
  creado      timestamptz not null default now()
);

-- Une un usuario de Supabase Auth con su hotel. Es la pieza sobre la que
-- se apoyan TODAS las políticas de seguridad de abajo.
create table if not exists public.perfiles (
  usuario_id uuid primary key references auth.users(id) on delete cascade,
  hotel_id   uuid not null references public.hoteles(id) on delete cascade,
  rol        text not null default 'operador'
             check (rol in ('operador', 'gerente', 'admin')),
  creado     timestamptz not null default now()
);
create index if not exists perfiles_hotel_idx on public.perfiles(hotel_id);

-- ---------------------------------------------------------------- cámaras
create table if not exists public.camaras (
  id            text not null,                       -- ej. 'lobby', lo pone el aparato
  hotel_id      uuid not null references public.hoteles(id) on delete cascade,
  nombre        text not null,
  ubicacion     text,

  -- Latido: el aparato lo refresca cada pocos segundos.
  estado        text not null default 'desconocido'
                check (estado in ('activa','caida','desconocido')),
  ultimo_latido timestamptz,
  fps           numeric(5,1) default 0,
  ms_inferencia integer default 0,
  personas      integer default 0,
  pistas        integer default 0,

  -- Contadores acumulados (el aparato los mantiene; se reinician a demanda)
  entradas      integer not null default 0,
  salidas       integer not null default 0,

  -- Línea de conteo, en coordenadas normalizadas 0-1
  linea         jsonb not null default '{"a":{"x":0.5,"y":0.1},"b":{"x":0.5,"y":0.9}}'::jsonb,

  -- --- Transmisión bajo demanda ---
  -- El dashboard pone `video_solicitado` en true; el aparato lo ve por Realtime
  -- y arranca el envío. Así el video solo viaja cuando alguien está mirando,
  -- que es lo que hace viable la economía del producto.
  video_solicitado   boolean not null default false,
  video_hasta        timestamptz,        -- caduca solo si nadie renueva
  video_url          text,               -- URL de reproducción que publica el aparato
  video_estado       text not null default 'parado'
                     check (video_estado in ('parado','arrancando','emitiendo','error')),

  creado        timestamptz not null default now(),
  -- Con el hotel dentro de la clave: dos hoteles pueden tener su 'lobby'.
  primary key (hotel_id, id)
);
create index if not exists camaras_hotel_idx on public.camaras(hotel_id);

-- ---------------------------------------------------------------- eventos
create table if not exists public.eventos (
  id         bigserial primary key,
  hotel_id   uuid not null references public.hoteles(id) on delete cascade,
  camara_id  text not null,
  tipo       text not null,             -- 'cruce' | 'camara_caida' | ...
  sentido    text,                      -- 'entrada' | 'salida'
  pista      integer,
  confianza  numeric(4,3),
  aforo      integer,

  -- Identidad, cuando el reconocimiento facial la resuelve. Casi siempre
  -- van en null: la mayoría de quien cruza un lobby no está registrado, y
  -- eso es lo normal, no un fallo.
  persona        text,          -- id de la persona registrada
  persona_nombre text,
  similitud      numeric(5,4),  -- coseno; a partir de 0.363 se da por buena

  ts         timestamptz not null default now(),
  datos      jsonb
);
-- Para la consulta "¿cuándo entró y salió esta persona?" (control de asistencia).
create index if not exists eventos_persona_ts_idx
  on public.eventos(persona, ts desc) where persona is not null;
-- Índice pensado para la consulta real: "eventos de este hotel, más recientes".
create index if not exists eventos_hotel_ts_idx on public.eventos(hotel_id, ts desc);
create index if not exists eventos_camara_ts_idx on public.eventos(camara_id, ts desc);

-- ------------------------------------------------- agregado por hora
-- Postgres agrega mucho más barato que el cliente. Esta vista alimenta los
-- informes de aforo por franja horaria, que es lo que el hotel quiere ver.
-- security_invoker: sin esto la vista lee como su dueño, se salta la seguridad
-- por filas y un hotel vería los conteos de los demás.
create or replace view public.conteos_hora with (security_invoker = true) as
select
  hotel_id,
  camara_id,
  date_trunc('hour', ts) as hora,
  count(*) filter (where sentido = 'entrada') as entradas,
  count(*) filter (where sentido = 'salida')  as salidas
from public.eventos
where tipo = 'cruce'
group by hotel_id, camara_id, date_trunc('hour', ts);

-- ===========================================================================
-- SEGURIDAD A NIVEL DE FILA
-- Sin esto, cualquiera con la anon key leería los datos de todos los hoteles.
-- ===========================================================================
alter table public.hoteles  enable row level security;
alter table public.perfiles enable row level security;
alter table public.camaras  enable row level security;
alter table public.eventos  enable row level security;

-- Función auxiliar: el hotel del usuario que hace la petición.
-- SECURITY DEFINER evita la recursión infinita de políticas al leer perfiles.
create or replace function public.mi_hotel()
returns uuid
language sql stable security definer set search_path = public
as $$ select hotel_id from public.perfiles where usuario_id = auth.uid() $$;
revoke execute on function public.mi_hotel() from public, anon;
grant  execute on function public.mi_hotel() to authenticated;

drop policy if exists "ver mi hotel" on public.hoteles;
create policy "ver mi hotel" on public.hoteles
  for select to authenticated using (id = (select public.mi_hotel()));

drop policy if exists "ver mi perfil" on public.perfiles;
create policy "ver mi perfil" on public.perfiles
  for select to authenticated using (usuario_id = (select auth.uid()));

drop policy if exists "ver camaras de mi hotel" on public.camaras;
create policy "ver camaras de mi hotel" on public.camaras
  for select to authenticated using (hotel_id = (select public.mi_hotel()));

-- El dashboard SOLO puede tocar los campos de solicitud de video.
-- Los contadores y el estado los escribe el aparato con la service key.
drop policy if exists "pedir video en mi hotel" on public.camaras;
create policy "pedir video en mi hotel" on public.camaras
  for update to authenticated using (hotel_id = (select public.mi_hotel()))
  with check (hotel_id = (select public.mi_hotel()));

drop policy if exists "ver eventos de mi hotel" on public.eventos;
create policy "ver eventos de mi hotel" on public.eventos
  for select to authenticated using (hotel_id = (select public.mi_hotel()));

-- Nadie inserta eventos con la anon key: solo el aparato, que usa service key
-- y por tanto salta RLS. No hace falta ninguna política de insert.

-- ---------------------------------------------------------------- permisos
-- Las políticas dicen qué FILAS; esto dice qué tablas y columnas. Se empieza
-- de cero porque Supabase puede dar permisos de más a las tablas nuevas.
revoke all on public.hoteles, public.perfiles, public.camaras, public.eventos,
              public.conteos_hora from public, anon, authenticated;
grant select on public.hoteles, public.perfiles, public.camaras, public.eventos,
                public.conteos_hora to authenticated;
-- La política deja cambiar la fila de su cámara; solo estas dos columnas.
grant update (video_solicitado, video_hasta) on public.camaras to authenticated;
-- El aparato.
grant select, insert, update, delete on public.hoteles, public.perfiles, public.camaras,
                                        public.eventos to service_role;
grant select on public.conteos_hora to service_role;
grant usage, select on sequence public.eventos_id_seq to service_role;

-- ===========================================================================
-- REALTIME · qué se emite en vivo al dashboard
-- ===========================================================================
do $$
declare t text;
begin
  foreach t in array array['eventos', 'camaras'] loop
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- Realtime necesita la fila completa para poder filtrarla por RLS.
alter table public.eventos replica identity full;
alter table public.camaras replica identity full;

-- ===========================================================================
-- PRIMER HOTEL · cambia el nombre. La cámara la da de alta el aparato solo.
-- El id tiene que ser el de supabase.hotelId en servicio.config.json.
-- ===========================================================================
insert into public.hoteles (id, nombre)
values ('11111111-1111-1111-1111-111111111111', 'Hotel de prueba')
on conflict (id) do nothing;

-- Tras crear tu usuario en Authentication, enlázalo a este hotel:
--
--   insert into public.perfiles (usuario_id, hotel_id, rol)
--   select id, '11111111-1111-1111-1111-111111111111', 'admin'
--   from auth.users where email = '<tu-correo>';
