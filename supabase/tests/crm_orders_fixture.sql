-- Dados de teste: 2 administradores (A dono das chaves, B outro sócio) e 1 usuário comum (C).
insert into auth.users values
 ('aaaaaaaa-0000-4000-8000-000000000001'),('bbbbbbbb-0000-4000-8000-000000000002'),('cccccccc-0000-4000-8000-000000000003');
insert into public.user_roles values
 ('aaaaaaaa-0000-4000-8000-000000000001','admin'),('bbbbbbbb-0000-4000-8000-000000000002','admin'),
 ('cccccccc-0000-4000-8000-000000000003','user');
create temp table fixture(d jsonb);
insert into fixture values ($j${
 "products":[
  {"id":1,"externalId":"11111111-1111-4111-8111-111111111111","legacyIds":[1],"brand":"Creed","name":"Himalaya","category":"Nicho","gender":"Masculino","stock":51,"cost":17.44,"apc":0,"bottleNumber":4,
   "bottleHistory":[{"number":4,"ml":100}],"bottlePrices":{"4":{"decants":{"2":39.9,"5":89.9},"apc":299.9,"apcMl":30}}},
  {"id":2,"externalId":"22222222-2222-4222-8222-222222222222","legacyIds":[2],"brand":"Afnan","name":"Supremacy","category":"Árabe","gender":"Masculino","stock":10,"cost":6,"apc":1,"bottleNumber":2,"bottleHistory":[{"number":2,"ml":100}]},
  {"id":3,"externalId":"33333333-3333-4333-8333-333333333333","legacyIds":[3],"brand":"Lattafa","name":"Asad","category":"Árabe","gender":"Masculino","stock":0,"cost":3,"apc":0,"bottleNumber":1}
 ],
 "clients":[{"id":10,"externalId":"aaaa1111-1111-4111-8111-111111111111","legacyIds":[10],"name":"Cliente Teste","phone":"31999990000","cpf":"123.456.789-00","cep":"30000-000","date":"2026-11-01","addresses":[]}],
 "sales":[{"id":100,"externalId":"bbbb1111-1111-4111-8111-111111111111","legacyIds":[100],"date":"2026-11-20","clientId":10,"items":[{"productId":1,"ml":5,"isApc":false}],"total":89.9,"paid":89.9,"payment":"Pix","prepared":true,"sent":true,"status":"active","channel":"direct","shippingMethod":"Correios PAC","mandaBem":{"tracking":"QX123456789BR"}}],
 "suppliers":[],"purchases":[],"supplies":[],"brands":[]
}$j$);
begin;
select private.daf_enter_shared_write();
update public.management_state set data=(select d from fixture) where id=1;
select private.daf_leave_shared_write();
commit;
insert into public.app_state(user_id,data) select u, (select d from fixture) from (values
 ('aaaaaaaa-0000-4000-8000-000000000001'::uuid),('bbbbbbbb-0000-4000-8000-000000000002'::uuid)) v(u);
