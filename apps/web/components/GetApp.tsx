import { SIGN_IN_PATH, type Site } from '@/lib/api';
import { APP_COMING } from '@/lib/content';

/** "Sign up free" (the app in this browser) and the store buttons once the app is in the stores. */
export function GetApp({ site }: { site: Site }) {
  return (
    <>
      <div className="row">
        <a className="button" href={SIGN_IN_PATH}>
          Sign up free
        </a>
        {site.app_store_url && (
          <a className="button" href={site.app_store_url}>
            Download on the App Store
          </a>
        )}
        {site.play_store_url && (
          <a className="button" href={site.play_store_url}>
            Get it on Google Play
          </a>
        )}
      </div>
      {!site.app_store_url && !site.play_store_url && <p className="muted small">{APP_COMING}</p>}
    </>
  );
}
