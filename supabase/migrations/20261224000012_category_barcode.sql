-- Whether products in a category carry a shop barcode (UPC/EAN). Null = same as the parent category
-- (true at the top). Off hides the barcode box on the add form (cars are identified by their VIN).
alter table public.category add column uses_barcode boolean;

comment on column public.category.uses_barcode is
  'Products carry a shop barcode (UPC/EAN): shows the barcode box. Null = inherit from the parent (true at the top).';

update public.category set uses_barcode = false where key = 'vehicles.cars' and uses_barcode is null;
