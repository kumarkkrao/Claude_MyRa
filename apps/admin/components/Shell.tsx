'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { ENTITY_LABELS } from '@/lib/api';
import { MakerContext } from '@/lib/maker';
import { signOut } from '@/lib/session';
import { AuthGate, type Me } from './AuthGate';

/** Pages anyone may open without signing in (the link in a password-reset email). */
const OPEN_PAGES = ['/reset-password'];
const ORG_KEY = 'mera.admin.makerOrg';

const CONFIG_ORDER = [
  'categories',
  'attributes',
  'category-attributes',
  'picklists',
  'picklist-values',
  'validation-rules',
  'feature-flags',
  'plans',
  'entitlements',
  'app-settings',
  'notification-templates',
  'countries',
];

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  if (OPEN_PAGES.includes(path)) return <>{children}</>;
  return <AuthGate>{(me) => <Signed me={me}>{children}</Signed>}</AuthGate>;
}

/**
 * Menus by role: MERA staff see the admin menus (and the portal of any manufacturer they also
 * belong to); manufacturers see only their portal: Recalls, Coupons, Reviews.
 */
function Signed({ me, children }: { me: Me; children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const staff = me.staff_roles.length > 0;
  const [orgId, setOrgId] = useState<string | null>(null);
  useEffect(() => setOrgId(localStorage.getItem(ORG_KEY)), []);
  const org = me.maker_orgs.find((o) => o.id === orgId) ?? me.maker_orgs[0] ?? null;
  const portalOnly = !staff && !path.startsWith('/maker');
  useEffect(() => {
    if (portalOnly) router.replace('/maker/recalls');
  }, [portalOnly, router]);

  const link = (href: string, label: string) => (
    <Link key={href} href={href} className={path === href ? 'active' : undefined}>
      {label}
    </Link>
  );
  return (
    <MakerContext.Provider value={{ orgs: me.maker_orgs, org }}>
      <div className="shell">
        <nav aria-label="Console sections">
          <h1>{staff ? 'MERA admin' : 'MERA for manufacturers'}</h1>
          {staff && (
            <>
              {link('/', 'Overview')}
              <div className="group">Configuration</div>
              {CONFIG_ORDER.map((e) => link(`/config/${e}`, ENTITY_LABELS[e] ?? e))}
              <div className="group">Catalogue</div>
              {link('/catalog', 'Products')}
              {link('/catalog/duplicates', 'Duplicate queue')}
              {link('/catalog/import', 'Import CSV')}
              <div className="group">Manufacturers</div>
              {link('/partners', 'Organisations and people')}
              {link('/partners/submissions', 'Submissions and review')}
              {link('/coupons', 'Coupons')}
              <div className="group">Community</div>
              {link('/reviews', 'Reviews')}
              {link('/feedback', 'Feedback')}
              <div className="group">Pipeline</div>
              {link('/recalls', 'Recalls')}
              {link('/recalls/import', 'Import recalls (CSV)')}
              {link('/sources', 'Sources and runs')}
              {link('/deliveries', 'Deliveries and email outbox')}
              {link('/latency', 'Latency')}
              {link('/alerts', 'Admin alerts')}
              {link('/test', 'Test tools')}
              {link('/test/sign-in-emails', 'Sign-in emails (test)')}
              {link('/config/recall-sources', 'Source settings')}
              <div className="group">Governance</div>
              {link('/audit', 'Audit log')}
            </>
          )}
          {org && (
            <>
              <div className="group">{staff ? 'Manufacturer portal' : 'Your company'}</div>
              {me.maker_orgs.length > 1 ? (
                <select
                  aria-label="Manufacturer"
                  value={org.id}
                  onChange={(e) => {
                    localStorage.setItem(ORG_KEY, e.target.value);
                    setOrgId(e.target.value);
                  }}
                >
                  {me.maker_orgs.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              ) : (
                <div style={{ padding: '0 6px', fontWeight: 600 }}>{org.name}</div>
              )}
              {link('/maker/recalls', 'Recalls')}
              {link('/maker/coupons', 'Coupons')}
              {link('/maker/reviews', 'Reviews')}
            </>
          )}
          <div className="group">Signed in</div>
          <div className="muted" style={{ padding: '0 6px', wordBreak: 'break-all' }}>
            {me.user.email ?? me.user.id}
          </div>
          <div style={{ padding: '4px 6px' }}>
            {me.staff_roles.map((r) => (
              <span key={r} className="pill">
                {r}
              </span>
            ))}
            {!staff && <span className="pill">manufacturer</span>}
          </div>
          <button
            style={{ marginTop: 8 }}
            onClick={async () => {
              await signOut();
              location.href = '/';
            }}
          >
            Sign out
          </button>
        </nav>
        <main>{portalOnly ? null : children}</main>
      </div>
    </MakerContext.Provider>
  );
}
