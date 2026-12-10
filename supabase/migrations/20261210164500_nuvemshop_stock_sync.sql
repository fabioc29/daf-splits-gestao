create extension if not exists pg_net;
create extension if not exists pg_cron;

create table private.daf_nuvemshop_stock_queue (
  singleton boolean primary key default true check (singleton),
  revision bigint not null default 1,
  applied_revision bigint not null default 0,
  dispatch_token uuid,
  lease_token uuid,
  lease_revision bigint,
  lease_until timestamptz,
  retry_after timestamptz not null default now()
);

alter table private.daf_nuvemshop_stock_queue enable row level security;
revoke all on private.daf_nuvemshop_stock_queue from public, anon, authenticated, service_role;
insert into private.daf_nuvemshop_stock_queue default values;

create function private.daf_enqueue_nuvemshop_sync()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update private.daf_nuvemshop_stock_queue set revision = revision + 1 where singleton;
  return null;
end;
$$;

create trigger daf_nuvemshop_source_stock_changed after update on public.management_state
for each row when ((old.data->'products') is distinct from (new.data->'products'))
execute function private.daf_enqueue_nuvemshop_sync();

create trigger daf_nuvemshop_reservations_changed
after insert or update of status, items, expires_at or delete on public.daf_crm_order_requests
for each statement execute function private.daf_enqueue_nuvemshop_sync();

create function private.daf_dispatch_nuvemshop_sync()
returns void language plpgsql security definer set search_path = '' as $$
declare
  token uuid;
begin
  update private.daf_nuvemshop_stock_queue
  set dispatch_token = gen_random_uuid(), retry_after = clock_timestamp() + interval '1 minute'
  where singleton and revision > applied_revision and retry_after <= clock_timestamp()
    and (lease_until is null or lease_until <= clock_timestamp())
  returning dispatch_token into token;
  if token is null then return; end if;
  perform net.http_post(
    url := 'https://daf-splits-gestao.vercel.app/api/nuvemshop-estoque',
    body := jsonb_build_object('token', token),
    timeout_milliseconds := 40000
  );
end;
$$;

create function public.daf_claim_nuvemshop_sync(p_token uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  claimed uuid;
  products jsonb;
begin
  update private.daf_nuvemshop_stock_queue
  set dispatch_token = null, lease_token = gen_random_uuid(), lease_revision = revision,
    lease_until = clock_timestamp() + interval '1 minute'
  where singleton and revision > applied_revision and dispatch_token = p_token
    and (lease_until is null or lease_until <= clock_timestamp())
  returning lease_token into claimed;
  if claimed is null then return null; end if;

  with reserved as (
    select product_external_id, coalesce(sum(ml), 0) as ml
    from private.daf_crm_reserved_ml() group by product_external_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', product->>'id',
    'legacyIds', coalesce(product->'legacyIds', '[]'::jsonb),
    'availableMl', greatest(0, (product->>'stock')::numeric - coalesce(reserved.ml, 0)),
    'apcMl', case when coalesce((product->>'apc')::integer, 0) > 0 and not exists (
      select 1 from public.daf_crm_order_requests r
      cross join lateral jsonb_array_elements(r.items) item
      where r.status = 'pending' and r.expires_at > now() and item->>'isApc' = 'true'
        and item->>'productExternalId' = product->>'externalId'
    ) then product->'bottlePrices'->coalesce(product->>'bottleNumber', '1')->'apcMl' end
  )), '[]'::jsonb) into products
  from public.management_state s
  cross join lateral jsonb_array_elements(s.data->'products') product
  left join reserved on reserved.product_external_id = product->>'externalId'
  where s.id = 1 and jsonb_typeof(product->'stock') = 'number';

  return jsonb_build_object('lease', claimed, 'products', products);
end;
$$;

create function public.daf_finish_nuvemshop_sync(p_lease uuid, p_success boolean)
returns boolean language sql security definer set search_path = '' as $$
  update private.daf_nuvemshop_stock_queue
  set applied_revision = case when p_success then greatest(applied_revision, lease_revision)
                              else applied_revision end,
      lease_token = null, lease_revision = null, lease_until = null
  where singleton and lease_token = p_lease and lease_until > clock_timestamp()
  returning true;
$$;

revoke all on function private.daf_enqueue_nuvemshop_sync(),
  private.daf_dispatch_nuvemshop_sync() from public, anon, authenticated, service_role;
revoke all on function public.daf_claim_nuvemshop_sync(uuid),
  public.daf_finish_nuvemshop_sync(uuid, boolean) from public, anon, authenticated;
grant execute on function public.daf_claim_nuvemshop_sync(uuid),
  public.daf_finish_nuvemshop_sync(uuid, boolean) to service_role;

select cron.schedule('daf-nuvemshop-stock-sync', '* * * * *', 'select private.daf_dispatch_nuvemshop_sync()');
notify pgrst, 'reload schema';
