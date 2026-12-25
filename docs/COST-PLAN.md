# Cost plan: free and local first, then one paid service at a time

Owner decision (2026-12-22): build and test everything that can run for free on the owner's own PC first. Add paid services one at a time, only after the free version works.

How the code supports this:
- Every outside service (email, SMS, push, LLM, product databases, payments, hosting) sits behind an adapter that is **off until its keys are configured**. With no keys, the feature is hidden or falls back (for example, email goes to a local test inbox) and nothing breaks.
- Turning a feature on for users is a configuration change (feature flags and plan entitlements in the admin console), not a code change.

## Stage A: free, on your PC (no accounts needed)

| What | Runs on | Cost |
|---|---|---|
| Database | PostgreSQL installed on Windows | Free |
| Server, worker, admin console | Your PC | Free |
| Phone app | Expo Go on your phones (same Wi-Fi as the PC) | Free |
| Sign-in | Development tokens | Free |
| **Phase 1**: configuration, forms, plans, schedules | All of the above | Free |
| **Phase 2**: items, real US recalls (openFDA food, CPSC, NHTSA), matching, expiry reminders, in-app inbox, test harness | All of the above; the three recall sources are free public government APIs (to be verified in SOURCES.md) | Free |
| Email alerts during testing | The console's email outbox (Deliveries page) keeps every email instead of sending it. Optional: any SMTP server through `SMTP_URL` | Free |
| Push notifications | Expo's push service with a free Expo project id. iPhone: in Expo Go. Android: Expo Go cannot receive push, so a free development build is needed | Free |
| **Phase 3 (free parts)**: barcode and GS1 scanning, label text reading on the phone, Open Food Facts / openFDA NDC / NHTSA VIN lookups, manual and CSV import | On-device and free public databases | Free |

Limit of Stage A: the app works only while your PC is on and the phone is on the same Wi-Fi.

## Stage B: free online tiers (app works anywhere)

| What | Service | Cost |
|---|---|---|
| Database, real sign-in (email codes) | Supabase free plan | Free (pauses after a week without use) |
| Server and worker | A free hosting tier (chosen when we get here) | Free |
| Admin console | Vercel free (Hobby) plan | Free |
| Public website (review pages) | Vercel free (Hobby) plan for testing; the Pro plan (about $20 a month) once it is the business's live site, because Hobby is for non-commercial use. Plus the domain (about $10–20 a year) | Free, then paid at launch |
| Android test builds | Expo EAS free plan (limited builds per month) | Free |
| Error tracking | Sentry free plan | Free |
| Real email | An email provider's free tier (small daily limit) | Free |

## Stage C: paid services, one at a time

Suggested order. Each one is a separate step that you approve, and each can be switched off again.

| # | Service | Unlocks | Typical cost |
|---|---|---|---|
| 1 | Apple Developer Program | iPhone push notifications, TestFlight test builds, Sign in with Apple | About $99 a year |
| 2 | Google Play Console | Android store listing and testing tracks | About $25 once |
| 3 | AI text extraction (LLM API) | Reading receipts, order emails and recall web pages | Pay per use; small at test volumes |
| 4 | SMS (e.g. Twilio) | SMS alerts and phone-number sign-in | Per message and per number |
| 5 | Paid product barcode database | Better coverage than the free databases | Monthly plan |
| 6 | Payments (RevenueCat, Stripe) | Selling Premium | No fixed fee to start; a percentage of revenue |
| 7 | Paid hosting and database plans | More capacity and reliability than the free tiers | Monthly |

Prices are approximate and change. Each will be checked, and the current price written here, before you sign up.
