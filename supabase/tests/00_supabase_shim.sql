-- Mínimo do Supabase para testar as migrations localmente.
do $$begin
 if not exists(select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
 if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
 if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role nologin; end if;
end$$;
create extension if not exists pgcrypto;
create schema auth; create schema private;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
grant usage on schema auth, public to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
create type public.app_role as enum('admin','user');
create table public.user_roles(user_id uuid, role public.app_role, primary key(user_id,role));
create function private.has_role(u uuid, r public.app_role) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.user_roles where user_id=u and role=r) $$;
-- Estruturas que existem no banco real fora das migrations do repositório.
create table public.management_state(id int primary key, data jsonb not null default '{}'::jsonb, updated_at timestamptz default now(), updated_by uuid);
insert into public.management_state(id,data) values(1,'{"products":[],"clients":[],"sales":[]}');
create table public.perfumes(id uuid primary key default gen_random_uuid(), stock_ml numeric, stock_synced_at timestamptz, available boolean);
create table public.management_product_links(management_product_id bigint, perfume_id uuid);
create function public.sync_management_catalog_stock() returns void language sql as $$ select null::void $$;
create function private.ensure_management_catalog_products() returns void language sql as $$ select null::void $$;
create function private.propagate_shared_app_state() returns trigger language plpgsql as $$ begin return new; end $$;
create function private.sync_catalog_after_management_state() returns trigger language plpgsql as $$ begin return new; end $$;
create function private.sync_catalog_after_management_link() returns trigger language plpgsql as $$ begin return new; end $$;
