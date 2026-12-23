-- "Where do I find this?" guide for a field: shown behind an (i) next to the field in the app.
alter table public.attribute_definition add column find_guide jsonb;

comment on column public.attribute_definition.find_guide is
  'Translated text: where to find this value on the product and what it looks like (shown behind an info icon).';
