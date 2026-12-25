-- The website and the app share one address (owner decision 2026-12-25): the public pages at the
-- root, the full app (after sign-in) at /app. ios_app_id: the App Store id, for Safari's
-- "Open in the MERA app" banner on product pages.
update public.app_setting
   set value = jsonb_build_object('ios_app_id', null) || value,
       description = description || ' ios_app_id: the App Store id (digits) for Safari''s "Open in the app" banner.'
 where key = 'public_site' and not value ? 'ios_app_id';
