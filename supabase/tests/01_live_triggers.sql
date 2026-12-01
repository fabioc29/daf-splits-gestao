-- Gatilhos que existem no banco real (criados fora das migrations do repositório).
create trigger propagate_shared after insert or update on public.app_state for each row execute function private.propagate_shared_app_state();
create trigger sync_catalog after update on public.management_state for each row execute function private.sync_catalog_after_management_state();
