# Recall & Expiry Tracker — Data Model Plan

Status: **implemented in Phase 1** as SQL migrations in `supabase/migrations` (starting data in `supabase/seed.sql`). The migrations are the source of truth; this document explains them.

Changes made during implementation:
- `attribute_definition.storage_column` maps system fields (lot, expiry date, …) to core `user_item` columns; other fields go in `user_item.attributes`.
- `plan.trial_days` and `plan.prices` (per store, period, country) hold admin-editable pricing; `app_setting.is_public` marks settings included in the mobile bundle.
- `user_item.category_id` is stored on each item; `lot_normalized` / `serial_normalized` are generated columns.
- `scheduler_state` records the last fire time of each schedule (see ARCHITECTURE §4.3).
- `user_item` and `notification` are hash-partitioned (16 partitions); their keys include the partition column (`(household_id, id)` and `(user_id, id)`).
- `credit_ledger` is append-only by trigger (only `status` may change); the balance cache refreshes by trigger.
- Configuration, catalogue, recall, match and notification tables reject `DELETE` by trigger.

Conventions
- Primary keys: `uuid` (v7, time-ordered) unless noted.
- Every table has `created_at timestamptz default now()`, `updated_at timestamptz`; mutable domain tables also have `version int` (optimistic locking).
- Localized text: `jsonb` map `{ "en": "...", "fr": "..." }` (type `i18n`).
- "Never deleted" tables have no `DELETE` grant for any runtime role; deactivation is `is_active = false` or a status.
- `is_test boolean` on user, household, recall, catalog_product (created by simulator) and notification isolates test data (ARCHITECTURE §10).
- Extensions: `pg_trgm`, `unaccent`, `citext`, `btree_gist`, `pgcrypto`.

A shared SQL function `norm_text(text)` = lower → unaccent → strip punctuation → collapse whitespace. A function `norm_ident(type, text)` canonicalizes identifiers (strip spaces/dashes; UPC-A/EAN-8/EAN-13 → GTIN-14 with check digit validated; NDC → 11-digit 5-4-2; VIN uppercase, I/O/Q rejected). Both are implemented identically in `packages/matching` and tested against each other.

---

## 1. Entity overview

```
country_config ─┐
category (tree) ├─ category_attribute ─ attribute_definition ─ picklist ─ picklist_value
                └─ category_recall_source ─ recall_source
validation_rule, feature_flag, plan ─ entitlement, app_setting, notification_template, config_version

app_user ─ household_member ─ household ─ subscription
                                 │
                                 └─ user_item ─ user_item_match_key, expiry_reminder, user_item_photo
                                        │
catalog_product ─ product_identifier    │
     │                                  │
recall ─ recall_product ─ recall_product_identifier, recall_lot_spec, recall_date_spec
     │
recall_match (recall × user_item) ─ recall_match_event
notification_event ─ notification ; notification_preference ; push_token
community_report ─ community_vote ; credit_ledger
partner_org ─ partner_brand ─ partner_credential ; webhook_endpoint ─ webhook_delivery
raw_recall_record ; recall_run ; source_health_event ; import_job ; audit_log ; usage_event ; idempotency_key
```

---

## 2. Configuration tables

### config_version
| column | type | notes |
|---|---|---|
| id | bigint (single row) | |
| version | bigint | incremented by trigger on any config table change |
| changed_at | timestamptz | |

### country_config
| column | type | notes |
|---|---|---|
| code | text PK | ISO 3166-1 alpha-2 (`US`), plus pseudo-regions like `EU` with `member_codes text[]` |
| name | i18n | |
| is_enabled | bool | |
| languages | text[] | BCP-47 |
| default_language | text | |
| default_time_zone | text | IANA |
| date_format | text | display hint; parsing uses locale |
| sms_available | bool | |
| sms_sender_config | jsonb | sender id / pool reference (no secrets) |
| legal_disclaimer_template_key | text | |

### category
| column | type | notes |
|---|---|---|
| id | uuid PK | |
| parent_id | uuid FK category | tree; `path ltree` for subtree queries |
| key | text unique | stable machine key, e.g. `food.dairy` |
| name | i18n | |
| icon | text | icon name or storage URL |
| sort_order | int | |
| expiry_date_types | text[] | subset of `expiry, best_before, opened_shelf_life, warranty_end, service_due` |
| default_reminder_offsets | jsonb | `{ "expiry": [30,7,1,0], ... }` days |
| typical_shelf_life_days | int null | for estimated dates |
| opened_shelf_life_days | int null | |
| countries | text[] null | null = all |
| uses_barcode | bool null | products carry a shop barcode; null = as the parent (true at the top). Cars: false |
| product_identity | jsonb null | `{ "brand": {label, placeholder, derive}, "name": {...} }`; null = as the parent. `derive` builds the text from the item's fields, e.g. cars `"{vehicle_model} {model_year}"`, and the box is not shown. Applied by the app and by the server (any typed brand or name is ignored) |
| is_active | bool | |

### attribute_definition
| column | type | notes |
|---|---|---|
| id | uuid PK | |
| key | text unique | e.g. `lot_number`, `storage_location` |
| label, help_text | i18n | |
| data_type | enum | `text, long_text, number, decimal_unit, date, datetime, boolean, picklist, multi_picklist, barcode, photo, file, url, reference` |
| unit_kind | text null | e.g. `mass`, `volume` (allowed units in config) |
| picklist_id | uuid FK null | for picklist types |
| reference_entity | text null | for reference type |
| is_matching_key | bool | copied into `user_item_match_key` |
| matching_identifier_type | text null | e.g. `MODEL`, `LOT`, `SERIAL` — how the matcher treats it |
| is_system | bool | core columns exposed as attributes (lot, expiry) — can't be removed |
| is_active | bool | |

### category_attribute
| column | type | notes |
|---|---|---|
| category_id, attribute_id | PK | inherited by child categories unless overridden |
| section | text | e.g. `identity`, `purchase`, `dates` |
| display_order | int | |
| is_required | bool | |
| default_value | jsonb | |
| visibility_rule | jsonb | small expression AST, e.g. `{ "eq": ["opened", true] }` |
| show_in_list, show_in_filters | bool | |
| is_active | bool | |

### picklist / picklist_value
| picklist: id, key, name i18n, is_active |
| picklist_value: id, picklist_id, key, label i18n, sort_order, is_active; UNIQUE(picklist_id, key) |

### validation_rule
| column | type | notes |
|---|---|---|
| id | uuid | |
| scope | enum | `attribute`, `category`, `global` |
| target_id | uuid null | |
| rule_type | enum | `regex, min, max, min_length, max_length, date_after, date_before, cross_field_compare, required_if` |
| params | jsonb | e.g. `{ "left": "expiry_date", "op": ">", "right": "purchase_date" }` |
| message | i18n | |
| severity | enum | `error`, `warning` |
| is_active | bool | |

### feature_flag
| key text PK, description, is_enabled bool, rules jsonb (ordered list of `{countries?, plans?, min_app_version?, max_app_version?, percentage?, user_ids?, value}`), default_value jsonb |

### plan / entitlement
| plan: id, key (`free`, `premium`), name i18n, is_default bool, store_product_ids jsonb (per store/period), is_active |
| entitlement: plan_id, feature_key, value jsonb (`true`, `{ "limit": 25 }`, `null` = unlimited); PK(plan_id, feature_key) |

Seed feature keys: `products.max`, `household.members.max`, `channel.sms`, `catalog.external_lookup`, `alternatives.suggest`, `channel.push`, `channel.email`, `channel.inapp`, `import.barcode`, `import.label`, `import.receipt`, `import.email`, `community.reports`.

### app_setting
| key text PK, value jsonb, value_schema jsonb (validates edits), description, is_secret false-only (secrets never here) |

Seed keys: `recall.run.cron = "0 4 * * *"`, `recall.run.tz = "America/New_York"`, `expiry.run.cron`, `expiry.run.tz`, `match.weights`, `match.thresholds` (`exact_min 95`, `likely_min 75`, `possible_min 40`, `fuzzy_name_similarity 0.6`), `notify.rate_limit`, `notify.fallback_after_failures`, `notify.run_sla_minutes = 30`, `community.*` (score weights, thresholds, min account age, credit amounts, upvote cap), `retention.*`, `llm.model`, `catalog.dedupe_similarity`, `source.quiet_alert_hours_default`.

### notification_template
| id, event_type, channel, language, country null, subject (email), body, body_html (email), variables text[] (declared), version, is_active; UNIQUE(event_type, channel, language, country) |

Rendering: Mustache-style with only declared variables; missing language falls back to country default, then `en`.

---

## 3. Identity, households, plans

### app_user (profile; auth identity in `auth.users`)
| id uuid PK = auth.users.id | display_name | email citext | phone_e164 | phone_verified_at | country | language | time_zone | credits_balance (cached; see credit_ledger) | reputation numeric | is_test | is_staff | deleted_at | anonymized_at |

### staff_role
| user_id, role enum(`super_admin, config_admin, moderator, support, read_only`) |

### household
| id | name | owner_user_id | country | time_zone | plan_id (effective, derived from subscription) | is_test | clock_offset_seconds int default 0 (honoured only if is_test) | default_notification_prefs jsonb | deleted_at |

### household_member
| household_id, user_id PK | role enum(`owner, admin, member, viewer`) | invite_status enum(`invited, active, declined, removed`) | invited_by | joined_at |

### household_invite
| id | household_id | channel enum(`link, qr, email, sms`) | target (email/phone, nullable for link/QR) | token_hash | role | expires_at | accepted_by | accepted_at |

### subscription
| id | household_id | plan_id | provider enum(`app_store, play_store, stripe, promo`) | provider_customer_id | provider_subscription_id | status enum(`trialing, active, grace, billing_retry, expired, cancelled, paused`) | period enum(`monthly, annual`) | renews_at | expires_at | raw_last_event jsonb; UNIQUE(provider, provider_subscription_id) |

### subscription_event
| id | provider | provider_event_id UNIQUE | payload jsonb | processed_at | — webhook idempotency |

---

## 4. Catalogue and items

### catalog_product (never deleted)
| column | type | notes |
|---|---|---|
| id | uuid | |
| category_id | uuid | |
| brand | text | as entered |
| name | text | |
| normalized_brand, normalized_name | text | `norm_text()`; GIN trigram indexes |
| search_tsv | tsvector | generated: brand, name, manufacturer, identifiers (weighted), `simple` + `unaccent` config |
| manufacturer | text | |
| country | text null | market, if known |
| attributes | jsonb | validated against category config |
| data_quality | enum | `verified, external_source, user_submitted, llm_extracted` |
| source | text | `user`, `off`, `go_upc`, `openfda_ndc`, `nhtsa_vpic`, `partner:<org>`, `recall:<id>`... |
| source_ref | text | external id / lookup key |
| created_by | uuid null | |
| first_seen_at | timestamptz | |
| status | enum | `active, inactive, merged` |
| merged_into_id | uuid null | survivor pointer; resolver follows chain |
| is_test | bool | |

### product_identifier
| id | product_id | type enum(`UPC, EAN, GTIN, SKU, MODEL, MPN, NDC, VIN, ASIN, ISBN, OTHER`) | value | normalized_value | issuer text null (e.g. retailer for SKU) | is_primary |
Indexes: UNIQUE(type, normalized_value, coalesce(issuer,'')) **where product status is not merged** is enforced in app logic + partial unique index on a `is_current` flag; btree on `normalized_value`.

### duplicate_candidate
| id | product_a | product_b | similarity numeric | reason | status enum(`open, merged, not_duplicate`) | reviewed_by | reviewed_at |

### product_lookup  (replaced the unused external_lookup_cache in Phase 3.3)
| provider | code | found | result jsonb (suggestion) | error | fetched_at | hits | unique(provider, code). Outside database answers, found or not; no user recorded. Kept `catalog.lookup.cache_days` (misses `miss_cache_days`). |

### user_item  (hash-partitioned by household_id)
| column | type | notes |
|---|---|---|
| id | uuid | client-generated allowed (offline) |
| household_id | uuid | |
| catalog_product_id | uuid | always set; manual entries create a user_submitted catalogue product |
| added_by | uuid | |
| entry_mode | enum | `search, barcode, label_ocr, receipt, email, recall_page, manual, bulk_import` |
| quantity | numeric | |
| lot | text, lot_normalized text | |
| serial | text, serial_normalized text | |
| purchase_date, expiry_date, best_before_date, opened_date, warranty_end_date, service_due_date | date | |
| expiry_estimated | bool | |
| store, price_amount, price_currency, location | | location may be a picklist key |
| country | text | defaults to household country |
| attributes | jsonb | dynamic fields, validated against category config |
| status | enum | `active, used, discarded, expired_kept` |
| reminder_offsets_override | jsonb null | |
| deleted_at, deleted_by | | household-only soft delete |
| version | int | |

Indexes: `(catalog_product_id) WHERE deleted_at IS NULL`, `(household_id, status)`, `(household_id, updated_at)` for sync.

### user_item_match_key
| item_id | household_id | key (attribute key / identifier type) | normalized_value; index (key, normalized_value) — derived from attributes flagged `is_matching_key`, maintained by the domain layer |

### media_file
| id | household_id | uploaded_by → app_user | kind (`product, receipt`) | storage_key unique | content_type | bytes | width | height | sha256 | created_at | deleted_at |

A stored photo (JPEG at most `media.max_side_px`, EXIF and location removed, plus a `_thumb` file). The file lives in the media store (`MEDIA_DIR`, default `.media/`; a cloud store later), never in the database. Clients have no access; the API serves files only through signed links that expire (`media.url_minutes`).

### user_item_photo
| id | household_id | item_id | media_id → media_file | kind enum(`product, label, receipt`) | added_by → app_user | sort_order | ocr_text | storage_path (unused, null) | created_at | deleted_at |

The item's household sees its photos (owner decision 2026-12-24); viewers cannot add or remove them. `added_by` records who added each. A kept receipt is one media_file linked to each item added from it; the file is deleted when no live link and no unpurged receipt import uses it.

### expiry_reminder
| id | item_id | household_id | date_type | target_date | offset_days | remind_on date | status enum(`pending, sent, cancelled, snoozed`) | snoozed_until | notification_event_id |
Index `(remind_on, status)`; partial `WHERE status='pending'`.

### import_job
| id | household_id | user_id | kind enum(`receipt, email_forward, email_oauth, bulk_csv, recall_url, label`) | status | source_storage_path | extracted jsonb | error | purge_after |

A receipt (Phase 3.4) is stored as `kind = 'receipt'`, `status = 'ready'`, with `extracted = { text, store, date, total, currency, lines: [{ n, text, name, quantity, price, barcode, product, values, item_id }] }`. `item_id` is set when the person adds that line (`POST /v1/items` with `import_line`). The hourly `imports.purge` task removes `text` once `purge_after` (now + `retention.receipt_days`) has passed and marks the import `completed`; the lines stay. `media_id` is set when the person chose to keep the receipt photo: each item added from it gets the photo (`user_item_photo`, kind `receipt`); a kept photo no item uses is deleted by the purge. Receipt imports are visible to the household. Label photos are never stored unless the person keeps them with the item.

### email_import_address
| user_id pk → app_user | token unique (12 characters a-z, 2-9) | created_at | rotated_at |

A person's import address is `<token>@<import.email.domain>`. Rotating replaces the token; mail to the old one is dropped. No client access.

Order emails (Phase 3.5) are stored as `import_job.kind = 'email_forward'` (forwarded or pasted), `status = 'ready'`, with `extracted = { text, subject, how (forwarded | pasted), method (schema.org | text), store, order_number, date, currency, lines }`, the lines in the same form as a receipt's. Cleared of `text` after `retention.email_days`.

### email_connection
| id | user_id | provider (`gmail`,`outlook`) | scopes | token_ref (secret vault reference, never the token) | last_sync_at | status |

---

## 5. Recalls and matching

### recall_source
| id | key | adapter_key | name | countries text[] | categories uuid[] (or via category_recall_source) | trust_level enum(`official, verified_manufacturer, unverified, community`) | is_enabled | schedule_cron null (null = global) | schedule_tz | processing_mode enum(`scheduled, immediate`) | config jsonb (non-secret adapter options) | secret_ref | expected_max_quiet_hours | last_run_at | last_success_at | consecutive_errors | is_test (simulator) | partner_org_id null |

### recall_run
| id | source_id | trigger enum(`schedule, manual, immediate, replay`) | scheduled_for | started_at | fetched_count | new_count | updated_count | error | completed_at | last_notification_sent_at | trace_id |

### raw_recall_record (range-partitioned by month)
| id | source_id | source_record_id | content_hash | payload jsonb (unchanged) | received_via enum(`poll, push, api, replay, simulate`) | received_at | processed_at | run_id; UNIQUE(source_id, source_record_id, content_hash) |

### recall (never deleted)
| column | notes |
|---|---|
| id, source_id, source_reference | UNIQUE(source_id, source_reference) |
| revision int | increments on material change |
| countries text[] | |
| category_ids uuid[] | |
| title, description, hazard, remedy | text (original language) + `translations jsonb` |
| language | |
| severity enum | `class_i, class_ii, class_iii, high, medium, low, unknown` + `severity_raw` |
| status enum | `ongoing, completed, terminated, withdrawn` |
| trust_level | copied from source; upgraded when linked to official |
| official_url | |
| published_at, fetched_at, normalized_at, first_matched_at, first_notified_at | latency timestamps |
| raw_record_id | latest raw |
| linked_recall_id | e.g. LLM/community record confirmed by official |
| trace_id, is_test | |

### recall_product
| id | recall_id | brand, product_name, normalized_brand, normalized_name | description | category_id null | catalog_product_ids uuid[] (resolved) |

### recall_product_identifier
| recall_product_id | type | value | normalized_value; index (type, normalized_value) |

### recall_lot_spec
| id | recall_product_id | kind enum(`exact, list, prefix, numeric_range, pattern, all`) | values text[] | range_prefix | range_start bigint | range_end bigint | pattern text | applies_to enum(`lot, serial, model`) | raw_text |

### recall_date_spec
| id | recall_product_id | date_type (`expiry, best_before, manufactured, sold`) | date_from | date_to | raw_text |

### recall_match
| column | notes |
|---|---|
| id | |
| recall_id, user_item_id | UNIQUE |
| household_id | denormalized for RLS |
| recall_product_id | |
| match_level enum | `exact, likely, possible, community, not_affected` |
| score smallint | 0–100 |
| matched_fields jsonb | e.g. `[{"field":"GTIN","value":"..."},{"field":"lot","in":"A100–A250"}]` |
| reason | for not_affected / explanation |
| status enum | `new, confirmed, dismissed, resolved` |
| recall_revision_notified | int — last revision alerted |
| matched_at, rescored_at | |
| trace_id, is_test | |

### recall_match_event
| id | match_id | event (`created, rescored, level_changed, confirmed, dismissed, resolved`) | from/to level, score | actor | at |

---

## 6. Notifications

### notification_event
| id | event_type (`recall.exact, recall.likely, recall.possible, recall.community, recall.updated, expiry.reminder, household.activity, account.notice, test`) | dedupe_key UNIQUE | household_id | payload jsonb | priority | trace_id | created_at |

### notification (range-partitioned by month; never deleted)
| id | event_id | user_id | channel (`inapp, push, email, sms`) | status (`queued, sent, delivered, opened, failed, suppressed, fallback`) | template_id + version | rendered jsonb | provider_ref | attempt_count | error | cost_micros | queued_at | sent_at | delivered_at | opened_at | read_at | fallback_of_id | trace_id | is_test |
UNIQUE(event_id, user_id, channel). In-app inbox = `channel='inapp'` rows.

### notification_preference
| user_id | event_type | channel | enabled | quiet_hours jsonb (`{start:"22:00",end:"07:00"}`) | quiet_hours_apply_to_exact bool | digest enum(`none, daily`) ; PK(user_id, event_type, channel) |

### push_token
| id | user_id | expo_token UNIQUE | platform | device_id | app_version | last_seen_at | invalidated_at |

### opt_out
| channel | address (phone/email) | reason (`stop, unsubscribe, bounce, complaint`) | at |

---

## 7. Community and credits

### community_report
| id | reporter_id | catalog_product_id null | free_text_product jsonb null | description | lot | date_from/date_to | country | evidence (storage paths + url) | status (`pending_checks, open, approved, rejected, linked, duplicate, frozen`) | upvotes, downvotes, flags (cached counts) | community_score numeric | threshold_crossed_at | linked_recall_id | duplicate_of_id | moderated_by, moderated_at, moderation_note |

### community_vote
| report_id, user_id PK | value (+1, -1) | flag_reason null | voter_reputation_snapshot | created_at |

### credit_ledger (append-only)
| id | user_id | amount int | reason (`report_filed, upvote_received, report_confirmed, report_rejected, admin_adjustment, redemption`) | reference_type, reference_id | status (`posted, frozen, reversed`) | created_at ; UNIQUE(reason, reference_id, user_id) for idempotency |
Balance = `SUM(amount) WHERE status='posted'`; `app_user.credits_balance` is a cache refreshed by trigger.

### abuse_signal
| id | kind (`vote_ring, rate_limit, spam`) | subject_ids uuid[] | details jsonb | status | reviewed_by |

---

## 8. Partners

### partner_org
| id | name | slug (unique; names its recall source `partner.<slug>`) | status (`applied, verified, suspended`) | require_review_first_n int | verified_by, verified_at | contact (business) | notes | is_sandbox |

Each organisation gets its own `recall_source` (adapter `push`, trust `verified_manufacturer`, processing `immediate` unless staff change it; `partner.<slug>.sandbox` with `is_test` for sandbox keys). Push sources are left out of the schedule and the quiet-source watchdog.

### partner_brand
| org_id | brand | normalized_brand | approved_by | approved_at |

### partner_credential
| id | org_id | kind (`oauth_client, api_key`) | client_id | secret_hash | scopes text[] | env (`sandbox, production`) | last_used_at | revoked_at |

API keys look like `mera_pk_<client_id>_<64 hex>`; only the SHA-256 of the secret part is stored, and the full key is shown once. Scopes `recalls:write`, `recalls:read`, `coupons:write`, `coupons:read` (keys made before 2026-12-24 have only the recall scopes).

### partner_email_sender  (Phase 3)
| id | org_id | email (lower case; unique among active) | approved_by, approved_at | revoked_at |

### partner_submission  (Phase 3)
| id | org_id | channel (`api, email, console_csv, portal`) | status (`published, held_for_review, rejected`) | source_reference | payload (as received) | sender | credential_id | recall_id | errors | reviewed_by, reviewed_at |

Every recall a manufacturer sends is kept here whatever happened to it.

### partner_member  (2026-12-25)
| id | org_id | email (unique per org, ignoring case, while not removed) | role (`admin, member`) | added_by | created_at | removed_at |

People of a manufacturer who may use the manufacturer portal in the console. Matched by the sign-in email; staff add and remove them (audited). Removing someone ends their access at once.

### Sign-in on a test PC: local_auth_user, local_auth_token, local_auth_email  (2026-12-25)
| local_auth_user: id (becomes app_user.id; an email already in app_user keeps its id) | email (unique, ignoring case) | password_hash (scrypt, null for Google/Microsoft only) | display_name | providers[] | failed_attempts | locked_until | last_sign_in_at |
|---|
| **local_auth_token**: token_hash (SHA-256) PK | user_id | kind (`reset, two_step`) | code_hash | expires_at | used_at |
| **local_auth_email**: id | to_email | subject | body | link | created_at (the emails a real service would have sent) |

Used only by the API's local sign-in (`APP_ENV=development`, no Supabase). Live servers keep accounts in Supabase Auth (`auth.users`) and these tables stay empty. App setting `auth` (public): password_min_length 8, remember_me_days 30, session_hours 12, providers google and microsoft, max_failed_attempts 5, lockout_minutes 15, reset_link_minutes 60.

### Reviews, coupons and feedback (2026-12-24)

**product_review** | id | product_id | user_id | household_id | rating 1–5 | title | body | status (`published, hidden, removed`) | hidden_reason | report_count | is_test | created_at, updated_at |
One review per person per product (`unique(product_id, user_id)`); only people whose household has the product may write one. The name shown is "First L." or "A MERA user" (`reviews.names`).

**product_review_photo** | id | review_id | media_id (→ media_file, kind `review`) | status (`visible, held, rejected`) | screen jsonb (image-model scores) | sort_order |
Held photos are seen only by their author and staff; a rejected photo's file is deleted.

**product_review_report** | review_id | user_id | reason (`offensive, spam, not_this_product, other`) | note | unique per person. At `reviews.auto_hide_reports` reports the review is hidden until staff look.

**coupon** | id | org_id | source_reference (unique per org) | channel (`api, email, console`) | title | offer | description | terms | brand, normalized_brand (an approved brand) | identifiers jsonb (`[{type,value,normalized}]`; empty = whole brand) | code, code_format | promo_code | redeem_url | starts_at, expires_at | countries | audience (`all, recall, emails`) | recall_id (for `recall`) | status (`active, withdrawn`) | is_test |
At least one of code, promo code or link.

**coupon_target** | coupon_id | email_sha256 | — the hashed list for `emails` coupons. Matched against `public.email_sha256(app_user.email)` (an indexed SQL function); addresses are never stored from the list.

**coupon_use** | coupon_id | user_id | used_at | — "I used it", so used coupons sort last. Counts only are shown to staff.

`public.coupon_recipients(coupon_id)` returns (household, person, item) for a coupon: who it reaches and on which item it shows. Nothing about recipients is returned to the manufacturer.

**feedback** | id | user_id | category | first_rating | rating | status (`open, answered, resolved`) | app_version | last_message_at | resolved_at, resolved_by | is_test |
**feedback_message** | id | feedback_id | author (`user, staff`) | author_id | body | created_at |
The first rating is kept so the console can compare it with the rating after staff help.

Settings: `reviews` (public), `moderation.blocked_words`, `moderation.photo_check`, `coupons`, `feedback` (public). Alert kinds `coupon.offer` and `feedback.reply`.

**Public pages (2026-12-25).** Setting `public_site` (public): `enabled`, `indexing` (the launch switch; false until launch), `base_url`, `min_reviews` (1), `review_page_size` (50), `revalidate_seconds` (600), `app_store_url`, `play_store_url`, `ios_app_id` (Safari's app banner; migration 20261226000021). No new tables: a product's public page is built from `catalog_product` (active, not test, not merged) and its `product_review` rows that are published and not test, with photos that are visible. No recall, coupon, household or user data beyond the "First L." name.

### webhook_endpoint / webhook_delivery
| endpoint: id, org_id, url, events text[], secret_ref, is_active |
| delivery: id, endpoint_id, event, payload, status, attempts, last_status_code, next_attempt_at |

---

## 9. Cross-cutting

### audit_log (range-partitioned by month; append-only)
| id | actor_type (`user, staff, partner, system`) | actor_id | action | entity_type | entity_id | before jsonb | after jsonb | ip | user_agent | impersonating_user_id | trace_id | at |

### idempotency_key
| principal_id | key | request_hash | response_status | response_body | created_at | expires_at; PK(principal_id, key) |

### usage_event
| id | kind (`llm_call, external_lookup, sms, email, push`) | provider | units | cost_micros | reference | at |

### source_health_event, admin_alert
| health: source_id, kind (`error, quiet, recovered`), details, at |
| admin_alert: id, kind, severity, entity, message, acknowledged_by, at |

---

## 10. Row-level security summary

| Table group | Policy |
|---|---|
| user_item, recall_match, expiry_reminder, household_* | member of `household_id` (viewers read-only) |
| import_job, media_file, user_item_photo | no client access; the API shows them to members of `household_id` (viewers read-only) |
| notification, notification_preference, push_token, credit_ledger | `user_id = auth.uid()` |
| catalog_product, product_identifier, recall*, config bundle tables | readable by authenticated users (non-test unless user is test); no client writes |
| community_report / vote | read where status visible; write via API only |
| admin/partner/audit tables | no client access; API admin role only |

All writes are performed by the API/domain role (ARCHITECTURE §5.2); RLS is defence in depth for user-scoped reads.

---

## 11. Deletion and anonymization

- `user_item`: `deleted_at` set for that household; matches stay (status `resolved`), no further alerts.
- Account deletion: remove profile PII, auth identity, phone/email, push tokens, email connections and stored receipts/emails; reassign authored catalogue products, community reports and votes to a per-user anonymous tombstone id; keep ledger rows with anonymized user id; remove the user from households (transfer or close households they solely own, after warning).
- Never deleted: catalog_product, recall, recall_product, recall_match, notification, audit_log, credit_ledger.
