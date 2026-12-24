import type { FetchFn, PartnerPrincipal } from '@mera/domain';
import type { Sql } from '@mera/db';
import type { MediaStore, PhotoScreener, mediaSigner } from '@mera/media';
import type { OcrEngine } from '@mera/ocr';
import type { Env } from './env.js';

export interface AuthInfo {
  userId: string;
  email: string | null;
  phone: string | null;
  /** Supabase authenticator assurance level: aal1 = password/OTP, aal2 = two-factor. */
  aal: string;
}

export interface AppDeps {
  sql: Sql;
  env: Env;
  /** For outside product databases; tests pass a fake. */
  fetchFn?: FetchFn;
  /** Reads photos; made from the `ocr` setting when not given (tests pass a fake). */
  ocr?: OcrEngine;
  /** Where private photos are kept; a local folder when not given (MEDIA_DIR). */
  media?: MediaStore;
  /** Screens review photos; the open image model when not given (tests pass a fake). */
  screener?: PhotoScreener;
  /** Signs photo and coupon-code links; one for the whole API, made by createApp. */
  signer?: ReturnType<typeof mediaSigner>;
}

export type AppEnv = {
  Variables: {
    traceId: string;
    auth: AuthInfo | undefined;
    /** A manufacturer signed in with an API key (never at the same time as a user). */
    partner: PartnerPrincipal | undefined;
    /** Rate-limit and idempotency principal: user id, or client IP for anonymous calls. */
    principal: string;
    staffRoles: string[];
  };
};
