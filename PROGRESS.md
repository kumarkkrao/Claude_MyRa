# PROGRESS

## Current phase: 0 — Planning (awaiting owner review)

### Done
- ARCHITECTURE.md: stack, pipeline design, API-first approach, config engine, scheduling, security, scale plan, assumptions (A1–A13), open questions (Q1–Q12).
- DATA_MODEL.md: configuration, identity/household, catalogue/item, recall/match, notification, community/credit, partner and cross-cutting tables; RLS and deletion rules.
- SOURCES.md: list of external sources to verify (none verified yet).

### Next (after owner sign-off)
1. Answer open questions Q1–Q12 (ARCHITECTURE.md §13) and provision accounts (A1).
2. Phase 1 — Foundations: monorepo, CI/CD, dev/staging/prod, schema migrations, auth, config tables + loader + bundle endpoint, `can()`, admin console shell.
3. Before Phase 2: verify the three US sources (openFDA food enforcement, CPSC, NHTSA) and Expo Push / Postmark in SOURCES.md.

### Known gaps / risks
- No external source has been verified yet; endpoints, limits and terms in SOURCES.md are unconfirmed.
- Gmail/Outlook OAuth import depends on Google restricted-scope verification (Q8).
- On-device OCR needs an Expo dev client and native plugin (Q7).
- Real-device verification needs owner-installed EAS builds (A13).
