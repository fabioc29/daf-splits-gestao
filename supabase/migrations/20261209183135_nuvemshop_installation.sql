create table private.daf_nuvemshop_installations (
  app_id bigint not null check (app_id > 0),
  store_id bigint not null check (store_id > 0),
  original_domain text not null check (original_domain ~ '^[a-z0-9-]+[.]lojavirtualnuvem[.]com[.]br$'),
  scopes text[] not null check (scopes @> array['read_orders', 'write_products']::text[]
    and scopes <@ array['read_orders', 'read_products', 'write_products']::text[]),
  token_ciphertext text not null check (length(token_ciphertext) between 39 and 3000
    and token_ciphertext ~ '^[a-zA-Z0-9_-]+$'),
  updated_at timestamptz not null default now(),
  primary key (app_id, original_domain)
);

alter table private.daf_nuvemshop_installations enable row level security;
revoke all on private.daf_nuvemshop_installations from public, anon, authenticated, service_role;

create function public.daf_get_nuvemshop_installation(p_app_id bigint, p_domain text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('storeId', store_id::text, 'tokenCiphertext', token_ciphertext)
  from private.daf_nuvemshop_installations
  where app_id = p_app_id and original_domain = p_domain;
$$;

create function public.daf_save_nuvemshop_installation(p_app_id bigint, p_store_id bigint,
  p_domain text, p_scopes text[], p_token_ciphertext text)
returns boolean language sql security definer set search_path = '' as $$
  insert into private.daf_nuvemshop_installations (app_id, store_id, original_domain, scopes, token_ciphertext)
  values (p_app_id, p_store_id, p_domain, p_scopes, p_token_ciphertext)
  on conflict (app_id, original_domain) do update
    set store_id = excluded.store_id, scopes = excluded.scopes,
      token_ciphertext = excluded.token_ciphertext, updated_at = clock_timestamp()
  returning true;
$$;

revoke all on function public.daf_get_nuvemshop_installation(bigint, text),
  public.daf_save_nuvemshop_installation(bigint, bigint, text, text[], text) from public, anon, authenticated;
grant execute on function public.daf_get_nuvemshop_installation(bigint, text),
  public.daf_save_nuvemshop_installation(bigint, bigint, text, text[], text) to service_role;
notify pgrst, 'reload schema';
