import type { Site } from '@/lib/api';
import { APP_COMING } from '@/lib/content';

/** Store buttons once the app is in the stores (store links are app settings). */
export function GetApp({ site }: { site: Site }) {
  if (!site.app_store_url && !site.play_store_url) return <p className="muted">{APP_COMING}</p>;
  return (
    <div className="row">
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
  );
}
