-- The public website: one page per product with its reviews, for search engines and AI answer tools.
-- Recall status is never on the public site (owner decision 2026-12-25): people sign in to see it.
insert into public.app_setting (key, value, description, is_public) values
  ('public_site',
   '{"enabled": true, "indexing": false, "base_url": "https://mera.test", "min_reviews": 1, "review_page_size": 50, "revalidate_seconds": 600, "app_store_url": null, "play_store_url": null}',
   'The public website. enabled: product pages with reviews exist; indexing: search engines may index them (keep false until launch, then true); base_url: the site''s address, used in links, sitemaps and the app''s Share button; min_reviews: published reviews a product needs before it has a public page; review_page_size: reviews per page; revalidate_seconds: how long the site keeps a page before asking again; app_store_url / play_store_url: store links for the "Get the app" buttons.',
   true)
on conflict (key) do nothing;
