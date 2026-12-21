-- Run after crm_orders_fixture.sql and the Nuvemshop migration, on disposable data.
begin;
select private.daf_enter_shared_write();
update private.daf_shared_cas_control set enforced = true where id;
update public.app_state set data = jsonb_set(data, '{products,1,bottlePrices}', '{"2":{"apcMl":5}}')
where user_id = 'aaaaaaaa-0000-4000-8000-000000000001';
insert into public.public_catalogs(user_id, slug, name, published, items)
values ('aaaaaaaa-0000-4000-8000-000000000001', 'daf-splits', 'DAF Splits', true,
  '[{"__catalogSettings":{}},{"id":1,"stock":51,"apc":false,"imageUrl":"https://example.com/one.png","prices":{"decants":{"2":39.9}}},{"id":2,"stock":10,"apc":true}]');
select private.daf_leave_shared_write();

do $$
declare
  attempt jsonb := '[{"sku":"DAF-1-D5","quantity":2},{"sku":"DAF-1-D2","quantity":3}]';
begin
  if has_function_privilege('anon', 'public.daf_apply_nuvemshop_stock(bigint,bigint,jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.daf_apply_nuvemshop_stock(bigint,bigint,jsonb)', 'execute')
     or not has_function_privilege('service_role', 'public.daf_apply_nuvemshop_stock(bigint,bigint,jsonb)', 'execute') then
    raise exception 'Unexpected RPC permissions';
  end if;
  if public.daf_apply_nuvemshop_stock(1,1000,attempt) <> 'applied'
     or public.daf_apply_nuvemshop_stock(1,1000,attempt) <> 'duplicate' then
    raise exception 'Paid order was not processed exactly once';
  end if;
  if exists (select 1 from public.app_state where data#>>'{products,0,stock}' <> '35' or revision <> 3)
     or (select data#>>'{products,0,stock}' from public.management_state where id=1) <> '35' then
    raise exception 'Stock or revision did not propagate';
  end if;
  if (select items->1 from public.public_catalogs where slug='daf-splits') is distinct from
     '{"id":1,"stock":35,"apc":false,"imageUrl":"https://example.com/one.png","prices":{"decants":{"2":39.9}}}'::jsonb then
    raise exception 'Public stock or merchandising fields were changed incorrectly';
  end if;

  if public.daf_apply_nuvemshop_stock(1,1001,'[{"sku":"DAF-1-D2","quantity":1},{"sku":"DAF-2-D10","quantity":2}]') <> 'insufficient_stock'
     or public.daf_apply_nuvemshop_stock(1,1002,'[{"sku":"DAF-1-D2","quantity":1},null]') <> 'unmapped' then
    raise exception 'Unexpected status for an order requiring review';
  end if;
  if (select data#>>'{products,0,stock}' from public.management_state where id=1) <> '35' then
    raise exception 'An incomplete order changed stock';
  end if;

  insert into public.daf_crm_order_requests(owner_id, crm_request_id, client, items, total, expires_at)
  values ('aaaaaaaa-0000-4000-8000-000000000001', 'test-nuvemshop-reservation', '{}',
    '[{"productExternalId":"11111111-1111-4111-8111-111111111111","ml":32}]', 5, now()+interval '1 day');
  if public.daf_apply_nuvemshop_stock(1,1003,'[{"sku":"DAF-1-D5","quantity":1}]') <> 'insufficient_stock' then
    raise exception 'Reserved CRM stock was sold';
  end if;
  if public.daf_apply_nuvemshop_stock(1,1004,'[{"sku":"DAF-2-A5","quantity":1},{"sku":"DAF-2-D5","quantity":1}]') <> 'applied' then
    raise exception 'APC and decant movement failed';
  end if;
  if (select data#>>'{products,1,apc}' from public.management_state where id=1) <> '0'
     or (select items from public.public_catalogs where slug='daf-splits') @> '[{"id":2}]'::jsonb then
    raise exception 'A sold-out item stayed in the public catalog';
  end if;
end;
$$;
rollback;
