-- Catalogue clean-up: who changed or merged a product is audited; candidates keep their history.
create trigger audit_catalog_product after update or delete on public.catalog_product
  for each row execute function public.audit_row_change();
create trigger audit_product_identifier after update or delete on public.product_identifier
  for each row execute function public.audit_row_change();
create trigger audit_duplicate_candidate after update or delete on public.duplicate_candidate
  for each row execute function public.audit_row_change();

create index duplicate_candidate_open_idx on public.duplicate_candidate (created_at) where status = 'open';
create index catalog_product_merged_idx on public.catalog_product (merged_into_id) where merged_into_id is not null;

-- Never used; outside lookups are cached in product_lookup (Phase 3.2).
drop table if exists public.external_lookup_cache;
