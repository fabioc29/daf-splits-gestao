create table private.daf_nuvemshop_stock_movements (
  store_id bigint not null,
  order_id bigint not null,
  status text not null check (status in ('applied', 'unmapped', 'insufficient_stock')),
  lines jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (store_id, order_id)
);

alter table private.daf_nuvemshop_stock_movements enable row level security;
revoke all on private.daf_nuvemshop_stock_movements from public, anon, authenticated, service_role;

create function public.daf_apply_nuvemshop_stock(p_store_id bigint, p_order_id bigint, p_lines jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  shared_data jsonb;
  writer uuid;
  line jsonb;
  sku text[];
  product_matches jsonb;
  product jsonb;
  product_id text;
  qty integer;
  movements jsonb := '{}'::jsonb;
  movement jsonb;
  reserved jsonb;
  products jsonb := '[]'::jsonb;
  next_data jsonb;
  outcome text := 'applied';
begin
  if p_store_id is null or p_store_id <= 0 or p_order_id is null or p_order_id <= 0
     or jsonb_typeof(p_lines) is distinct from 'array' then
    raise exception 'INVALID_NUVEMSHOP_ORDER';
  end if;
  if jsonb_array_length(p_lines) not between 1 and 250 then
    raise exception 'INVALID_NUVEMSHOP_ORDER';
  end if;

  -- Serialize with WhatsApp sales and retain the existing revision and catalog triggers.
  perform pg_advisory_xact_lock(20261009, 3);
  if exists (select 1 from private.daf_nuvemshop_stock_movements
             where store_id = p_store_id and order_id = p_order_id and status = 'applied') then
    return 'duplicate';
  end if;
  if (select enforced from private.daf_shared_cas_control where id) is distinct from true then
    raise exception 'SHARED_CAS_REQUIRED';
  end if;
  -- CRM reservations take a row lock on the account that owns their order token.
  perform user_id from public.app_state order by user_id for update;
  select data into shared_data from public.management_state where id = 1;
  select user_id into writer from public.app_state order by user_id limit 1;
  if writer is null or jsonb_typeof(shared_data->'products') is distinct from 'array'
     or exists (select 1 from public.app_state where data is distinct from shared_data) then
    raise exception 'SHARED_STATE_REQUIRED';
  end if;

  for line in select value from jsonb_array_elements(p_lines) loop
    sku := regexp_match(line->>'sku', '^DAF-([1-9][0-9]{0,14})-([DA])([1-9][0-9]{0,3})$');
    if sku is null or coalesce(line->>'quantity', '') !~ '^[1-9][0-9]{0,2}$'
       or (sku[2] = 'D' and sku[3] not in ('2','3','5','7','10','15','20')) then
      outcome := 'unmapped';
      exit;
    end if;
    select jsonb_agg(p) into product_matches from jsonb_array_elements(shared_data->'products') p
    where p->>'id' = sku[1] or (p->'legacyIds') @> jsonb_build_array(sku[1]::bigint)
      or (p->'legacyIds') @> jsonb_build_array(sku[1]);
    if coalesce(jsonb_array_length(product_matches), 0) <> 1 then
      outcome := 'unmapped';
      exit;
    end if;
    product := product_matches->0;
    if sku[2] = 'A' and (product->'bottlePrices'->(product->>'bottleNumber')->>'apcMl')::numeric
       is distinct from sku[3]::numeric then
      outcome := 'unmapped';
      exit;
    end if;
    product_id := product->>'id';
    qty := (line->>'quantity')::integer;
    movement := movements->product_id;
    movements := jsonb_set(movements, array[product_id], jsonb_build_object(
      'ml', coalesce((movement->>'ml')::integer, 0) + sku[3]::integer * qty,
      'apc', coalesce((movement->>'apc')::integer, 0) + case when sku[2] = 'A' then qty else 0 end));
  end loop;

  if outcome = 'applied' then
    select coalesce(jsonb_object_agg(product_external_id, ml), '{}'::jsonb) into reserved
    from private.daf_crm_reserved_ml();
    for product in select value from jsonb_array_elements(shared_data->'products') loop
      movement := movements->(product->>'id');
      if movement is not null then
        if jsonb_typeof(product->'stock') is distinct from 'number'
           or (product->>'stock')::numeric - coalesce((reserved->>(product->>'externalId'))::numeric, 0)
             < (movement->>'ml')::integer
           or ((movement->>'apc')::integer > 0 and (
             (movement->>'apc')::integer <> 1 or coalesce((product->>'apc')::integer, 0) < 1
             or exists (select 1 from public.daf_crm_order_requests r
               cross join lateral jsonb_array_elements(r.items) i
               where r.status = 'pending' and r.expires_at > now()
                 and i->>'productExternalId' = product->>'externalId' and i->>'isApc' = 'true')
           )) then
          outcome := 'insufficient_stock';
          exit;
        end if;
        product := product || jsonb_build_object('stock',
          (product->>'stock')::numeric - (movement->>'ml')::integer);
        if (movement->>'apc')::integer > 0 then
          product := product || jsonb_build_object('apc', 0);
        end if;
      end if;
      products := products || jsonb_build_array(product);
    end loop;
  end if;

  if outcome = 'applied' then
    next_data := jsonb_set(shared_data, '{products}', products);
    perform private.daf_enter_shared_write();
    update public.app_state set data = next_data where user_id = writer;
    if (select data from public.management_state where id = 1) is distinct from next_data
       or exists (select 1 from public.app_state where data is distinct from next_data) then
      raise exception 'SHARED_STATE_PROPAGATION_FAILED';
    end if;

    -- Patch the published stock snapshot while retaining its settings and image fields.
    update public.public_catalogs c set items = (
      select coalesce(jsonb_agg(
        case when changed.value is null then item.value
             else item.value || jsonb_build_object('stock', changed.value->'stock',
               'apc', coalesce((changed.value->>'apc')::integer, 0) > 0) end
        order by item.seq), '[]'::jsonb)
      from jsonb_array_elements(c.items) with ordinality item(value, seq)
      left join jsonb_array_elements(products) changed(value)
        on changed.value->>'id' = item.value->>'id' and movements ? (item.value->>'id')
      where changed.value is null or (changed.value->>'stock')::numeric > 0
    ) where c.slug = 'daf-splits' and c.published;
    perform private.daf_leave_shared_write();
  end if;

  insert into private.daf_nuvemshop_stock_movements (store_id, order_id, status, lines)
  values (p_store_id, p_order_id, outcome, p_lines)
  on conflict (store_id, order_id) do update
  set status = excluded.status, lines = excluded.lines, updated_at = clock_timestamp();
  return outcome;
end;
$$;

revoke all on function public.daf_apply_nuvemshop_stock(bigint, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.daf_apply_nuvemshop_stock(bigint, bigint, jsonb) to service_role;
notify pgrst, 'reload schema';
