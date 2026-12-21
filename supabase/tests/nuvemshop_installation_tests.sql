-- Run after the Nuvemshop installation migration, on disposable data.
begin;

do $$
declare
  read_rpc text := 'public.daf_get_nuvemshop_installation(bigint,text)';
  write_rpc text := 'public.daf_save_nuvemshop_installation(bigint,bigint,text,text[],text)';
  cipher text := repeat('a', 48);
  original_domain text := 'dafsplits2.lojavirtualnuvem.com.br';
begin
  if has_function_privilege('anon', read_rpc, 'execute')
     or has_function_privilege('authenticated', read_rpc, 'execute')
     or has_function_privilege('anon', write_rpc, 'execute')
     or has_function_privilege('authenticated', write_rpc, 'execute')
     or not has_function_privilege('service_role', read_rpc, 'execute')
     or not has_function_privilege('service_role', write_rpc, 'execute') then
    raise exception 'Unexpected installation RPC permissions';
  end if;
  if public.daf_get_nuvemshop_installation(100, original_domain) is not null then
    raise exception 'An unknown installation should return null';
  end if;
  perform public.daf_save_nuvemshop_installation(100, 200, original_domain, array['read_orders','write_products'], cipher);
  if public.daf_get_nuvemshop_installation(100, original_domain) is distinct from
    jsonb_build_object('storeId','200','tokenCiphertext',cipher) then
    raise exception 'The installation was not persisted';
  end if;
  if public.daf_get_nuvemshop_installation(101, original_domain) is not null
     or public.daf_get_nuvemshop_installation(100, 'other.lojavirtualnuvem.com.br') is not null then
    raise exception 'An installation was exposed in the wrong namespace';
  end if;
end;
$$;
rollback;
