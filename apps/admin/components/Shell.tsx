'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { ENTITY_LABELS } from '@/lib/api';
import { signOut } from '@/lib/session';
import { AuthGate } from './AuthGate';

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
  const link = (href: string, label: string) => (
    <Link key={href} href={href} className={path === href ? 'active' : undefined}>
      {label}
    </Link>
  );
  return (
    <AuthGate>
      {(me) => (
        <div className="shell">
          <nav aria-label="Admin sections">
            <h1>MERA admin</h1>
            {link('/', 'Overview')}
            <div className="group">Configuration</div>
            {CONFIG_ORDER.map((e) => link(`/config/${e}`, ENTITY_LABELS[e] ?? e))}
            <div className="group">Catalogue</div>
            {link('/catalog', 'Products')}
            {link('/catalog/duplicates', 'Duplicate queue')}
            {link('/catalog/import', 'Import CSV')}
            <div className="group">Manufacturers</div>
            {link('/partners', 'Organisations')}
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
            {link('/config/recall-sources', 'Source settings')}
            <div className="group">Governance</div>
            {link('/audit', 'Audit log')}
            <div className="group">Signed in</div>
            <div className="muted" style={{ padding: '0 6px' }}>
              {me.user.email ?? me.user.id}
            </div>
            <div style={{ padding: '4px 6px' }}>
              {me.staff_roles.map((r) => (
                <span key={r} className="pill">
                  {r}
                </span>
              ))}
            </div>
            <button
              style={{ marginTop: 8 }}
              onClick={async () => {
                await signOut();
                location.reload();
              }}
            >
              Sign out
            </button>
          </nav>
          <main>{children}</main>
        </div>
      )}
    </AuthGate>
  );
}
