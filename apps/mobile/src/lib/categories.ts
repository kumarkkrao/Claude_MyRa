import { t, type ConfigBundle } from '@mera/config-engine';
import { language } from '../i18n';

type Category = ConfigBundle['categories'][number];

/** Active categories as a tree: each main category with its sub-categories. */
export function categoryTree(
  bundle: ConfigBundle | null | undefined,
): { root: Category; children: Category[] }[] {
  const active = (bundle?.categories ?? []).filter((c) => c.is_active);
  return active
    .filter((c) => !c.parent_id)
    .map((root) => ({ root, children: active.filter((c) => c.parent_id === root.id) }));
}

/** "Vehicles › Cars and trucks": the category with its parents. */
export function categoryPath(bundle: ConfigBundle | null | undefined, id: string): string {
  const all = bundle?.categories ?? [];
  const names: string[] = [];
  let c = all.find((x) => x.id === id);
  while (c) {
    names.unshift(t(c.name, language, c.key));
    const parent = c.parent_id;
    c = parent ? all.find((x) => x.id === parent) : undefined;
  }
  return names.join(' › ');
}

export function categoryIdByKey(bundle: ConfigBundle | null | undefined, key: string): string | undefined {
  return bundle?.categories.find((c) => c.key === key && c.is_active)?.id;
}
