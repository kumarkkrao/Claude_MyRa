# SOURCES — external data and provider verification

Rule: nothing below is used until verified (current endpoint, auth, rate limits, terms of use, commercial use allowed). Each entry is filled in, with the date checked and a link to the terms, before its adapter is built.

Status legend: UNVERIFIED · VERIFIED (date) · REJECTED (reason)

## Recall sources
| Region | Source | Phase | Status |
|---|---|---|---|
| US | openFDA food enforcement API | 2 | UNVERIFIED |
| US | openFDA drug / device enforcement APIs | 2–5 | UNVERIFIED |
| US | CPSC Recalls API | 2 | UNVERIFIED |
| US | NHTSA recalls API (vehicles, car seats, tires, equipment) | 2 | UNVERIFIED |
| US | USDA FSIS recalls | 5 | UNVERIFIED |
| US | FDA recall press releases (page/RSS) | 5 | UNVERIFIED |
| CA | Health Canada Recalls and Safety Alerts, CFIA, Transport Canada | 5 | UNVERIFIED |
| EU | Safety Gate, RASFF | 5 | UNVERIFIED |
| UK | FSA alerts, OPSS, MHRA, DVSA | 5 | UNVERIFIED |
| AU/NZ | ACCC Product Safety, FSANZ, TGA, NZ MPI | 5 | UNVERIFIED |

## Product data sources
| Source | Use | Phase | Status |
|---|---|---|---|
| Open Food / Beauty / Pet Food / Products Facts | Catalogue lookup (note ODbL share-alike implications) | 3 | UNVERIFIED |
| openFDA NDC directory | Medicines | 3 | UNVERIFIED |
| NHTSA vPIC | VIN decoding | 3 | UNVERIFIED |
| GS1 registries, UPCitemdb, Barcode Lookup, Go-UPC | Paid external UPC lookup | 3 | UNVERIFIED |

## Delivery and platform providers
| Provider | Use | Phase | Status |
|---|---|---|---|
| Expo Push (APNs/FCM) | Push | 2 | UNVERIFIED |
| Postmark (outbound + inbound) | Email, email import | 2/3 | UNVERIFIED |
| Twilio Messaging + Verify | SMS, phone OTP | 4 | UNVERIFIED |
| RevenueCat, Stripe | Subscriptions | 4 | UNVERIFIED |
| Anthropic API | Receipt/email/page extraction | 3/5 | UNVERIFIED |
| Gmail API / Microsoft Graph (read-only) | Email order import | 3 | UNVERIFIED (verification requirements, see Q8) |
