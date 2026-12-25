-- MERA starting configuration (US first; other countries present but disabled).
-- Idempotent: safe to run more than once. Every value here is editable in the admin console.

set local app.actor_type = 'system';

-- Countries -----------------------------------------------------------------
insert into public.country_config (code, name, is_enabled, languages, default_language, default_time_zone, date_format, currency, sms_available)
values
  ('US', '{"en":"United States"}', true,  '{en,es}', 'en', 'America/New_York', 'MM/DD/YYYY', 'USD', true),
  ('CA', '{"en":"Canada"}',        false, '{en,fr}', 'en', 'America/Toronto',  'YYYY-MM-DD', 'CAD', false),
  ('GB', '{"en":"United Kingdom"}',false, '{en}',    'en', 'Europe/London',    'DD/MM/YYYY', 'GBP', false),
  ('AU', '{"en":"Australia"}',     false, '{en}',    'en', 'Australia/Sydney', 'DD/MM/YYYY', 'AUD', false),
  ('NZ', '{"en":"New Zealand"}',   false, '{en}',    'en', 'Pacific/Auckland', 'DD/MM/YYYY', 'NZD', false),
  ('IN', '{"en":"India"}',         false, '{en}',    'en', 'Asia/Kolkata',     'DD/MM/YYYY', 'INR', false)
on conflict (code) do nothing;

-- Picklists -----------------------------------------------------------------
insert into public.picklist (key, name) values
  ('storage_location', '{"en":"Storage location"}'),
  ('dosage_form',      '{"en":"Dosage form"}')
on conflict (key) do nothing;

insert into public.picklist_value (picklist_id, key, label, sort_order)
select p.id, v.key, v.label::jsonb, v.sort_order
from public.picklist p
join (values
  ('storage_location', 'fridge',   '{"en":"Fridge"}', 1),
  ('storage_location', 'freezer',  '{"en":"Freezer"}', 2),
  ('storage_location', 'pantry',   '{"en":"Pantry"}', 3),
  ('storage_location', 'cabinet',  '{"en":"Medicine cabinet"}', 4),
  ('storage_location', 'garage',   '{"en":"Garage"}', 5),
  ('storage_location', 'other',    '{"en":"Other"}', 99),
  ('dosage_form', 'tablet',  '{"en":"Tablet"}', 1),
  ('dosage_form', 'capsule', '{"en":"Capsule"}', 2),
  ('dosage_form', 'liquid',  '{"en":"Liquid"}', 3),
  ('dosage_form', 'cream',   '{"en":"Cream / ointment"}', 4),
  ('dosage_form', 'other',   '{"en":"Other"}', 99)
) as v(picklist_key, key, label, sort_order) on v.picklist_key = p.key
on conflict (picklist_id, key) do nothing;

-- Categories (tree) -----------------------------------------------------------
insert into public.category (key, name, icon, sort_order, expiry_date_types, default_reminder_offsets, typical_shelf_life_days, opened_shelf_life_days)
values
  ('food',         '{"en":"Food"}',              'food',        1, '{expiry,best_before,opened_shelf_life}', '{"expiry":[3,1,0],"best_before":[3,1]}', null, null),
  ('medicine',     '{"en":"Medicine"}',          'medicine',    2, '{expiry,opened_shelf_life}', '{"expiry":[30,7,1,0]}', null, null),
  ('supplements',  '{"en":"Supplements"}',       'supplement',  3, '{expiry,best_before}', '{"expiry":[30,7,1]}', 730, null),
  ('baby',         '{"en":"Baby products"}',     'baby',        4, '{expiry,opened_shelf_life}', '{"expiry":[7,1,0]}', null, null),
  ('cosmetics',    '{"en":"Cosmetics"}',         'cosmetics',   5, '{expiry,opened_shelf_life}', '{"expiry":[30,7]}', 1095, 365),
  ('pet',          '{"en":"Pet food"}',          'pet',         6, '{expiry,best_before}', '{"expiry":[7,1]}', null, null),
  ('electronics',  '{"en":"Electronics"}',       'electronics', 7, '{warranty_end}', '{"warranty_end":[30]}', null, null),
  ('appliances',   '{"en":"Appliances"}',        'appliance',   8, '{warranty_end,service_due}', '{"warranty_end":[30],"service_due":[14,0]}', null, null),
  ('vehicles',     '{"en":"Vehicles"}',          'vehicle',     9, '{service_due}', '{"service_due":[14,0]}', null, null),
  ('toys',         '{"en":"Toys"}',              'toy',        10, '{}', '{}', null, null),
  ('other',        '{"en":"Other"}',             'other',      99, '{expiry}', '{"expiry":[7,1]}', null, null)
on conflict (key) do nothing;

insert into public.category (parent_id, key, name, icon, sort_order, expiry_date_types, default_reminder_offsets, typical_shelf_life_days, opened_shelf_life_days)
select p.id, c.key, c.name::jsonb, c.icon, c.sort_order, c.types::text[], c.offsets::jsonb, c.shelf, c.opened
from (values
  ('food', 'food.dairy',        '{"en":"Dairy"}',             'dairy',     1, '{expiry,best_before,opened_shelf_life}', '{"expiry":[3,1],"best_before":[3,1]}', 14, 7),
  ('food', 'food.packaged',     '{"en":"Packaged food"}',     'packaged',  2, '{expiry,best_before}', '{"expiry":[7,1],"best_before":[7,1]}', 365, null),
  ('food', 'food.produce',      '{"en":"Fresh produce"}',     'produce',   3, '{best_before}', '{"best_before":[1]}', 7, null),
  ('food', 'food.meat',         '{"en":"Meat and seafood"}',  'meat',      4, '{expiry}', '{"expiry":[2,1,0]}', 5, null),
  ('medicine', 'medicine.otc',  '{"en":"Over-the-counter"}',  'pill',      1, '{expiry,opened_shelf_life}', '{"expiry":[30,7,1,0]}', null, null),
  ('medicine', 'medicine.rx',   '{"en":"Prescription"}',      'rx',        2, '{expiry,opened_shelf_life}', '{"expiry":[30,7,1,0]}', null, null),
  ('baby', 'baby.formula',      '{"en":"Infant formula"}',    'bottle',    1, '{expiry,opened_shelf_life}', '{"expiry":[14,3,1,0]}', null, 30),
  ('baby', 'baby.food',         '{"en":"Baby food and snacks"}', 'baby_food', 2, '{expiry,best_before}', '{"expiry":[7,1],"best_before":[7,1]}', null, null),
  ('baby', 'baby.gear',         '{"en":"Baby gear (cribs, strollers, carriers)"}', 'stroller', 3, '{}', '{}', null, null),
  ('vehicles', 'vehicles.cars', '{"en":"Cars and trucks"}',   'car',       1, '{service_due}', '{"service_due":[14,0]}', null, null),
  ('vehicles', 'vehicles.car_seats', '{"en":"Car seats"}',    'car_seat',  2, '{expiry}', '{"expiry":[90,30,0]}', null, null),
  ('vehicles', 'vehicles.tires','{"en":"Tires"}',             'tire',      3, '{}', '{}', null, null)
) as c(parent_key, key, name, icon, sort_order, types, offsets, shelf, opened)
join public.category p on p.key = c.parent_key
on conflict (key) do nothing;

-- Attribute definitions ---------------------------------------------------------
-- System fields map to core user_item columns; the rest live in user_item.attributes.
insert into public.attribute_definition (key, label, help_text, data_type, units, picklist_id, is_matching_key, matching_identifier_type, storage_column, is_system)
select a.key, a.label::jsonb, a.help::jsonb, a.data_type, a.units::text[],
       (select id from public.picklist where key = a.picklist_key), a.is_matching, a.ident_type, a.storage_column, a.is_system
from (values
  ('quantity',          '{"en":"Quantity"}',            null,                                              'number',  null, null, false, null,     'quantity',          true),
  ('lot_number',        '{"en":"Lot / batch number"}',  '{"en":"Printed near the expiry date"}',           'text',    null, null, true,  'LOT',    'lot',               true),
  ('serial_number',     '{"en":"Serial number"}',       null,                                              'text',    null, null, true,  'SERIAL', 'serial',            true),
  ('purchase_date',     '{"en":"Purchase date"}',       null,                                              'date',    null, null, false, null,     'purchase_date',     true),
  ('expiry_date',       '{"en":"Expiry / use-by date"}',null,                                              'date',    null, null, true,  'EXPIRY', 'expiry_date',       true),
  ('best_before_date',  '{"en":"Best-before date"}',    null,                                              'date',    null, null, true,  'BEST_BEFORE', 'best_before_date', true),
  ('opened_date',       '{"en":"Opened on"}',           null,                                              'date',    null, null, false, null,     'opened_date',       true),
  ('warranty_end_date', '{"en":"Warranty ends"}',       null,                                              'date',    null, null, false, null,     'warranty_end_date', true),
  ('service_due_date',  '{"en":"Service / replace by"}',null,                                              'date',    null, null, false, null,     'service_due_date',  true),
  ('store',             '{"en":"Store"}',               null,                                              'text',    null, null, false, null,     'store',             true),
  ('price',             '{"en":"Price"}',               null,                                              'decimal_unit', '{USD}', null, false, null, 'price_amount',  true),
  ('storage_location',  '{"en":"Storage location"}',    null,                                              'picklist',null, 'storage_location', false, null, 'location', true),
  ('model_number',      '{"en":"Model number"}',        '{"en":"Usually on a label on the back or base"}', 'text',    null, null, true,  'MODEL',  null, false),
  ('vin',               '{"en":"VIN"}',                 '{"en":"17 characters, on the dashboard or door"}','text',    null, null, true,  'VIN',    null, false),
  ('vehicle_make',      '{"en":"Make"}',                null,                                              'text',    null, null,           false, null, null, false),
  ('vehicle_model',     '{"en":"Model"}',               null,                                              'text',    null, null, false, null,     null, false),
  ('model_year',        '{"en":"Model year"}',          null,                                              'number',  null, null, true,  'MODEL_YEAR', null, false),
  ('manufacture_date',  '{"en":"Date of manufacture"}', null,                                              'date',    null, null, true,  'MANUFACTURED', null, false),
  ('ndc',               '{"en":"NDC"}',                 '{"en":"National Drug Code on the package"}',      'text',    null, null, true,  'NDC',    null, false),
  ('dosage_form',       '{"en":"Form"}',                null,                                              'picklist',null, 'dosage_form', false, null, null, false),
  ('net_content',       '{"en":"Size"}',                null,                                              'decimal_unit', '{g,kg,oz,lb,ml,l,fl_oz}', null, false, null, null, false),
  ('notes',             '{"en":"Notes"}',               null,                                              'long_text', null, null, false, null,   null, false),
  ('product_photo',     '{"en":"Photo"}',               null,                                              'photo',   null, null, false, null,     null, false)
) as a(key, label, help, data_type, units, picklist_key, is_matching, ident_type, storage_column, is_system)
on conflict (key) do nothing;

-- Category ↔ attribute assignments (children inherit from parents) --------------
insert into public.category_attribute (category_id, attribute_id, section, display_order, is_required, show_in_list, visibility_rule)
select c.id, a.id, x.section, x.ord, x.req, x.list, x.vis::jsonb
from (values
  -- shared on every root category
  ('*', 'quantity',         'purchase', 10, false, false, null),
  ('*', 'purchase_date',    'purchase', 20, false, false, null),
  ('*', 'store',            'purchase', 30, false, false, null),
  ('*', 'price',            'purchase', 40, false, false, null),
  ('*', 'product_photo',    'details',  90, false, false, null),
  ('*', 'notes',            'details',  99, false, false, null),
  -- food
  ('food', 'lot_number',       'identity', 10, false, false, null),
  ('food', 'expiry_date',      'dates',    10, false, true,  null),
  ('food', 'best_before_date', 'dates',    20, false, true,  null),
  ('food', 'opened_date',      'dates',    30, false, false, null),
  ('food', 'storage_location', 'details',  10, false, true,  null),
  ('food', 'net_content',      'details',  20, false, false, null),
  -- medicine
  ('medicine', 'ndc',         'identity', 5,  false, false, null),
  ('medicine', 'lot_number',  'identity', 10, false, false, null),
  ('medicine', 'expiry_date', 'dates',    10, true,  true,  null),
  ('medicine', 'opened_date', 'dates',    20, false, false, null),
  ('medicine', 'dosage_form', 'details',  10, false, false, null),
  ('medicine', 'storage_location', 'details', 20, false, false, null),
  -- supplements
  ('supplements', 'lot_number',  'identity', 10, false, false, null),
  ('supplements', 'expiry_date', 'dates',    10, false, true,  null),
  ('supplements', 'best_before_date', 'dates', 20, false, false, null),
  -- baby
  ('baby', 'lot_number',  'identity', 10, false, false, null),
  ('baby', 'expiry_date', 'dates',    10, false, true,  null),
  ('baby', 'opened_date', 'dates',    20, false, false, null),
  -- cosmetics
  ('cosmetics', 'lot_number',  'identity', 10, false, false, null),
  ('cosmetics', 'expiry_date', 'dates',    10, false, true,  null),
  ('cosmetics', 'opened_date', 'dates',    20, false, false, null),
  -- pet
  ('pet', 'lot_number',       'identity', 10, false, false, null),
  ('pet', 'expiry_date',      'dates',    10, false, true,  null),
  ('pet', 'best_before_date', 'dates',    20, false, false, null),
  -- electronics / appliances / toys
  ('electronics', 'model_number',      'identity', 10, false, true,  null),
  ('electronics', 'serial_number',     'identity', 20, false, false, null),
  ('electronics', 'warranty_end_date', 'dates',    10, false, false, null),
  ('appliances', 'model_number',       'identity', 10, true,  true,  null),
  ('appliances', 'serial_number',      'identity', 20, false, false, null),
  ('appliances', 'manufacture_date',   'identity', 30, false, false, null),
  ('appliances', 'warranty_end_date',  'dates',    10, false, false, null),
  ('appliances', 'service_due_date',   'dates',    20, false, false, null),
  ('toys', 'model_number', 'identity', 10, false, false, null),
  ('other', 'lot_number',  'identity', 10, false, false, null),
  ('other', 'model_number','identity', 20, false, false, null),
  ('other', 'expiry_date', 'dates',    10, false, true,  null),
  -- vehicles
  ('vehicles.cars', 'vin',              'identity', 10, false, true,  null),
  ('vehicles.cars', 'vehicle_make',     'identity', 20, true,  true,  null),
  ('vehicles.cars', 'vehicle_model',    'identity', 30, true,  true,  null),
  ('vehicles.cars', 'model_year',       'identity', 40, true,  true,  null),
  ('vehicles.cars', 'service_due_date', 'dates',    10, false, false, null),
  ('vehicles.car_seats', 'model_number',     'identity', 10, true,  true,  null),
  ('vehicles.car_seats', 'serial_number',    'identity', 20, false, false, null),
  ('vehicles.car_seats', 'manufacture_date', 'identity', 30, false, false, null),
  ('vehicles.car_seats', 'expiry_date',      'dates',    10, false, true,  null),
  ('vehicles.tires', 'model_number',     'identity', 10, false, false, null),
  ('vehicles.tires', 'manufacture_date', 'identity', 20, false, false, null)
) as x(cat_key, attr_key, section, ord, req, list, vis)
join public.category c on (x.cat_key = '*' and c.parent_id is null) or c.key = x.cat_key
join public.attribute_definition a on a.key = x.attr_key
on conflict (category_id, attribute_id) do nothing;

-- Validation rules ----------------------------------------------------------------
insert into public.validation_rule (scope, target_id, rule_type, params, message)
select 'global', null, r.rule_type, r.params::jsonb, r.message::jsonb
from (values
  ('cross_field_compare', '{"left":"expiry_date","op":">=","right":"purchase_date"}', '{"en":"Expiry date must be on or after the purchase date"}'),
  ('cross_field_compare', '{"left":"opened_date","op":">=","right":"purchase_date"}', '{"en":"Opened date must be on or after the purchase date"}')
) as r(rule_type, params, message)
where not exists (select 1 from public.validation_rule v where v.scope = 'global' and v.params = r.params::jsonb);

insert into public.validation_rule (scope, target_id, rule_type, params, message)
select 'attribute', a.id, r.rule_type, r.params::jsonb, r.message::jsonb
from (values
  ('vin',        'regex', '{"pattern":"^[A-HJ-NPR-Z0-9]{17}$","flags":"i"}', '{"en":"A VIN has 17 letters and digits (no I, O or Q)"}'),
  ('model_year', 'min',   '{"value":1950}', '{"en":"Model year looks too early"}'),
  ('model_year', 'max',   '{"value":2100}', '{"en":"Model year looks too late"}'),
  ('ndc',        'regex', '{"pattern":"^[0-9]{4,5}-?[0-9]{3,4}-?[0-9]{1,2}$"}', '{"en":"NDC format is 4-4-2, 5-3-2 or 5-4-1"}')
) as r(attr_key, rule_type, params, message)
join public.attribute_definition a on a.key = r.attr_key
where not exists (select 1 from public.validation_rule v where v.target_id = a.id and v.rule_type = r.rule_type);

-- Cars: no shop barcode; quantity, store and price inherited from the top level are switched off.
update public.category set uses_barcode = false where key = 'vehicles.cars' and uses_barcode is null;
insert into public.category_attribute (category_id, attribute_id, section, display_order, is_required, show_in_list, is_active)
select c.id, a.id, 'purchase', x.ord, false, false, false
from (values ('quantity', 10), ('store', 30), ('price', 40)) as x(attr_key, ord)
join public.category c on c.key = 'vehicles.cars'
join public.attribute_definition a on a.key = x.attr_key
on conflict (category_id, attribute_id) do nothing;

-- Baby gear (cribs, strollers, carriers): recalled by model number and date code, not by lot or
-- expiry; the inherited expiry, lot and opened dates are switched off.
insert into public.category_attribute (category_id, attribute_id, section, display_order, is_required, show_in_list, is_active)
select c.id, a.id, x.section, x.ord, x.req, x.list, x.active
from (values
  ('model_number',     'identity', 10, true,  true,  true),
  ('serial_number',    'identity', 20, false, false, true),
  ('manufacture_date', 'identity', 30, false, false, true),
  ('expiry_date',      'dates',    10, false, false, false),
  ('lot_number',       'identity', 40, false, false, false),
  ('opened_date',      'dates',    30, false, false, false)
) as x(attr_key, section, ord, req, list, active)
join public.category c on c.key = 'baby.gear'
join public.attribute_definition a on a.key = x.attr_key
on conflict (category_id, attribute_id) do nothing;

-- How each category asks for the product's brand and name (console: Categories, product_identity).
-- Cars build theirs from make, model and year. Set only where none is set, so console edits stay.
update public.category c set product_identity = x.pi::jsonb
from (values
  ('vehicles.cars', '{"brand":{"label":{"en":"Make"},"derive":"{vehicle_make}"},"name":{"label":{"en":"Model"},"derive":"{vehicle_model} {model_year}"}}'),
  ('vehicles.car_seats', '{"name":{"label":{"en":"Car seat name"},"placeholder":{"en":"Car seat name, e.g. 4Ever DLX"}}}'),
  ('vehicles.tires', '{"brand":{"placeholder":{"en":"Brand, e.g. Michelin"}},"name":{"label":{"en":"Tire line"},"placeholder":{"en":"Tire line, e.g. Defender T+H"}}}'),
  ('food', '{"name":{"placeholder":{"en":"Product name and size, e.g. Honey Oat Granola 16 oz"}}}'),
  ('medicine', '{"name":{"placeholder":{"en":"Name as on the box, e.g. Children''s Ibuprofen Oral Suspension"}}}'),
  ('supplements', '{"name":{"placeholder":{"en":"Name as on the bottle, e.g. Vitamin D3 2000 IU"}}}'),
  ('baby.gear', '{"name":{"placeholder":{"en":"Product, e.g. Folding Crib or Travel Stroller"}}}'),
  ('appliances', '{"name":{"placeholder":{"en":"Product, e.g. Stand Mixer 5 qt"}}}'),
  ('electronics', '{"name":{"placeholder":{"en":"Product, e.g. Wireless Earbuds"}}}'),
  ('toys', '{"name":{"placeholder":{"en":"Toy, e.g. Wooden Train Set"}}}')
) as x(key, pi)
where c.key = x.key and c.product_identity is null;

-- Field guides (the (i) next to a field). Set only where none is set, so console edits stay.
update public.attribute_definition a set find_guide = g.guide::jsonb
from (values
  ('lot_number', '{"en":"Printed or stamped on the package, usually next to the expiry or best-before date: on the lid, the bottom of a can or jar, the crimp of a bag, or the end flap of a box. It may say LOT, L, Batch or B, followed by letters and numbers, for example LOT 2A41B, L24123 or B: 0412 3. On medicine boxes it is beside EXP. Recalls usually list affected lots, so this is what tells MERA whether yours is one of them."}'),
  ('expiry_date', '{"en":"Near the lot number, after EXP, Use by or Best if used by. Written in many ways: 01/2027, JAN 27, 2027-01-31 or 310127. If only a month is given, use the last day of that month."}'),
  ('best_before_date', '{"en":"Printed after Best before, Best by or BB, usually near the lot number. Enter it as year-month-day; if only a month is given, use the last day of that month."}'),
  ('serial_number', '{"en":"On a sticker or plate on the back, base or inside the battery cover, after S/N, SN or Serial. Usually 8 to 20 letters and numbers. Also on the box and the receipt."}'),
  ('model_number', '{"en":"On the rating label on the back, base or inside the door: after Model, Model No., MOD or M/N, for example KDTM404KPS or HB-1234. It is not the serial number, which is unique to your unit."}'),
  ('manufacture_date', '{"en":"On the product''s label or a moulded date wheel, after MFD, Mfg., Manufactured or DOM. Car seats: on the label on the side or base. Tyres: the last 4 digits of the DOT code (2319 means week 23 of 2019)."}'),
  ('vin', '{"en":"17 letters and numbers (never I, O or Q). Look through the windscreen at the driver''s-side corner of the dashboard, or on the sticker on the driver''s door frame. Also on your registration, title and insurance card. The door-frame sticker usually has a barcode you can scan."}'),
  ('ndc', '{"en":"The National Drug Code on medicine boxes and bottles, near the top of the front or the barcode: 10 digits in three groups, for example NDC 0573-0175-11. Scanning the barcode fills it in for you."}'),
  ('model_year', '{"en":"The year the vehicle model was made for: on your registration or title. It is the 10th character of the VIN (for example Y = 2000, 3 = 2003, A = 2010)."}'),
  ('vehicle_make', '{"en":"The manufacturer, for example Ford, Toyota or Honda: on the registration and the badge on the vehicle."}'),
  ('vehicle_model', '{"en":"For example Accord, F-150 or Corolla: on the badge on the back of the vehicle and on the registration."}')
) as g(key, guide)
where a.key = g.key and a.find_guide is null;

-- Plans and entitlements --------------------------------------------------------------
-- Prices are placeholders: edit them in the admin console (Plans).
insert into public.plan (key, name, description, is_default, sort_order, trial_days, prices) values
  ('free', '{"en":"Free"}', '{"en":"Track up to 25 products"}', true, 1, 0, '[]'),
  ('premium', '{"en":"Premium"}', '{"en":"Unlimited products, household sharing and SMS alerts"}', false, 2, 14,
   '[{"store":"app_store","period":"monthly","amount":0,"currency":"USD","country":"US","store_product_id":"mera_premium_monthly"},
     {"store":"app_store","period":"annual","amount":0,"currency":"USD","country":"US","store_product_id":"mera_premium_annual"},
     {"store":"play_store","period":"monthly","amount":0,"currency":"USD","country":"US","store_product_id":"mera_premium_monthly"},
     {"store":"play_store","period":"annual","amount":0,"currency":"USD","country":"US","store_product_id":"mera_premium_annual"},
     {"store":"stripe","period":"monthly","amount":0,"currency":"USD","country":"US","store_product_id":null},
     {"store":"stripe","period":"annual","amount":0,"currency":"USD","country":"US","store_product_id":null}]')
on conflict (key) do nothing;

insert into public.entitlement (plan_id, feature_key, value)
select p.id, e.feature_key, e.value::jsonb
from (values
  ('free', 'products.max', '{"limit":25}'),
  ('free', 'household.members.max', '{"limit":1}'),
  ('free', 'household.sharing', 'false'),
  ('free', 'channel.inapp', 'true'),
  ('free', 'channel.push', 'true'),
  ('free', 'channel.email', 'true'),
  ('free', 'channel.sms', 'false'),
  ('free', 'catalog.external_lookup', 'false'),
  ('free', 'alternatives.suggest', 'false'),
  ('free', 'import.barcode', 'true'),
  ('free', 'import.label', 'true'),
  ('free', 'import.receipt', 'true'),
  ('free', 'item.photos', 'true'),
  ('free', 'import.email', 'true'),
  ('free', 'reviews.post', 'true'),
  ('free', 'coupons.view', 'true'),
  ('free', 'community.reports', 'true'),
  ('premium', 'products.max', '{"limit":null}'),
  ('premium', 'household.members.max', '{"limit":6}'),
  ('premium', 'household.sharing', 'true'),
  ('premium', 'channel.inapp', 'true'),
  ('premium', 'channel.push', 'true'),
  ('premium', 'channel.email', 'true'),
  ('premium', 'channel.sms', 'true'),
  ('premium', 'catalog.external_lookup', 'true'),
  ('premium', 'alternatives.suggest', 'true'),
  ('premium', 'import.barcode', 'true'),
  ('premium', 'import.label', 'true'),
  ('premium', 'import.receipt', 'true'),
  ('premium', 'item.photos', 'true'),
  ('premium', 'import.email', 'true'),
  ('premium', 'reviews.post', 'true'),
  ('premium', 'coupons.view', 'true'),
  ('premium', 'community.reports', 'true')
) as e(plan_key, feature_key, value)
join public.plan p on p.key = e.plan_key
on conflict (plan_id, feature_key) do nothing;

-- Reviews, coupons and feedback (migration 20261225000019) ----------------------
insert into public.app_setting (key, value, description, is_public) values
  ('reviews',
   '{"enabled": true, "max_photos": 3, "max_length": 2000, "auto_hide_reports": 3, "names": "first_name_initial"}',
   'Product reviews. max_photos: pictures per review; max_length: characters of text; auto_hide_reports: reports from different people that hide a review until staff look; names: how reviewers are shown (first_name_initial or anonymous).',
   true),
  ('moderation.blocked_words',
   '{"words": ["fuck*", "motherfuck*", "shit*", "bullshit", "bitch*", "bastard*", "asshole*", "dickhead*", "cunt*", "cock", "cocks", "cocksuck*", "pussy", "pussies", "dick", "dicks", "twat*", "wank*", "whore*", "slut*", "porn*", "nude*", "nudes", "blowjob*", "handjob*", "dildo*", "jizz*", "cum", "cumshot*", "boob", "boobs", "tits", "titties", "nigger*", "nigga*", "faggot*", "fag", "fags", "retard", "retards", "kike*", "spic", "spics", "chink*", "tranny", "kill yourself", "kys"]}',
   'Words and phrases a review may not contain. Matching ignores case, accents, look-alike characters (sh1t, $hit), repeated letters (shiiit) and spaced-out letters (s h i t), but only whole words: "Scunthorpe" and "class" are fine. A word ending in * also blocks longer words that start with it (fuck* blocks fucking). Add a word to block it from the next review on.',
   false),
  ('moderation.photo_check',
   '{"enabled": true, "block": {"Porn": 0.7, "Hentai": 0.7, "Sexy": 0.9}, "hold": {"Porn": 0.25, "Hentai": 0.25, "Sexy": 0.6}}',
   'Screening of review photos on MERA''s own server (an open image model, nothing leaves MERA). Each photo gets a probability per class; reaching a block score refuses the photo, reaching a hold score keeps it hidden until staff approve it (console: Reviews). enabled false shows photos without screening.',
   false),
  ('coupons',
   '{"enabled": true, "max_active_per_org": 200, "max_email_hashes": 100000, "max_valid_days": 366, "notify_targeted": true}',
   'Manufacturer coupons. max_active_per_org: active coupons an organisation may have; max_email_hashes: hashed email addresses per coupon; max_valid_days: longest a coupon may run; notify_targeted: alert the people a recall or email-list coupon is for (they can turn coupon alerts off).',
   false),
  ('feedback',
   '{"categories": ["app", "recalls", "reminders", "products", "coupons", "other"], "max_length": 4000}',
   'Feedback from people to MERA. categories: the topics they choose from (labels are in the app''s text files); max_length: characters per message.',
   true)
on conflict (key) do nothing;

insert into public.notification_template (event_type, channel, language, subject, body, variables) values
  ('coupon.offer', 'push',  'en', null, '{{brand}}: {{offer}}. {{title}}', '{brand,offer,title,coupon_id,item_id}'),
  ('coupon.offer', 'inapp', 'en', 'Coupon from {{brand}}', '{{offer}}: {{title}}', '{brand,offer,title,coupon_id,item_id}'),
  ('feedback.reply', 'push',  'en', null, 'MERA replied to your feedback', '{feedback_id,preview}'),
  ('feedback.reply', 'inapp', 'en', 'MERA replied to your feedback', '{{preview}}', '{feedback_id,preview}'),
  ('feedback.reply', 'email', 'en', 'MERA replied to your feedback', 'Hello,

We replied to your feedback:

{{preview}}

Open MERA and tap ☰ → Feedback to read it all and answer.', '{feedback_id,preview}')
on conflict do nothing;

-- Public website (migrations 20261225000020, 20261226000021) ---------------------------------------
insert into public.app_setting (key, value, description, is_public) values
  ('public_site',
   '{"enabled": true, "indexing": false, "base_url": "https://mera.test", "min_reviews": 1, "review_page_size": 50, "revalidate_seconds": 600, "app_store_url": null, "play_store_url": null, "ios_app_id": null}',
   'The public website. enabled: product pages with reviews exist; indexing: search engines may index them (keep false until launch, then true); base_url: the site''s address, used in links, sitemaps and the app''s Share button; min_reviews: published reviews a product needs before it has a public page; review_page_size: reviews per page; revalidate_seconds: how long the site keeps a page before asking again; app_store_url / play_store_url: store links for the "Get the app" buttons. ios_app_id: the App Store id (digits) for Safari''s "Open in the app" banner.',
   true)
on conflict (key) do nothing;

-- Sign-in (migration 20261226000022) -----------------------------------------------
insert into public.app_setting (key, value, description, is_public) values
  ('auth',
   '{"password_min_length": 8, "remember_me_days": 30, "session_hours": 12, "providers": ["google", "microsoft"], "max_failed_attempts": 5, "lockout_minutes": 15, "reset_link_minutes": 60}',
   'Sign-in. password_min_length: shortest password allowed; remember_me_days: how long "Remember me" keeps someone signed in; session_hours: how long a sign-in lasts without it; providers: the "Continue with" buttons shown (google, microsoft); max_failed_attempts / lockout_minutes: wrong passwords in a row before the account waits; reset_link_minutes: how long a password-reset link works. On live servers Supabase Auth applies its own matching settings.',
   true)
on conflict (key) do nothing;

-- Feature flags --------------------------------------------------------------------
insert into public.feature_flag (key, description, is_enabled, default_value, rules) values
  ('community.reports', 'Community recall reports', true, 'false', '[{"countries":["US"],"value":true}]'),
  ('channel.sms', 'SMS alerts (also needs the plan entitlement)', true, 'false', '[{"countries":["US"],"value":true}]'),
  ('import.email', 'Email order import', true, 'true', '[]'),
  ('debug.screen', 'In-app debug screen (test builds and test users)', true, 'false', '[{"test_users":true,"value":true}]')
on conflict (key) do nothing;

-- App settings ----------------------------------------------------------------------
insert into public.app_setting (key, value, description, is_public) values
  ('trial.all_features', '{"enabled":true,"plan_key":"premium"}', 'While enabled, every household gets this plan''s entitlements (testing period).', false),
  ('recall.run.cron', '"0 4 * * *"', 'Global recall processing schedule (cron).', false),
  ('recall.run.tz', '"America/New_York"', 'Time zone for the recall schedule.', false),
  ('expiry.run.cron', '"0 4 * * *"', 'Expiry reminder job schedule (cron).', false),
  ('expiry.run.tz', '"America/New_York"', 'Time zone for the expiry schedule.', false),
  ('recall.run.sla_minutes', '30', 'All alerts from a run must be sent within this many minutes.', false),
  ('match.thresholds', '{"exact_min":95,"likely_min":75,"possible_min":40,"fuzzy_name_similarity":0.6,"fuzzy_brand_similarity":0.7}', 'Match level score bands.', false),
  ('match.weights', '{"identifier":75,"lot_in_range":25,"date_in_range":20,"brand":20,"name":30}', 'Scoring weights.', false),
  ('notify.rate_limit', '{"per_user_per_hour":20}', 'Per-user notification rate limit (exact recalls are never dropped).', false),
  ('notify.fallback_after_failures', '3', 'Fall back to another channel after this many failures.', false),
  ('reminder.default_offsets', '{"expiry":[7,1,0]}', 'Used when a category has no offsets.', true),
  ('config.refresh_seconds', '3600', 'How often the app checks the config version while open.', true),
  ('catalog.dedupe_similarity', '0.85', 'Brand+name similarity that queues a duplicate for review.', false),
  ('search.min_similarity', '0.3', 'Trigram similarity floor for catalogue search.', false),
  ('ocr', '{"enabled": true, "languages": ["eng"], "workers": 1, "max_side_px": 2400, "timeout_seconds": 30, "max_image_kb": 8000}', 'Reading text from photos on MERA''s own server (Tesseract, free). languages: Tesseract codes, each needs its @tesseract.js-data package; workers: photos read at once; max_image_kb: largest photo accepted. enabled false turns label and receipt photos off.', false),
  ('ocr.label_keywords', '{"en": {"LOT": ["lot", "lot no", "lot code", "batch", "batch no", "batch code", "lot/batch"], "EXPIRY": ["exp", "exp date", "expiry", "expires", "expiration", "expiration date", "use by", "use before"], "BEST_BEFORE": ["best by", "best before", "best if used by", "best before end", "bb", "bbe", "bb date"], "MANUFACTURED": ["mfd", "mfg", "mfg date", "manufactured", "manufactured on", "date of manufacture", "made on", "packed on", "pack date", "prod date"], "SERIAL": ["s/n", "sn", "serial", "serial no", "ser no"], "MODEL": ["model", "model no", "mod no", "m/n", "mdl", "item model"], "NDC": ["ndc"]}}', 'Per language: the words printed before each code or date on a label (LOT, BEST BY, EXP, S/N...). The value after a word fills the field with that matching type. Case and spacing do not matter.', false),
  ('import.email',
   '{"domain": "in.mera.test", "max_per_day": 50, "max_lines": 50, "match_min": 0.5, "order_words": ["your order", "order confirmation", "order confirmed", "order number", "order no", "order #", "order id", "thank you for your order", "thanks for your order", "order placed", "has shipped", "have shipped", "order summary", "receipt", "invoice", "purchase"], "skip_words": ["subtotal", "sub total", "total", "order total", "tax", "estimated tax", "sales tax", "shipping", "delivery", "delivery fee", "service fee", "handling", "discount", "promotion", "coupon", "savings", "you saved", "gift card", "paid with", "payment", "visa", "mastercard", "amex", "discover", "paypal", "refund", "tip", "deposit"], "fields": {"date": "purchase_date", "price": "price", "store": "store", "quantity": "quantity"}}',
   'Order emails (forwarded to a person''s import address, or pasted in the app). domain: the part after @ in import addresses (mail for it must reach POST /webhooks/inbound-email); max_per_day: forwarded emails kept per person per day; order_words: a message is read only when its subject or text has one; skip_words: lines that are not products; fields: which form fields the date, shop, price and quantity go to. Kept for retention.email_days.',
   true),
  ('import.receipt', '{"skip_words": ["subtotal", "sub total", "total", "tax", "sales tax", "visa", "mastercard", "amex", "discover", "debit", "credit", "cash", "change", "balance", "balance due", "savings", "you saved", "coupon", "discount", "tender", "payment", "card", "approved", "auth", "points", "rewards", "refund", "bag fee", "tip"], "total_words": ["total", "balance due", "amount due"], "max_lines": 80, "match_min": 0.5, "fields": {"date": "purchase_date", "store": "store", "price": "price", "quantity": "quantity"}}', 'Receipt reading. skip_words: lines with these words are not products (totals, tax, payment). match_min: how similar a line must be to a catalogue product to suggest it (0-1). fields: which item fields the receipt date, store, price and quantity fill.', false),
  ('media', '{"max_photos_per_item": 12, "max_image_kb": 8000, "max_side_px": 2000, "thumb_px": 480, "url_minutes": 60, "keep_receipt_default": true}', 'Item photos and saved receipts. max_photos_per_item counts product photos and receipts; max_side_px: photos are stored at most this size (JPEG, location data removed); url_minutes: how long a photo link works; keep_receipt_default: whether "Keep the receipt with the products" starts on.', true),
  ('retention.receipt_days', '30', 'Days to keep the text read from a receipt photo; afterwards only the lines remain. A receipt photo is stored only when the person keeps it with the products (then until they delete it).', false),
  ('retention.email_days', '30', 'Days to keep imported emails.', false),
  ('llm.model', '"claude-sonnet-5-5"', 'Model used for receipt, email and page extraction.', false),
  ('legal.disclaimer', '{"en":"MERA is not the issuing authority. Always check the official notice."}', 'Shown on alerts.', true),
  ('admin.require_mfa', 'true', 'Require two-factor (AAL2) sessions for the admin console.', false),
  ('api.rate_limit', '{"per_minute":120,"burst":60}', 'Per-principal API rate limit.', false),
  ('scheduler.tick_seconds', '60', 'How often the worker checks schedules.', false),
  ('notify.default_channels', '{"recall.exact":["inapp","push","email"],"recall.likely":["inapp","push","email"],"recall.possible":["inapp","push"],"expiry.reminder":["inapp","push","email"],"import.email":["inapp","push"],"coupon.offer":["inapp","push"],"feedback.reply":["inapp","push","email"],"test":["inapp","push","email"]}', 'Channels each event type uses until the user chooses (in-app is always on).', false),
  ('notify.retry', '{"max_attempts":5,"base_seconds":30,"max_seconds":3600}', 'Delivery retries with exponential backoff.', false),
  ('notify.fallback_order', '["push","email","sms"]', 'Channel to fall back to when one keeps failing.', false),
  ('notify.email.from', '"MERA <alerts@mera.test>"', 'From address for email alerts (mera.test is a placeholder until there is a domain).', false),
  ('notify.links', '{"app_base":"mera://"}', 'Deep-link base for push and email links.', false),
  ('worker.poll_seconds', '2', 'How often the worker looks for new tasks and notifications to send.', false),
  ('recall.match.max_items_per_recall', '100000', 'Safety cap on items matched by one recall in one run (larger fans out over several runs).', false),
  ('notify.recall_max_age_days', '{"food":365,"pet":365,"baby.formula":365,"medicine":1095,"supplements":1095,"cosmetics":1095,"default":null}', 'Recalls older than this many days (by category; the most specific key wins) are shown on matching items but only alert on an exact match. Categories not listed use "default"; null means no limit (cars, car seats, appliances stay relevant for years). The app tells users the limit when they add an item.', true),
  ('catalog.lookup', '{
     "timeout_ms": 4000, "cache_days": 90, "miss_cache_days": 14,
     "user_agent": "MERA/0.1 (product recall tracker)",
     "providers": [
       {"key":"openfoodfacts","name":"Open Food Facts","kind":"openfoodfacts","codes":"gtin","enabled":true,
        "url":"https://world.openfoodfacts.org/api/v2/product/{code}.json","category_key":"food.packaged",
        "attribution":"Open Food Facts (ODbL)"},
       {"key":"openbeautyfacts","name":"Open Beauty Facts","kind":"openfoodfacts","codes":"gtin","enabled":true,
        "url":"https://world.openbeautyfacts.org/api/v2/product/{code}.json","category_key":"cosmetics",
        "attribution":"Open Beauty Facts (ODbL)"},
       {"key":"openpetfoodfacts","name":"Open Pet Food Facts","kind":"openfoodfacts","codes":"gtin","enabled":true,
        "url":"https://world.openpetfoodfacts.org/api/v2/product/{code}.json","category_key":"pet",
        "attribution":"Open Pet Food Facts (ODbL)"},
       {"key":"openproductsfacts","name":"Open Products Facts","kind":"openfoodfacts","codes":"gtin","enabled":true,
        "url":"https://world.openproductsfacts.org/api/v2/product/{code}.json","category_key":"other",
        "attribution":"Open Products Facts (ODbL)"},
       {"key":"openfda.ndc","name":"FDA drug directory","kind":"openfda_ndc","codes":"ndc","enabled":true,
        "url":"https://api.fda.gov/drug/ndc.json","category_key":"medicine.otc","rx_category_key":"medicine.rx",
        "attribution":"U.S. FDA National Drug Code Directory"},
       {"key":"nhtsa.vpic","name":"NHTSA vehicle decoder","kind":"vpic","codes":"vin","enabled":true,
        "url":"https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/{code}?format=json","category_key":"vehicles.cars",
        "attribution":"NHTSA vPIC","free":true}
     ]}', 'Outside product databases asked when a scanned code is not in MERA (needs the catalog.external_lookup entitlement, except providers marked "free": true). Asked in this order; only the code is sent. Answers are kept cache_days (misses miss_cache_days). Turn one off with "enabled": false.', false),
  ('catalog.dedupe', '{"min_similarity":0.55,"min_brand_similarity":0.5,"scan_limit":5000}', 'Likely duplicates for the console queue: brand-and-name similarity (0-1) at least min_similarity in the same main category, brands at least min_brand_similarity alike when both are known, and no conflicting barcode, model number, drug code or VIN. A shared identifier always counts. scan_limit caps one full catalogue scan.', false),
  ('catalog.quality_rank', '{"verified":0.15,"external_source":0.05,"user_submitted":0,"llm_extracted":-0.05}', 'Added to a product''s search score by its data quality, so verified products come first.', false),
  ('catalog.import.max_rows', '5000', 'Most rows in one CSV catalogue import.', false),
  ('partner.api_key_prefix', '"mera_pk"', 'Start of every manufacturer API key (the rest is random). Keys are shown once and stored only as a hash.', false),
  ('partner.email.require_auth', 'true', 'Recall emails count only when the mail passed DKIM or SPF for the sender''s domain (reported by the inbound mail service), besides coming from an approved address.', false),
  ('recall.vin_check_url', '{"US":"https://www.nhtsa.gov/recalls?vin={vin}"}', 'Per country: the official page where a person checks whether their own vehicle (by VIN) is in a recall. Shown as "Check my VIN" on a vehicle''s recall. {vin} is replaced by the item''s VIN.', true),
  ('partner.email.address', '"recalls@mera.test"', 'Where manufacturers send recall emails (placeholder until there is a domain and an inbound mail service).', true),
  ('recall.import.max_rows', '5000', 'Most rows in one recall CSV import.', false),
  ('harness.enabled', 'true', 'Allow the test tools (simulate, replay, clock override). Turn off in production.', false)
on conflict (key) do nothing;

-- Notification templates (English) -----------------------------------------------
insert into public.notification_template (event_type, channel, language, subject, body, variables) values
  ('recall.exact', 'push',  'en', null, 'Recall: your {{product_name}} is recalled. Tap for details.', '{product_name,recall_title,recall_url,score}'),
  ('recall.exact', 'inapp', 'en', 'Your product is recalled', '{{product_name}}: {{recall_title}}', '{product_name,recall_title,recall_url,score}'),
  ('recall.exact', 'email', 'en', 'Recall alert: {{product_name}}', 'Your {{product_name}} is recalled: {{recall_title}}. Official notice: {{recall_url}}', '{product_name,recall_title,recall_url,score}'),
  ('recall.exact', 'sms',   'en', null, 'MERA recall alert: {{product_name}}. {{recall_url}}', '{product_name,recall_url}'),
  ('recall.likely', 'push',  'en', null, '{{product_name}} is probably affected by a recall. Check the lot number.', '{product_name,recall_title,recall_url,score}'),
  ('recall.likely', 'inapp', 'en', 'Your product is probably affected', '{{product_name}}: {{recall_title}}. Check the lot number.', '{product_name,recall_title,recall_url,score}'),
  ('recall.likely', 'email', 'en', 'Possible recall: {{product_name}}', '{{product_name}} is probably affected by: {{recall_title}}. Check the lot number. {{recall_url}}', '{product_name,recall_title,recall_url,score}'),
  ('recall.possible', 'push',  'en', null, 'You may be affected by a recall: {{recall_title}}', '{product_name,recall_title,recall_url,score}'),
  ('recall.possible', 'inapp', 'en', 'You may be affected', '{{product_name}}: {{recall_title}}', '{product_name,recall_title,recall_url,score}'),
  ('expiry.reminder', 'push',  'en', null, '{{count}} item(s) expire {{when}}: {{item_list}}', '{count,when,item_list}'),
  ('expiry.reminder', 'inapp', 'en', 'Expiring {{when}}', '{{item_list}}', '{count,when,item_list}'),
  ('expiry.reminder', 'email', 'en', '{{count}} item(s) expire {{when}}', '{{item_list}}', '{count,when,item_list}'),
  ('import.email', 'push',  'en', null, 'Your {{merchant}} order: {{count}} product(s) to add. Tap to pick them.', '{merchant,count,import_id}'),
  ('import.email', 'inapp', 'en', 'Order email received', '{{merchant}}: {{count}} product(s) to add', '{merchant,count,import_id}'),
  ('test', 'push',  'en', null, 'Test alert from MERA ({{sent_at}})', '{sent_at}'),
  ('test', 'inapp', 'en', 'Test alert', 'Sent at {{sent_at}}', '{sent_at}'),
  ('test', 'email', 'en', 'MERA test alert', 'Sent at {{sent_at}}', '{sent_at}'),
  ('test', 'sms',   'en', null, 'MERA test alert {{sent_at}}', '{sent_at}')
on conflict do nothing;

-- Recall sources (US first; disabled until their adapters ship in Phase 2) -------------
insert into public.recall_source (key, adapter_key, name, countries, category_keys, trust_level, is_enabled, expected_max_quiet_hours, config) values
  ('us.openfda.food', 'openfda_enforcement', 'openFDA food enforcement', '{US}', '{food,baby,pet,supplements}', 'official', false, 168, '{"history_days":730,"backfill_window_days":30}'),
  ('us.cpsc',         'cpsc_recalls',        'CPSC recalls',             '{US}', '{baby,electronics,appliances,toys,vehicles.car_seats,other}', 'official', false, 168, '{"history_from":"1990-01-01","backfill_window_days":365}'),
  ('us.nhtsa',        'nhtsa_recalls',       'NHTSA recalls',            '{US}', '{vehicles}', 'official', false, 336, '{}'),
  ('us.fda.announcements', 'rss',         'FDA recall announcements (same day)', '{US}', '{food,medicine,supplements,cosmetics,pet,baby}', 'official', false, 168, '{"url":"https://www.fda.gov/about-fda/contact-fda/stay-informed/rss-feeds/recalls/rss.xml","countries":["US"],"category_keys":["food","medicine","supplements","cosmetics","pet","baby"],"initial_days":30}'),
  ('us.usda.fsis',    'fsis_recalls',        'USDA FSIS (meat, poultry, eggs)', '{US}', '{food}', 'official', false, 336, '{"history_days":730,"backfill_window_days":730}'),
  ('test.simulator',  'simulator',           'Test simulator',           '{US}', null, 'official', true, 100000, '{}')
on conflict (key) do nothing;
-- Recalls an admin imports from CSV: received, not fetched ("push"), and matched at once.
insert into public.recall_source (key, adapter_key, name, countries, trust_level, is_enabled, processing_mode, expected_max_quiet_hours)
values ('admin.import', 'push', 'Imported by an admin (CSV)', '{US}', 'official', true, 'immediate', 100000)
on conflict (key) do nothing;
update public.recall_source set is_test = true where key = 'test.simulator';
