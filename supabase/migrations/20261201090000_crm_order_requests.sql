-- DAF Splits — pedidos do CRM com aprovação no Dashboard (pedido técnico de 30/11/2026).
--
-- Tudo é aditivo:
--   * tabela nova daf_crm_order_requests (reserva fica fora do app_state, sem disputar a trava de revisão);
--   * chave de escrita nova daf_crm_order_tokens (separada da chave de leitura; guarda só o hash);
--   * funções do CRM: daf_crm_submit_order / daf_crm_cancel_order (chave de escrita);
--   * funções do Dashboard: daf_crm_issue_order_token / daf_crm_revoke_order_token /
--     daf_crm_list_order_requests / daf_crm_reject_order / daf_crm_approve_order (administrador logado);
--   * daf_crm_feed passa a acrescentar reservedMl, availableMl, prices, shippingMethod, trackingCode e
--     orderRequests, e a revision do feed muda quando um pedido muda. Nenhum campo existente muda.
-- Nada recebe grant direto em tabela: todo acesso passa pelas funções (security definer, search_path vazio).
-- Validade da reserva: 72 h (decisão do Fabio em 01/12/2026). O vencimento é calculado na leitura.

-- 0) O feed no banco precisa ser o mesmo do repositório (migration r1); senão nada é alterado.
do $$
declare def text;
begin
 if to_regprocedure('public.daf_crm_feed(text,text)') is null
    or to_regprocedure('public.daf_crm_projection(jsonb)') is null
    or to_regprocedure('public.daf_save_app_state(text,jsonb)') is null
    or to_regprocedure('private.daf_require_management_admin()') is null
    or to_regprocedure('private.has_role(uuid,public.app_role)') is null then
  raise exception 'DAF: estrutura do feed/estado não encontrada. Nada foi alterado.';
 end if;
 def := pg_get_functiondef('public.daf_crm_feed(text,text)'::regprocedure);
 if position($m$private.has_role(v_owner,'admin'::public.app_role)$m$ in def)=0
    or position('public.daf_crm_projection(v_data)' in def)=0
    or position($m$'stockModel','product-bottle-evidence-v1'$m$ in def)=0
    or position($m$'snapshotHash'$m$ in def)=0 then
  raise exception 'DAF: daf_crm_feed no banco é diferente do repositório. Nada foi alterado.';
 end if;
end$$;

-- 1) Tabelas -------------------------------------------------------------------------------------

create table public.daf_crm_order_tokens (
 user_id uuid primary key references auth.users(id) on delete cascade,
 token_hash text not null unique,
 created_at timestamptz not null default now()
);
alter table public.daf_crm_order_tokens enable row level security;
revoke all on public.daf_crm_order_tokens from public, anon, authenticated;

create table public.daf_crm_order_requests (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references auth.users(id) on delete cascade,
 crm_request_id text not null,
 status text not null default 'pending'
  check (status in ('pending','approved','rejected','cancelled','expired')),
 client jsonb not null,
 items jsonb not null,
 shipping jsonb not null default '{}'::jsonb,
 discount jsonb not null default '{}'::jsonb,
 total numeric not null,
 payment text,
 notes text,
 created_at timestamptz not null default now(),
 expires_at timestamptz not null,
 updated_at timestamptz not null default now(),
 decided_at timestamptz,
 decided_by uuid,
 reject_reason text,
 sale_external_id text,
 unique (owner_id, crm_request_id)
);
create index daf_crm_order_requests_active on public.daf_crm_order_requests(status, expires_at);
create index daf_crm_order_requests_owner_created on public.daf_crm_order_requests(owner_id, created_at);
alter table public.daf_crm_order_requests enable row level security;
revoke all on public.daf_crm_order_requests from public, anon, authenticated;

-- 2) Funções internas ----------------------------------------------------------------------------

-- Status efetivo: pendente vencido é "expired" mesmo antes de ser gravado assim.
create function private.daf_crm_effective_status(p_status text, p_expires timestamptz) returns text
language sql stable set search_path='' as $$
 select case when p_status='pending' and p_expires<=now() then 'expired' else p_status end;
$$;

-- ml reservados por produto (externalId), somando todos os pedidos pendentes não vencidos.
create function private.daf_crm_reserved_ml(p_exclude uuid default null)
returns table(product_external_id text, ml numeric)
language sql stable security definer set search_path='' as $$
 select i->>'productExternalId', sum((i->>'ml')::numeric)
 from public.daf_crm_order_requests r cross join lateral jsonb_array_elements(r.items) i
 where r.status='pending' and r.expires_at>now() and r.id is distinct from p_exclude
 group by 1;
$$;

-- Revisão dos pedidos: muda quando um pedido é criado/decidido/cancelado e quando um pendente vence.
create function private.daf_crm_orders_revision() returns timestamptz
language sql stable security definer set search_path='' as $$
 select greatest(
  (select max(updated_at) from public.daf_crm_order_requests),
  (select max(expires_at) from public.daf_crm_order_requests where status='pending' and expires_at<=now()));
$$;

-- Valida a chave de escrita e devolve o dono. Mesma regra da chave de leitura: o dono precisa ser admin.
create function private.daf_crm_order_owner(p_token text) returns uuid
language plpgsql stable security definer set search_path='' as $$
declare v_owner uuid;
begin
 if p_token is null or p_token !~ '^[a-f0-9]{64}$' then
  raise exception 'INVALID_ORDER_CAPABILITY' using errcode='28000';
 end if;
 select user_id into v_owner from public.daf_crm_order_tokens
  where token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex');
 if v_owner is null or not private.has_role(v_owner,'admin'::public.app_role) then
  raise exception 'INVALID_ORDER_CAPABILITY' using errcode='28000';
 end if;
 return v_owner;
end$$;

-- Texto opcional com limite (null/ausente é aceito).
create function private.daf_crm_text_ok(v jsonb, p_max int) returns boolean
language sql immutable set search_path='' as $$
 select v is null or jsonb_typeof(v)='null' or (jsonb_typeof(v)='string' and length(v#>>'{}')<=p_max);
$$;
create function private.daf_crm_number_ok(v jsonb, p_min numeric, p_max numeric) returns boolean
language sql immutable set search_path='' as $$
 select jsonb_typeof(v)='number' and (v#>>'{}')::numeric between p_min and p_max;
$$;
create function private.daf_crm_invalid(p_field text) returns void
language plpgsql set search_path='' as $$
begin
 raise exception 'INVALID_REQUEST' using errcode='22023', detail=jsonb_build_object('field',p_field)::text;
end$$;

-- Visão do pedido para o CRM: sem dados do cliente.
create function private.daf_crm_order_public(r public.daf_crm_order_requests) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object(
  'id',r.id,'crmRequestId',r.crm_request_id,'status',private.daf_crm_effective_status(r.status,r.expires_at),
  'createdAt',r.created_at,'expiresAt',r.expires_at,'decidedAt',r.decided_at,
  'rejectReason',r.reject_reason,'saleExternalId',r.sale_external_id);
$$;

-- Visão completa para o Dashboard (administrador).
create function private.daf_crm_order_full(r public.daf_crm_order_requests) returns jsonb
language sql stable set search_path='' as $$
 select private.daf_crm_order_public(r)||jsonb_build_object(
  'client',r.client,'items',r.items,'shipping',r.shipping,'discount',r.discount,
  'total',r.total,'payment',r.payment,'notes',r.notes,'decidedBy',r.decided_by);
$$;

-- 3) Chave de escrita (Dashboard) ----------------------------------------------------------------

create function public.daf_crm_issue_order_token() returns text
language plpgsql security definer set search_path='' as $$
declare v_owner uuid := auth.uid(); v_token text;
begin
 perform private.daf_require_management_admin();
 if not exists(select 1 from public.app_state where user_id=v_owner) then raise exception 'No saved dashboard state'; end if;
 v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text,'-','');
 insert into public.daf_crm_order_tokens(user_id,token_hash) values(v_owner,encode(sha256(convert_to(v_token,'UTF8')),'hex'))
 on conflict(user_id) do update set token_hash=excluded.token_hash,created_at=now();
 return v_token;
end$$;

create function public.daf_crm_revoke_order_token() returns void
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='28000'; end if;
 delete from public.daf_crm_order_tokens where user_id=auth.uid();
end$$;

-- 4) CRM: enviar e cancelar ----------------------------------------------------------------------

create function public.daf_crm_submit_order(p_token text, p_request jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 v_owner uuid; v_data jsonb; v_id text; v_existing public.daf_crm_order_requests; v_row public.daf_crm_order_requests;
 v_item jsonb; v_product jsonb; v_client jsonb; v_shipping jsonb; v_discount jsonb; v_key text; v_n int := 0;
 v_requested jsonb := '{}'::jsonb; v_apc text[] := '{}'; v_need numeric; v_available numeric; v_reserved numeric;
begin
 v_owner := private.daf_crm_order_owner(p_token);

 -- Formato geral e limites (seção 6): corpo até 16 KB.
 if jsonb_typeof(p_request) is distinct from 'object' or octet_length(p_request::text)>16384 then
  perform private.daf_crm_invalid('request');
 end if;
 for v_key in select jsonb_object_keys(p_request) loop
  if v_key <> all(array['crmRequestId','client','items','shipping','discount','total','payment','notes']) then
   perform private.daf_crm_invalid(v_key);
  end if;
 end loop;
 v_id := p_request->>'crmRequestId';
 if jsonb_typeof(p_request->'crmRequestId') is distinct from 'string' or v_id !~ '^[A-Za-z0-9._:-]{1,100}$' then
  perform private.daf_crm_invalid('crmRequestId');
 end if;

 -- Trava a linha do dono: serializa envios e lê o estoque sem corrida.
 select data into v_data from public.app_state where user_id=v_owner for update;
 if not found then raise exception 'DASHBOARD_UNAVAILABLE'; end if;

 -- Idempotência: o mesmo crmRequestId devolve o registro existente.
 select * into v_existing from public.daf_crm_order_requests where owner_id=v_owner and crm_request_id=v_id;
 if found then
  return private.daf_crm_order_public(v_existing)||jsonb_build_object('duplicate',true,
   'reserved',coalesce((select jsonb_agg(jsonb_build_object('productExternalId',i->>'productExternalId','ml',(i->>'ml')::numeric))
     from jsonb_array_elements(v_existing.items) i),'[]'::jsonb));
 end if;

 -- Limite de ritmo por chave.
 if (select count(*) from public.daf_crm_order_requests where owner_id=v_owner and status='pending' and expires_at>now())>=30
    or (select count(*) from public.daf_crm_order_requests where owner_id=v_owner and created_at>now()-interval '1 hour')>=60 then
  raise exception 'RATE_LIMITED' using errcode='53400';
 end if;

 -- Cliente: externalId de um cliente existente, ou os dados de um cliente novo.
 v_client := p_request->'client';
 if jsonb_typeof(v_client) is distinct from 'object' then perform private.daf_crm_invalid('client'); end if;
 if v_client ? 'externalId' then
  if (select count(*) from jsonb_object_keys(v_client))<>1
     or jsonb_typeof(v_client->'externalId') is distinct from 'string'
     or v_client->>'externalId' !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then
   perform private.daf_crm_invalid('client.externalId');
  end if;
  if not exists(select 1 from jsonb_array_elements(coalesce(v_data->'clients','[]'::jsonb)) c where c->>'externalId'=v_client->>'externalId') then
   raise exception 'UNKNOWN_CLIENT' using errcode='22023', detail=jsonb_build_object('field','client.externalId')::text;
  end if;
 else
  for v_key in select jsonb_object_keys(v_client) loop
   if v_key <> all(array['name','phone','cpf','cep','address','number','complement','district','city','state','leadSource']) then
    perform private.daf_crm_invalid('client.'||v_key);
   end if;
   if not private.daf_crm_text_ok(v_client->v_key, case when v_key in ('address','complement') then 500 else 200 end) then
    perform private.daf_crm_invalid('client.'||v_key);
   end if;
  end loop;
  if coalesce(btrim(v_client->>'name'),'')='' then perform private.daf_crm_invalid('client.name'); end if;
  if coalesce(v_client->>'cpf','') !~ '^[0-9.\- ]{0,20}$' then perform private.daf_crm_invalid('client.cpf'); end if;
  if coalesce(v_client->>'leadSource','')<>'' and v_client->>'leadSource' <> all(array['Grupo 1','Grupo 2','Grupo 3']) then
   perform private.daf_crm_invalid('client.leadSource');
  end if;
 end if;

 -- Frete, desconto, total, pagamento e observação.
 v_shipping := coalesce(p_request->'shipping','{}'::jsonb);
 if jsonb_typeof(v_shipping)<>'object' then perform private.daf_crm_invalid('shipping'); end if;
 for v_key in select jsonb_object_keys(v_shipping) loop
  if v_key <> all(array['method','cost','paidBy','address']) then perform private.daf_crm_invalid('shipping.'||v_key); end if;
 end loop;
 if not private.daf_crm_text_ok(v_shipping->'method',50) or not private.daf_crm_text_ok(v_shipping->'address',500)
    or (v_shipping ? 'cost' and not private.daf_crm_number_ok(v_shipping->'cost',0,10000))
    or (v_shipping ? 'paidBy' and coalesce(v_shipping->>'paidBy','') <> all(array['client','daf'])) then
  perform private.daf_crm_invalid('shipping');
 end if;
 v_discount := coalesce(p_request->'discount','{}'::jsonb);
 if jsonb_typeof(v_discount)<>'object' then perform private.daf_crm_invalid('discount'); end if;
 for v_key in select jsonb_object_keys(v_discount) loop
  if v_key <> all(array['percent','reason']) then perform private.daf_crm_invalid('discount.'||v_key); end if;
 end loop;
 if (v_discount ? 'percent' and not private.daf_crm_number_ok(v_discount->'percent',0,100))
    or not private.daf_crm_text_ok(v_discount->'reason',500) then
  perform private.daf_crm_invalid('discount');
 end if;
 if not private.daf_crm_number_ok(p_request->'total',0,1000000) then perform private.daf_crm_invalid('total'); end if;
 if not private.daf_crm_text_ok(p_request->'payment',60) then perform private.daf_crm_invalid('payment'); end if;
 if not private.daf_crm_text_ok(p_request->'notes',500) then perform private.daf_crm_invalid('notes'); end if;

 -- Itens: até 20; produto existe; ml entre 1 e 100; APC só em produto com APC (um por produto).
 if jsonb_typeof(p_request->'items') is distinct from 'array'
    or jsonb_array_length(p_request->'items') not between 1 and 20 then
  perform private.daf_crm_invalid('items');
 end if;
 for v_item in select value from jsonb_array_elements(p_request->'items') loop
  v_n := v_n+1;
  if jsonb_typeof(v_item)<>'object' then perform private.daf_crm_invalid('items['||v_n||']'); end if;
  for v_key in select jsonb_object_keys(v_item) loop
   if v_key <> all(array['productExternalId','ml','isApc','unitPrice']) then perform private.daf_crm_invalid('items['||v_n||'].'||v_key); end if;
  end loop;
  if jsonb_typeof(v_item->'productExternalId') is distinct from 'string'
     or v_item->>'productExternalId' !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then
   perform private.daf_crm_invalid('items['||v_n||'].productExternalId');
  end if;
  if not private.daf_crm_number_ok(v_item->'ml',1,100) then perform private.daf_crm_invalid('items['||v_n||'].ml'); end if;
  if v_item ? 'isApc' and jsonb_typeof(v_item->'isApc')<>'boolean' then perform private.daf_crm_invalid('items['||v_n||'].isApc'); end if;
  if not private.daf_crm_number_ok(v_item->'unitPrice',0,100000) then perform private.daf_crm_invalid('items['||v_n||'].unitPrice'); end if;
  select value into v_product from jsonb_array_elements(coalesce(v_data->'products','[]'::jsonb))
   where value->>'externalId'=v_item->>'productExternalId';
  if v_product is null then
   raise exception 'UNKNOWN_PRODUCT' using errcode='22023',
    detail=jsonb_build_object('field','items['||v_n||'].productExternalId')::text;
  end if;
  if coalesce((v_item->>'isApc')::boolean,false) then
   if coalesce((v_product->>'apc')::numeric,0)<=0 then
    raise exception 'APC_UNAVAILABLE' using errcode='22023',
     detail=jsonb_build_object('field','items['||v_n||'].isApc','productExternalId',v_item->>'productExternalId')::text;
   end if;
   if (v_item->>'productExternalId')=any(v_apc) then
    raise exception 'DUPLICATE_APC' using errcode='22023',
     detail=jsonb_build_object('field','items['||v_n||'].isApc','productExternalId',v_item->>'productExternalId')::text;
   end if;
   v_apc := v_apc||(v_item->>'productExternalId');
  end if;
  v_requested := jsonb_set(v_requested,array[v_item->>'productExternalId'],
   to_jsonb(coalesce((v_requested->>(v_item->>'productExternalId'))::numeric,0)+(v_item->>'ml')::numeric));
 end loop;

 -- Estoque: stock − reservado pendente ≥ pedido (somando os itens do mesmo produto).
 for v_key, v_need in select key, value::text::numeric from jsonb_each(v_requested) loop
  select greatest(coalesce((value->>'stock')::numeric,0),0) into v_available
   from jsonb_array_elements(v_data->'products') where value->>'externalId'=v_key;
  select coalesce(sum(ml),0) into v_reserved from private.daf_crm_reserved_ml() where product_external_id=v_key;
  v_available := greatest(v_available-v_reserved,0);
  if v_need>v_available then
   raise exception 'INSUFFICIENT_STOCK' using errcode='22023',
    detail=jsonb_build_object('productExternalId',v_key,'availableMl',v_available)::text;
  end if;
 end loop;

 insert into public.daf_crm_order_requests(owner_id,crm_request_id,client,items,shipping,discount,total,payment,notes,expires_at)
 values(v_owner,v_id,v_client,p_request->'items',v_shipping,v_discount,(p_request->>'total')::numeric,
  nullif(p_request->>'payment',''),nullif(p_request->>'notes',''),now()+interval '72 hours')
 returning * into v_row;

 return private.daf_crm_order_public(v_row)||jsonb_build_object('duplicate',false,
  'reserved',(select jsonb_agg(jsonb_build_object('productExternalId',key,'ml',value::text::numeric)) from jsonb_each(v_requested)));
end$$;

create function public.daf_crm_cancel_order(p_token text, p_crm_request_id text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_owner uuid; v_row public.daf_crm_order_requests;
begin
 v_owner := private.daf_crm_order_owner(p_token);
 select * into v_row from public.daf_crm_order_requests
  where owner_id=v_owner and crm_request_id=p_crm_request_id for update;
 if not found then raise exception 'ORDER_NOT_FOUND' using errcode='22023'; end if;
 if v_row.status='pending' then
  update public.daf_crm_order_requests
   set status=case when expires_at>now() then 'cancelled' else 'expired' end,
       decided_at=case when expires_at>now() then now() else decided_at end, updated_at=now()
   where id=v_row.id returning * into v_row;
 end if;
 return private.daf_crm_order_public(v_row);
end$$;

-- 5) Dashboard: listar, recusar e aprovar --------------------------------------------------------

create function public.daf_crm_list_order_requests() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 perform private.daf_require_management_admin();
 return jsonb_build_object(
  'requests',coalesce((select jsonb_agg(private.daf_crm_order_full(r) order by r.created_at desc)
    from public.daf_crm_order_requests r
    where r.status='pending' or r.updated_at>now()-interval '60 days'),'[]'::jsonb),
  'reserved',coalesce((select jsonb_object_agg(product_external_id,ml) from private.daf_crm_reserved_ml()),'{}'::jsonb));
end$$;

create function public.daf_crm_reject_order(p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_row public.daf_crm_order_requests;
begin
 perform private.daf_require_management_admin();
 if p_reason is null or length(btrim(p_reason)) not between 1 and 200 then perform private.daf_crm_invalid('reason'); end if;
 select * into v_row from public.daf_crm_order_requests where id=p_id for update;
 if not found then raise exception 'ORDER_NOT_FOUND' using errcode='22023'; end if;
 if private.daf_crm_effective_status(v_row.status,v_row.expires_at)<>'pending' then
  raise exception 'ORDER_NOT_PENDING' using errcode='22023',
   detail=jsonb_build_object('status',private.daf_crm_effective_status(v_row.status,v_row.expires_at))::text;
 end if;
 update public.daf_crm_order_requests
  set status='rejected',decided_at=now(),decided_by=auth.uid(),reject_reason=btrim(p_reason),updated_at=now()
  where id=p_id returning * into v_row;
 return private.daf_crm_order_full(v_row);
end$$;

-- Aprovar: grava a venda pelo caminho de hoje (daf_save_app_state, com a trava de revisão) e marca o
-- pedido como aprovado NA MESMA TRANSAÇÃO. Se qualquer parte falhar, nada muda.
create function public.daf_crm_approve_order(p_id uuid, p_expected_revision text, p_data jsonb, p_sale_external_id text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_row public.daf_crm_order_requests; v_saved jsonb;
begin
 perform private.daf_require_management_admin();
 if p_sale_external_id is null or p_sale_external_id !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then
  perform private.daf_crm_invalid('saleExternalId');
 end if;
 select * into v_row from public.daf_crm_order_requests where id=p_id for update;
 if not found then raise exception 'ORDER_NOT_FOUND' using errcode='22023'; end if;
 if private.daf_crm_effective_status(v_row.status,v_row.expires_at)<>'pending' then
  raise exception 'ORDER_NOT_PENDING' using errcode='22023',
   detail=jsonb_build_object('status',private.daf_crm_effective_status(v_row.status,v_row.expires_at))::text;
 end if;
 if not exists(select 1 from jsonb_array_elements(coalesce(p_data->'sales','[]'::jsonb)) v where v->>'externalId'=p_sale_external_id) then
  perform private.daf_crm_invalid('saleExternalId');
 end if;
 if exists(select 1 from public.app_state a cross join lateral jsonb_array_elements(coalesce(a.data->'sales','[]'::jsonb)) v
   where a.user_id=auth.uid() and v->>'externalId'=p_sale_external_id) then
  raise exception 'SALE_ALREADY_EXISTS' using errcode='22023';
 end if;
 v_saved := public.daf_save_app_state(p_expected_revision,p_data);
 update public.daf_crm_order_requests
  set status='approved',decided_at=now(),decided_by=auth.uid(),sale_external_id=p_sale_external_id,updated_at=now()
  where id=p_id returning * into v_row;
 return v_saved||jsonb_build_object('orderRequest',private.daf_crm_order_full(v_row));
end$$;

-- 6) Feed: mesmos campos de antes + campos novos -------------------------------------------------

create function private.daf_crm_feed_extras(p_data jsonb, p_projection jsonb, p_owner uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 with reserved as (select product_external_id, ml from private.daf_crm_reserved_ml())
 select p_projection
  || jsonb_build_object('products',coalesce((
     select jsonb_agg(pp || jsonb_build_object(
       'reservedMl',coalesce((select ml from reserved where product_external_id=src->>'externalId'),0),
       'availableMl',greatest(coalesce((src->>'stock')::numeric,0)-coalesce((select ml from reserved where product_external_id=src->>'externalId'),0),0),
       'prices',case when jsonb_typeof(src->'bottlePrices'->(src->>'bottleNumber'))='object'
                     then src->'bottlePrices'->(src->>'bottleNumber') else null end) order by n)
     from jsonb_array_elements(coalesce(p_projection->'products','[]'::jsonb)) with ordinality pr(pp,n)
     left join lateral (select value as src from jsonb_array_elements(coalesce(p_data->'products','[]'::jsonb))
       where value->'id'=pp->'id' limit 1) s on true),'[]'::jsonb))
  || jsonb_build_object('sales',coalesce((
     select jsonb_agg(sp || jsonb_build_object(
       'shippingMethod',src->'shippingMethod',
       'sent',coalesce(src->'sent','false'::jsonb),
       'trackingCode',src->'mandaBem'->'tracking') order by n)
     from jsonb_array_elements(coalesce(p_projection->'sales','[]'::jsonb)) with ordinality sl(sp,n)
     left join lateral (select value as src from jsonb_array_elements(coalesce(p_data->'sales','[]'::jsonb))
       where value->'id'=sp->'id' limit 1) s on true),'[]'::jsonb))
  || jsonb_build_object('orderRequests',coalesce((
     select jsonb_agg(private.daf_crm_order_public(r) order by r.created_at)
     from public.daf_crm_order_requests r
     where r.owner_id=p_owner and (r.status='pending' or r.updated_at>now()-interval '90 days')),'[]'::jsonb));
$$;

create or replace function public.daf_crm_feed(p_token text, p_contract_version text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_owner uuid; v_data jsonb; v_revision timestamptz; v_version bigint; v_writer text; v_projection jsonb; v_orders timestamptz;
begin
 if p_contract_version is distinct from 'daf-crm-feed-v2' then raise exception 'CRM contract v2 required' using errcode='22023'; end if;
 if p_token is null or p_token !~ '^[a-f0-9]{64}$' then raise exception 'Invalid read capability' using errcode='28000'; end if;
 select user_id into v_owner from public.daf_crm_tokens where token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex');
 if v_owner is null or not private.has_role(v_owner,'admin'::public.app_role) then
  raise exception 'Invalid read capability' using errcode='28000';
 end if;
 select data,updated_at,revision,writer_policy into v_data,v_revision,v_version,v_writer from public.app_state where user_id=v_owner;
 if not found then raise exception 'Dashboard unavailable'; end if;
 v_projection := private.daf_crm_feed_extras(v_data,public.daf_crm_projection(v_data),v_owner);
 v_orders := private.daf_crm_orders_revision();
 -- A revision passa a mudar também quando um pedido muda ou vence (daf_crm_sync_feed compara este valor).
 return jsonb_build_object('format','daf-crm-feed-v2','meta',jsonb_build_object('identity','daf-gestao:'||v_owner::text,'revision',greatest(v_revision,v_orders),'stateRevision',v_revision,'ordersRevision',v_orders,'stateVersion',v_version::text,'schemaVersion',1,'writerPolicy',v_writer,'identityReady',public.daf_identities_ready(v_data),'snapshotHash',encode(sha256(convert_to(v_projection::text,'UTF8')),'hex'),'exportedAt',now(),'stockModel','product-bottle-evidence-v1'),'data',v_projection);
end;
$$;

-- 7) Permissões ----------------------------------------------------------------------------------

revoke all on function private.daf_crm_effective_status(text,timestamptz) from public,anon,authenticated;
revoke all on function private.daf_crm_reserved_ml(uuid) from public,anon,authenticated;
revoke all on function private.daf_crm_orders_revision() from public,anon,authenticated;
revoke all on function private.daf_crm_order_owner(text) from public,anon,authenticated;
revoke all on function private.daf_crm_text_ok(jsonb,int) from public,anon,authenticated;
revoke all on function private.daf_crm_number_ok(jsonb,numeric,numeric) from public,anon,authenticated;
revoke all on function private.daf_crm_invalid(text) from public,anon,authenticated;
revoke all on function private.daf_crm_order_public(public.daf_crm_order_requests) from public,anon,authenticated;
revoke all on function private.daf_crm_order_full(public.daf_crm_order_requests) from public,anon,authenticated;
revoke all on function private.daf_crm_feed_extras(jsonb,jsonb,uuid) from public,anon,authenticated;

revoke all on function public.daf_crm_issue_order_token() from public,anon;
grant execute on function public.daf_crm_issue_order_token() to authenticated;
revoke all on function public.daf_crm_revoke_order_token() from public,anon;
grant execute on function public.daf_crm_revoke_order_token() to authenticated;

revoke all on function public.daf_crm_submit_order(text,jsonb) from public;
grant execute on function public.daf_crm_submit_order(text,jsonb) to anon,authenticated;
revoke all on function public.daf_crm_cancel_order(text,text) from public;
grant execute on function public.daf_crm_cancel_order(text,text) to anon,authenticated;

revoke all on function public.daf_crm_list_order_requests() from public,anon;
grant execute on function public.daf_crm_list_order_requests() to authenticated;
revoke all on function public.daf_crm_reject_order(uuid,text) from public,anon;
grant execute on function public.daf_crm_reject_order(uuid,text) to authenticated;
revoke all on function public.daf_crm_approve_order(uuid,text,jsonb,text) from public,anon;
grant execute on function public.daf_crm_approve_order(uuid,text,jsonb,text) to authenticated;

revoke all on function public.daf_crm_feed(text,text) from public;
grant execute on function public.daf_crm_feed(text,text) to anon, authenticated;

notify pgrst,'reload schema';
