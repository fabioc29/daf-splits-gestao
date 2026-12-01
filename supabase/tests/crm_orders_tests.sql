-- Testes dos critérios de aceite (seção 7 do pedido técnico). Rodar só em banco de teste.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned

create function pg_temp.ok(c boolean, label text) returns void language plpgsql as $$
begin
 if not coalesce(c,false) then raise exception 'FALHOU: %', label; end if;
 raise notice 'ok  - %', label;
end$$;
-- Executa um comando e devolve a mensagem de erro (ou null se não deu erro).
create function pg_temp.err(cmd text) returns text language plpgsql as $$
begin execute cmd; return null; exception when others then return sqlerrm; end$$;
create function pg_temp.err_detail(cmd text) returns text language plpgsql as $$
declare d text; begin execute cmd; return null; exception when others then get stacked diagnostics d = pg_exception_detail; return sqlerrm||' '||coalesce(d,''); end$$;
grant execute on all functions in schema pg_temp to anon, authenticated;
create temp table t(k text primary key, v text);
grant all on t to anon, authenticated;

-- Chaves emitidas pelo administrador A.
set role authenticated; set request.jwt.claim.sub='aaaaaaaa-0000-4000-8000-000000000001';
insert into t values ('read', public.daf_crm_issue_token()), ('write', public.daf_crm_issue_order_token());
reset role;
select pg_temp.ok((select v from t where k='read')<>(select v from t where k='write'), 'chave de leitura e de escrita são diferentes');
select pg_temp.ok((select count(*) from public.daf_crm_order_tokens)=1 and
 (select token_hash from public.daf_crm_order_tokens) ~ '^[a-f0-9]{64}$', 'a chave de escrita é guardada só como hash');

-- Feed antes de qualquer pedido.
set role anon;
insert into t select 'feed0', public.daf_crm_sync_feed((select v from t where k='read'),'daf-crm-feed-v2')::text;

-- 1) Mesmo crmRequestId duas vezes cria um pedido só.
insert into t select 'r1a', public.daf_crm_submit_order((select v from t where k='write'),
 '{"crmRequestId":"crm-1","client":{"externalId":"aaaa1111-1111-4111-8111-111111111111"},
   "items":[{"productExternalId":"11111111-1111-4111-8111-111111111111","ml":5,"isApc":false,"unitPrice":89.9}],
   "shipping":{"method":"Correios PAC","cost":22.5,"paidBy":"client"},"discount":{"percent":5,"reason":"feedback"},
   "total":85.41,"payment":"Pix","notes":"teste"}')::text;
insert into t select 'r1b', public.daf_crm_submit_order((select v from t where k='write'),
 '{"crmRequestId":"crm-1","client":{"externalId":"aaaa1111-1111-4111-8111-111111111111"},
   "items":[{"productExternalId":"11111111-1111-4111-8111-111111111111","ml":5,"isApc":false,"unitPrice":89.9}],"total":85.41}')::text;
reset role;
select pg_temp.ok((select count(*) from public.daf_crm_order_requests where crm_request_id='crm-1')=1, '1. reenvio do mesmo crmRequestId não duplica');
select pg_temp.ok((select (v::jsonb->>'duplicate')::boolean from t where k='r1b')
 and (select v::jsonb->>'id' from t where k='r1a')=(select v::jsonb->>'id' from t where k='r1b'), '1. reenvio devolve o mesmo pedido (duplicate=true)');
select pg_temp.ok((select v::jsonb->>'status' from t where k='r1a')='pending'
 and (select v::jsonb->'reserved'->0->>'ml' from t where k='r1a')='5', '1. resposta traz status pending e o reservado');
select pg_temp.ok((select expires_at-created_at from public.daf_crm_order_requests where crm_request_id='crm-1')=interval '72 hours', 'reserva vale 72 h');

-- 2) Mais ml que o disponível: INSUFFICIENT_STOCK e nada gravado.
set role anon;
insert into t select 'e2', pg_temp.err_detail(format('select public.daf_crm_submit_order(%L,%L)',(select v from t where k='write'),
 '{"crmRequestId":"crm-2","client":{"externalId":"aaaa1111-1111-4111-8111-111111111111"},"items":[{"productExternalId":"22222222-2222-4222-8222-222222222222","ml":11,"unitPrice":50}],"total":50}'));
-- Itens do mesmo produto somam: 6 + 5 > 10.
insert into t select 'e2b', pg_temp.err_detail(format('select public.daf_crm_submit_order(%L,%L)',(select v from t where k='write'),
 '{"crmRequestId":"crm-2b","client":{"externalId":"aaaa1111-1111-4111-8111-111111111111"},"items":[{"productExternalId":"22222222-2222-4222-8222-222222222222","ml":6,"unitPrice":30},{"productExternalId":"22222222-2222-4222-8222-222222222222","ml":5,"unitPrice":30}],"total":60}'));
reset role;
select pg_temp.ok((select v from t where k='e2') like 'INSUFFICIENT_STOCK%"availableMl": 10%', '2. pedido acima do disponível é recusado com INSUFFICIENT_STOCK e o disponível');
select pg_temp.ok((select v from t where k='e2b') like 'INSUFFICIENT_STOCK%', '2. itens do mesmo perfume somam na conferência');
select pg_temp.ok(not exists(select 1 from public.daf_crm_order_requests where crm_request_id in ('crm-2','crm-2b')), '2. nada é gravado quando falta estoque');

-- 4) Depois do envio, o feed mostra reservedMl/availableMl e changed:true.
set role anon;
insert into t select 'feed1', public.daf_crm_sync_feed((select v from t where k='read'),'daf-crm-feed-v2',
 (select v::jsonb->'meta'->>'revision' from t where k='feed0'),(select v::jsonb->'meta'->>'stateVersion' from t where k='feed0'))::text;
insert into t select 'feed1same', public.daf_crm_sync_feed((select v from t where k='read'),'daf-crm-feed-v2',
 (select v::jsonb->'meta'->>'revision' from t where k='feed1'),(select v::jsonb->'meta'->>'stateVersion' from t where k='feed1'))::text;
reset role;
select pg_temp.ok((select (v::jsonb->>'changed')::boolean from t where k='feed1'), '4. feed responde changed:true depois do envio');
select pg_temp.ok(not (select (v::jsonb->>'changed')::boolean from t where k='feed1same'), '4. sem mudança, o feed continua respondendo changed:false');
select pg_temp.ok((select p->>'reservedMl'='5' and p->>'availableMl'='46'
 from t, jsonb_array_elements(v::jsonb->'data'->'products') p where k='feed1' and p->>'externalId'='11111111-1111-4111-8111-111111111111'),
 '4. feed mostra reservedMl=5 e availableMl=46 no Himalaya');
select pg_temp.ok((select o->>'status' from t, jsonb_array_elements(v::jsonb->'data'->'orderRequests') o where k='feed1' and o->>'crmRequestId'='crm-1')='pending',
 '4. feed traz o pedido em orderRequests com status pending');
select pg_temp.ok((select (v::jsonb->'data'->'orderRequests')::text not like '%Cliente Teste%' and (v::jsonb)::text not like '%123.456.789-00%' from t where k='feed1'),
 'feed não traz CPF nem dados do cliente dos pedidos');

-- 10) trackingCode, shippingMethod e preços no feed.
select pg_temp.ok((select s->>'trackingCode'='QX123456789BR' and s->>'shippingMethod'='Correios PAC' and (s->>'sent')::boolean
 from t, jsonb_array_elements(v::jsonb->'data'->'sales') s where k='feed1' and s->>'id'='100'), '10. feed traz trackingCode, shippingMethod e sent nas vendas');
select pg_temp.ok((select p->'prices'->'decants'->>'5'='89.9' from t, jsonb_array_elements(v::jsonb->'data'->'products') p
 where k='feed1' and p->>'id'='1'), 'feed traz os preços do frasco atual (decisão: preço vem do Dashboard)');
select pg_temp.ok((select v::jsonb::text not like '%"cost"%' from t where k='feed1'), 'feed continua sem custo');

-- 5) Aprovar cria a venda, baixa o stock pelo caminho de hoje e zera a reserva do pedido.
insert into t select 'req1', id::text from public.daf_crm_order_requests where crm_request_id='crm-1';
set role authenticated; set request.jwt.claim.sub='aaaaaaaa-0000-4000-8000-000000000001';
-- Revisão errada: nada muda (venda e aprovação na mesma transação).
do $$
declare s jsonb := public.daf_read_app_state(); d jsonb := s->'data'; req uuid;
begin
 select v::uuid into req from t where k='req1';
 d := jsonb_set(d,'{sales}',(d->'sales')||jsonb_build_array(jsonb_build_object('id',101,'externalId','cccc1111-1111-4111-8111-111111111111',
  'date','2026-12-01','clientId',10,'items','[]'::jsonb,'total',1,'paid',0,'payment','Pix','prepared',false,'status','active')));
 begin
  perform public.daf_crm_approve_order(req, '999999', d, 'cccc1111-1111-4111-8111-111111111111');
  insert into t values ('e5','sem erro');
 exception when others then insert into t values ('e5', sqlerrm);
 end;
end$$;
reset role;
select pg_temp.ok((select v from t where k='e5')='REVISION_CONFLICT', '5. aprovação com revisão errada é recusada (REVISION_CONFLICT)');
select pg_temp.ok(not exists(select 1 from public.app_state a, jsonb_array_elements(a.data->'sales') v where v->>'externalId'='cccc1111-1111-4111-8111-111111111111'),
 '5. nenhuma venda é gravada quando a aprovação falha');
select pg_temp.ok((select status from public.daf_crm_order_requests where crm_request_id='crm-1')='pending', '5. pedido continua pendente quando a gravação falha');
set role authenticated; set request.jwt.claim.sub='aaaaaaaa-0000-4000-8000-000000000001';
do $$
declare s jsonb := public.daf_read_app_state(); d jsonb := s->'data'; sale jsonb; r jsonb; req uuid;
begin
 select v::uuid into req from t where k='req1';
 sale := jsonb_build_object('id',101,'externalId','cccc1111-1111-4111-8111-111111111111','date','2026-12-01','clientId',10,
  'items',jsonb_build_array(jsonb_build_object('productId',1,'ml',5,'isApc',false,'unitCost',17.44,'bottleNumber',4,'unitPrice',89.9)),
  'total',85.41,'paid',0,'payment','Pix','prepared',false,'sent',false,'status','active','channel','direct',
  'discount',jsonb_build_object('percent',5,'reason','feedback'),'crmRequestId','crm-1');
 d := jsonb_set(d,'{sales}',(d->'sales')||jsonb_build_array(sale));
 d := jsonb_set(d,'{products}',(select jsonb_agg(case when p->>'id'='1' then jsonb_set(p,'{stock}','46') else p end) from jsonb_array_elements(d->'products') p));
 r := public.daf_crm_approve_order(req, s->>'revision', d, 'cccc1111-1111-4111-8111-111111111111');
 insert into t values ('approve', r::text);
end$$;
reset role;
select pg_temp.ok((select status='approved' and sale_external_id='cccc1111-1111-4111-8111-111111111111' and decided_by='aaaaaaaa-0000-4000-8000-000000000001'
 from public.daf_crm_order_requests where crm_request_id='crm-1'), '5. aprovar marca o pedido como approved com o externalId da venda');
select pg_temp.ok((select (p->>'stock')::numeric=46 from public.app_state a, jsonb_array_elements(a.data->'products') p
 where a.user_id='aaaaaaaa-0000-4000-8000-000000000001' and p->>'id'='1'), '5. o stock do produto baixou na gravação da venda');
select pg_temp.ok((select (p->>'stock')::numeric=46 from public.app_state a, jsonb_array_elements(a.data->'products') p
 where a.user_id='bbbbbbbb-0000-4000-8000-000000000002' and p->>'id'='1')
 and (select (p->>'stock')::numeric=46 from public.management_state m, jsonb_array_elements(m.data->'products') p where m.id=1 and p->>'id'='1'),
 '5. a venda aprovada chega ao estado compartilhado (outro sócio e management_state)');
select pg_temp.ok((select count(*) from public.app_state a, jsonb_array_elements(a.data->'sales') v
 where a.user_id='aaaaaaaa-0000-4000-8000-000000000001' and v->>'externalId'='cccc1111-1111-4111-8111-111111111111')=1, '5. a venda existe com os itens do pedido');
select pg_temp.ok(not exists(select 1 from private.daf_crm_reserved_ml() where product_external_id='11111111-1111-4111-8111-111111111111'), '5. a reserva do pedido aprovado foi zerada');
set role authenticated; set request.jwt.claim.sub='aaaaaaaa-0000-4000-8000-000000000001';
insert into t select 'e5b', pg_temp.err(format('select public.daf_crm_approve_order(%L,%L,%L,%L)',
 (select v from t where k='req1'), (public.daf_read_app_state())->>'revision',
 (public.daf_read_app_state())->'data', 'dddd1111-1111-4111-8111-111111111111'));
reset role;
select pg_temp.ok((select v from t where k='e5b') like 'ORDER_NOT_PENDING%', '5. pedido já aprovado não é aprovado de novo');

-- 6) Recusar, cancelar ou vencer devolve a reserva e o feed mostra o novo status.
set role anon;
select public.daf_crm_submit_order((select v from t where k='write'),
 '{"crmRequestId":"crm-rej","client":{"name":"Novo Cliente","phone":"31988887777","cpf":"987.654.321-00","cep":"30100-000","address":"Rua A","number":"10","district":"Centro","city":"Belo Horizonte","state":"MG","leadSource":"Grupo 2"},
   "items":[{"productExternalId":"22222222-2222-4222-8222-222222222222","ml":4,"isApc":true,"unitPrice":200}],"total":200,"payment":"Pix"}') is not null;
select public.daf_crm_submit_order((select v from t where k='write'),
 '{"crmRequestId":"crm-can","client":{"externalId":"aaaa1111-1111-4111-8111-111111111111"},"items":[{"productExternalId":"22222222-2222-4222-8222-222222222222","ml":3,"unitPrice":30}],"total":30}') is not null;
select public.daf_crm_submit_order((select v from t where k='write'),
 '{"crmRequestId":"crm-exp","client":{"externalId":"aaaa1111-1111-4111-8111-111111111111"},"items":[{"productExternalId":"22222222-2222-4222-8222-222222222222","ml":2,"unitPrice":20}],"total":20}') is not null;
-- Supremacy (10 ml): 4 + 3 + 2 reservados → sobra 1.
insert into t select 'e6full', pg_temp.err_detail(format('select public.daf_crm_submit_order(%L,%L)',(select v from t where k='write'),
 '{"crmRequestId":"crm-full","client":{"externalId":"aaaa1111-1111-4111-8111-111111111111"},"items":[{"productExternalId":"22222222-2222-4222-8222-222222222222","ml":2,"unitPrice":20}],"total":20}'));
insert into t select 'feed6a', public.daf_crm_feed((select v from t where k='read'),'daf-crm-feed-v2')::text;
reset role;
select pg_temp.ok((select v from t where k='e6full') like 'INSUFFICIENT_STOCK%"availableMl": 1%', '6. pedidos pendentes reservam estoque para os próximos envios');
-- Recusar (administrador B).
insert into t select 'reqrej', id::text from public.daf_crm_order_requests where crm_request_id='crm-rej';
insert into t select 'reqexp', id::text from public.daf_crm_order_requests where crm_request_id='crm-exp';
set role authenticated; set request.jwt.claim.sub='bbbbbbbb-0000-4000-8000-000000000002';
insert into t select 'e6r', pg_temp.err(format('select public.daf_crm_reject_order(%L,%L)',(select v::uuid from t where k='reqrej'),''));
select public.daf_crm_reject_order((select v::uuid from t where k='reqrej'),'sem estoque no frasco atual') is not null;
reset role;
select pg_temp.ok((select v from t where k='e6r') like 'INVALID_REQUEST%', '6. recusar exige motivo');
select pg_temp.ok((select status='rejected' and reject_reason='sem estoque no frasco atual' and decided_by='bbbbbbbb-0000-4000-8000-000000000002'
 from public.daf_crm_order_requests where crm_request_id='crm-rej'), '6. recusar marca rejected com o motivo');
-- Cancelar (CRM).
set role anon;
insert into t select 'c6', public.daf_crm_cancel_order((select v from t where k='write'),'crm-can')::text;
insert into t select 'c6again', public.daf_crm_cancel_order((select v from t where k='write'),'crm-1')::text;
reset role;
select pg_temp.ok((select v::jsonb->>'status' from t where k='c6')='cancelled', '6. cancelar marca cancelled');
select pg_temp.ok((select v::jsonb->>'status' from t where k='c6again')='approved', '6. cancelar pedido já decidido não muda nada');
-- Vencer: simula 73 h depois.
update public.daf_crm_order_requests set created_at=created_at-interval '73 hours', expires_at=expires_at-interval '73 hours' where crm_request_id='crm-exp';
set role anon;
insert into t select 'feed6b', public.daf_crm_sync_feed((select v from t where k='read'),'daf-crm-feed-v2',
 (select v::jsonb->'meta'->>'revision' from t where k='feed6a'),(select v::jsonb->'meta'->>'stateVersion' from t where k='feed6a'))::text;
reset role;
select pg_temp.ok((select (v::jsonb->>'changed')::boolean from t where k='feed6b'), '6. feed muda (changed:true) depois de recusa, cancelamento e vencimento');
select pg_temp.ok((select jsonb_object_agg(o->>'crmRequestId',o->>'status') from t, jsonb_array_elements(v::jsonb->'data'->'orderRequests') o where k='feed6b')
 @> '{"crm-1":"approved","crm-rej":"rejected","crm-can":"cancelled","crm-exp":"expired"}', '6. feed mostra approved, rejected, cancelled e expired');
select pg_temp.ok((select (p->>'reservedMl')::numeric=0 and (p->>'availableMl')::numeric=10 from t, jsonb_array_elements(v::jsonb->'data'->'products') p
 where k='feed6b' and p->>'id'='2'), '6. recusar, cancelar e vencer devolvem a reserva (Supremacy volta a 10 ml)');
set role authenticated; set request.jwt.claim.sub='aaaaaaaa-0000-4000-8000-000000000001';
insert into t select 'e6exp', pg_temp.err_detail(format('select public.daf_crm_reject_order(%L,%L)',(select v::uuid from t where k='reqexp'),'x'));
reset role;
select pg_temp.ok((select v from t where k='e6exp') like 'ORDER_NOT_PENDING%expired%', '6. pedido vencido não pode mais ser decidido');

-- 7) Produto inexistente, ml zero, APC em produto sem APC e outros formatos inválidos.
set role anon;
insert into t select 'e7a', pg_temp.err(format('select public.daf_crm_submit_order(%L,%L)',(select v from t where k='write'),
 '{"crmRequestId":"x1","client":{"externalId":"aaaa1111-1111-4111-8111-111111111111"},"items":[{"productExternalId":"99999999-9999-4999-8999-999999999999","ml":2,"unitPrice":1}],"total":1}'));
insert into t select 'e7b', pg_temp.err_detail(format('select public.daf_crm_submit_order(%L,%L)',(select v from t where k='write'),
 '{"crmRequestId":"x2","client":{"externalId":"aaaa1111-1111-4111-8111-111111111111"},"items":[{"productExternalId":"11111111-1111-4111-8111-111111111111","ml":0,"unitPrice":1}],"total":1}'));
insert into t select 'e7c', pg_temp.err(format('select public.daf_crm_submit_order(%L,%L)',(select v from t where k='write'),
 '{"crmRequestId":"x3","client":{"externalId":"aaaa1111-1111-4111-8111-111111111111"},"items":[{"productExternalId":"11111111-1111-4111-8111-111111111111","ml":30,"isApc":true,"unitPrice":1}],"total":1}'));
insert into t select 'e7d', pg_temp.err(format('select public.daf_crm_submit_order(%L,%L)',(select v from t where k='write'),
 '{"crmRequestId":"x4","client":{"externalId":"aaaa1111-1111-4111-8111-111111111111"},"items":[{"productExternalId":"11111111-1111-4111-8111-111111111111","ml":101,"unitPrice":1}],"total":1}'));
insert into t select 'e7e', pg_temp.err(format('select public.daf_crm_submit_order(%L,%L)',(select v from t where k='write'),
 jsonb_build_object('crmRequestId','x5','client',jsonb_build_object('externalId','aaaa1111-1111-4111-8111-111111111111'),'total',1,
  'items',(select jsonb_agg(jsonb_build_object('productExternalId','11111111-1111-4111-8111-111111111111','ml',1,'unitPrice',1)) from generate_series(1,21)))));
insert into t select 'e7f', pg_temp.err(format('select public.daf_crm_submit_order(%L,%L)',(select v from t where k='write'),
 jsonb_build_object('crmRequestId','x6','client',jsonb_build_object('externalId','aaaa1111-1111-4111-8111-111111111111'),'total',1,'notes',repeat('a',501),
  'items',jsonb_build_array(jsonb_build_object('productExternalId','11111111-1111-4111-8111-111111111111','ml',1,'unitPrice',1)))));
insert into t select 'e7g', pg_temp.err_detail(format('select public.daf_crm_submit_order(%L,%L)',(select v from t where k='write'),
 jsonb_build_object('crmRequestId','x7','client',jsonb_build_object('name','A','address',repeat('a',400),'complement',repeat('b',400),'city',repeat('c',190),'district',repeat('d',190)),'total',1,
  'items',(select jsonb_agg(jsonb_build_object('productExternalId','11111111-1111-4111-8111-111111111111','ml',1,'unitPrice',1,'isApc',false)) from generate_series(1,20)))
  ||jsonb_build_object('notes',repeat('n',500),'shipping',jsonb_build_object('address',repeat('s',500)),'discount',jsonb_build_object('reason',repeat('r',500)))
  ||jsonb_build_object('payment',repeat('p',60))||jsonb_build_object('padding',repeat('x',14000))));
insert into t select 'e7h', pg_temp.err(format('select public.daf_crm_submit_order(%L,%L)',(select v from t where k='write'),
 '{"crmRequestId":"x8","client":{"externalId":"eeee1111-1111-4111-8111-111111111111"},"items":[{"productExternalId":"11111111-1111-4111-8111-111111111111","ml":2,"unitPrice":1}],"total":1}'));
insert into t select 'e7i', pg_temp.err_detail(format('select public.daf_crm_submit_order(%L,%L)',(select v from t where k='write'),
 '{"crmRequestId":"x9","client":{"phone":"31"},"items":[{"productExternalId":"11111111-1111-4111-8111-111111111111","ml":2,"unitPrice":1}],"total":1}'));
insert into t select 'e7j', pg_temp.err_detail(format('select public.daf_crm_submit_order(%L,%L)',(select v from t where k='write'),
 '{"crmRequestId":"x10","client":{"externalId":"aaaa1111-1111-4111-8111-111111111111"},"items":[{"productExternalId":"11111111-1111-4111-8111-111111111111","ml":2,"unitPrice":1}],"total":1,"cost":5}'));
insert into t select 'e7k', pg_temp.err_detail(format('select public.daf_crm_submit_order(%L,%L)',(select v from t where k='write'),
 '{"crmRequestId":"x11","client":{"externalId":"aaaa1111-1111-4111-8111-111111111111"},"items":[{"productExternalId":"22222222-2222-4222-8222-222222222222","ml":2,"isApc":true,"unitPrice":1},{"productExternalId":"22222222-2222-4222-8222-222222222222","ml":2,"isApc":true,"unitPrice":1}],"total":1}'));
reset role;
select pg_temp.ok((select v from t where k='e7a')='UNKNOWN_PRODUCT', '7. produto inexistente: UNKNOWN_PRODUCT');
select pg_temp.ok((select v from t where k='e7b') like 'INVALID_REQUEST%items[1].ml%', '7. ml zero: INVALID_REQUEST com o campo');
select pg_temp.ok((select v from t where k='e7c')='APC_UNAVAILABLE', '7. APC em produto sem APC: APC_UNAVAILABLE');
select pg_temp.ok((select v from t where k='e7d')='INVALID_REQUEST', '7. ml acima de 100 é recusado');
select pg_temp.ok((select v from t where k='e7e')='INVALID_REQUEST', '7. mais de 20 itens é recusado');
select pg_temp.ok((select v from t where k='e7f')='INVALID_REQUEST', '7. texto livre acima de 500 caracteres é recusado');
select pg_temp.ok((select v from t where k='e7g') like 'INVALID_REQUEST%"field": "request"%', '7. corpo acima de 16 KB é recusado (antes de qualquer outra checagem)');
select pg_temp.ok((select v from t where k='e7h')='UNKNOWN_CLIENT', '7. cliente inexistente: UNKNOWN_CLIENT');
select pg_temp.ok((select v from t where k='e7i') like 'INVALID_REQUEST%client.name%', '7. cliente novo sem nome é recusado');
select pg_temp.ok((select v from t where k='e7j') like 'INVALID_REQUEST%cost%', '7. campo desconhecido é recusado');
select pg_temp.ok((select v from t where k='e7k') like 'DUPLICATE_APC%', '7. dois APCs do mesmo perfume no mesmo pedido são recusados');
select pg_temp.ok(not exists(select 1 from public.daf_crm_order_requests where crm_request_id like 'x%'), '7. nada é gravado nos pedidos inválidos');
select pg_temp.ok((select string_agg(v,' ') from t where k like 'e%') not like '%Cliente Teste%'
 and (select string_agg(v,' ') from t where k like 'e%') not like '%987.654.321%', 'mensagens de erro não trazem dados de clientes');

-- 8) A chave de leitura não envia pedidos; a chave de escrita não lê o app_state.
set role anon;
insert into t select 'e8a', pg_temp.err(format('select public.daf_crm_submit_order(%L,%L)',(select v from t where k='read'),
 '{"crmRequestId":"y1","client":{"externalId":"aaaa1111-1111-4111-8111-111111111111"},"items":[{"productExternalId":"11111111-1111-4111-8111-111111111111","ml":2,"unitPrice":1}],"total":1}'));
insert into t select 'e8b', pg_temp.err(format('select public.daf_crm_feed(%L,%L)',(select v from t where k='write'),'daf-crm-feed-v2'));
insert into t select 'e8c', pg_temp.err('select data from public.app_state');
insert into t select 'e8d', pg_temp.err('select * from public.daf_crm_order_requests');
insert into t select 'e8e', pg_temp.err('select * from public.daf_crm_order_tokens');
insert into t select 'e8f', pg_temp.err('select public.daf_crm_list_order_requests()');
insert into t select 'e8g', pg_temp.err('select public.daf_read_app_state()');
reset role;
set role authenticated; set request.jwt.claim.sub='cccccccc-0000-4000-8000-000000000003';
insert into t select 'e8h', pg_temp.err('select public.daf_crm_list_order_requests()');
insert into t select 'e8i', pg_temp.err('select * from public.daf_crm_order_requests');
insert into t select 'e8j', pg_temp.err('select public.daf_crm_issue_order_token()');
reset role;
select pg_temp.ok((select v from t where k='e8a')='INVALID_ORDER_CAPABILITY', '8. a chave de leitura não consegue enviar pedidos');
select pg_temp.ok((select v from t where k='e8b')='Invalid read capability', '8. a chave de escrita não consegue ler o feed');
select pg_temp.ok((select v from t where k='e8c') like 'permission denied%', '8. visitante não lê o app_state');
select pg_temp.ok((select v from t where k='e8d') like 'permission denied%' and (select v from t where k='e8e') like 'permission denied%', '8. tabelas novas sem acesso direto (anon)');
select pg_temp.ok((select v from t where k='e8f') like 'permission denied%' and (select v from t where k='e8g') like 'permission denied%', '8. visitante não chama funções do Dashboard');
select pg_temp.ok((select v from t where k='e8h')='Management admin required' and (select v from t where k='e8i') like 'permission denied%'
 and (select v from t where k='e8j')='Management admin required', '8. usuário que não é administrador não lista, não lê a tabela e não cria chave');

-- Limite de ritmo: 30 pendentes ao mesmo tempo, 60 envios por hora.
insert into public.daf_crm_order_requests(owner_id,crm_request_id,client,items,total,expires_at)
 select 'aaaaaaaa-0000-4000-8000-000000000001','load-'||g,'{}','[]',0,now()+interval '72 hours' from generate_series(1,30) g;
set role anon;
insert into t select 'e9a', pg_temp.err(format('select public.daf_crm_submit_order(%L,%L)',(select v from t where k='write'),
 '{"crmRequestId":"z1","client":{"externalId":"aaaa1111-1111-4111-8111-111111111111"},"items":[{"productExternalId":"11111111-1111-4111-8111-111111111111","ml":2,"unitPrice":1}],"total":1}'));
reset role;
update public.daf_crm_order_requests set status='cancelled' where crm_request_id like 'load-%';
insert into public.daf_crm_order_requests(owner_id,crm_request_id,client,items,total,expires_at,status)
 select 'aaaaaaaa-0000-4000-8000-000000000001','hour-'||g,'{}','[]',0,now()+interval '72 hours','cancelled' from generate_series(1,30) g;
set role anon;
insert into t select 'e9b', pg_temp.err(format('select public.daf_crm_submit_order(%L,%L)',(select v from t where k='write'),
 '{"crmRequestId":"z2","client":{"externalId":"aaaa1111-1111-4111-8111-111111111111"},"items":[{"productExternalId":"11111111-1111-4111-8111-111111111111","ml":2,"unitPrice":1}],"total":1}'));
reset role;
select pg_temp.ok((select v from t where k='e9a')='RATE_LIMITED', 'limite: 30 pedidos pendentes ao mesmo tempo');
select pg_temp.ok((select v from t where k='e9b')='RATE_LIMITED', 'limite: 60 envios por hora');
delete from public.daf_crm_order_requests where crm_request_id like 'load-%' or crm_request_id like 'hour-%';

-- Lista do Dashboard (administrador) traz o cliente novo completo e o reservado por produto.
set role authenticated; set request.jwt.claim.sub='aaaaaaaa-0000-4000-8000-000000000001';
insert into t select 'list', public.daf_crm_list_order_requests()::text;
reset role;
select pg_temp.ok((select r->'client'->>'cpf'='987.654.321-00' from t, jsonb_array_elements(v::jsonb->'requests') r where k='list' and r->>'crmRequestId'='crm-rej'),
 'lista do Dashboard traz os dados do cliente novo (CPF só para o administrador)');
select pg_temp.ok((select r->>'status' from t, jsonb_array_elements(v::jsonb->'requests') r where k='list' and r->>'crmRequestId'='crm-exp')='expired',
 'lista do Dashboard mostra o vencido como expired');

-- 9) Chave revogada para de funcionar na hora.
set role authenticated; set request.jwt.claim.sub='aaaaaaaa-0000-4000-8000-000000000001';
select public.daf_crm_revoke_order_token();
reset role;
set role anon;
insert into t select 'e10', pg_temp.err(format('select public.daf_crm_cancel_order(%L,%L)',(select v from t where k='write'),'crm-1'));
insert into t select 'feed10', public.daf_crm_feed((select v from t where k='read'),'daf-crm-feed-v2')::text;
reset role;
select pg_temp.ok((select v from t where k='e10')='INVALID_ORDER_CAPABILITY', '9. chave de escrita revogada para de funcionar na hora');
select pg_temp.ok((select v::jsonb->>'format' from t where k='feed10')='daf-crm-feed-v2', '9. revogar a chave de escrita não afeta a chave de leitura');

\echo 'crm_orders_tests.sql: todos os testes passaram'
