-- Fit each category's form to what its products are (owner review 2026-12-24).

-- How the product's brand and name are asked for per category, or built from fields (cars).
alter table public.category add column product_identity jsonb;

-- Vehicle make: free text (filled from the VIN). A five-make list sent every other make to "Other",
-- which can never be looked up for recalls. Stored values ("honda") still match ("HONDA" either way).
update public.attribute_definition set data_type = 'text', picklist_id = null where key = 'vehicle_make';
update public.picklist set is_active = false where key = 'vehicle_make';

-- Cars: make, model and year are what NHTSA recalls are looked up by, so they are required; the VIN
-- is optional (it fills them in, and narrows recalls to the exact vehicle).
update public.category_attribute ca set is_required = (a.key <> 'vin')
  from public.attribute_definition a, public.category c
 where ca.attribute_id = a.id and ca.category_id = c.id and c.key = 'vehicles.cars'
   and a.key in ('vin', 'vehicle_make', 'vehicle_model', 'model_year');

-- Decoding a VIN is free for everyone (a safety lookup, not a premium extra).
update public.app_setting s set value = jsonb_set(s.value, '{providers}', (
    select jsonb_agg(case when e ->> 'key' = 'nhtsa.vpic' and not e ? 'free' then e || '{"free":true}' else e end)
      from jsonb_array_elements(s.value -> 'providers') e))
 where key = 'catalog.lookup' and jsonb_typeof(s.value -> 'providers') = 'array';
