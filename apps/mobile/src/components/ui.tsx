import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import type { ComponentProps, ReactNode } from 'react';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';
import { colors, s } from './theme';

export type IconName = ComponentProps<typeof Ionicons>['name'];

export function Icon({
  name,
  size = 22,
  color = colors.fg,
}: {
  name: IconName;
  size?: number;
  color?: string;
}) {
  return (
    <Ionicons
      name={name}
      size={size}
      color={color}
      accessibilityElementsHidden
      importantForAccessibility="no"
    />
  );
}

/**
 * Category icons. The category table names a generic icon (`car`, `dairy`, …); this maps it to a glyph.
 * An icon name the app does not know shows a plain box.
 */
const CATEGORY_GLYPHS: Record<string, ComponentProps<typeof MaterialCommunityIcons>['name']> = {
  food: 'food-apple-outline',
  meat: 'food-steak',
  produce: 'carrot',
  packaged: 'package-variant-closed',
  dairy: 'cheese',
  medicine: 'medical-bag',
  rx: 'prescription',
  pill: 'pill',
  supplement: 'pill-multiple',
  baby: 'baby-face-outline',
  bottle: 'baby-bottle-outline',
  baby_food: 'food-variant',
  stroller: 'baby-carriage',
  cosmetics: 'lipstick',
  pet: 'paw',
  vehicle: 'car-side',
  car: 'car',
  tire: 'tire',
  car_seat: 'car-child-seat',
  electronics: 'television',
  appliance: 'washing-machine',
  toy: 'teddy-bear',
  other: 'shape-outline',
};

export function CategoryIcon({
  icon,
  size = 22,
  tone = 'accent',
}: {
  icon: string | null | undefined;
  size?: number;
  tone?: 'accent' | 'danger' | 'warn' | 'muted';
}) {
  const fg = { accent: colors.accent, danger: colors.danger, warn: colors.warn, muted: colors.muted }[tone];
  const bg = {
    accent: colors.accentSoft,
    danger: colors.dangerSoft,
    warn: colors.warnSoft,
    muted: '#eef0f3',
  }[tone];
  const box = size * 2;
  return (
    <View
      style={{
        width: box,
        height: box,
        borderRadius: size * 0.6,
        backgroundColor: bg,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <MaterialCommunityIcons
        name={CATEGORY_GLYPHS[icon ?? ''] ?? 'cube-outline'}
        size={size}
        color={fg}
        accessibilityElementsHidden
        importantForAccessibility="no"
      />
    </View>
  );
}

/** One row of a settings-style menu: icon, label, optional value or detail, and a chevron. */
export function MenuRow({
  icon,
  label,
  detail,
  value,
  onPress,
  danger,
  last,
}: {
  icon: IconName;
  label: string;
  detail?: string;
  value?: string;
  onPress?(): void;
  danger?: boolean;
  last?: boolean;
}) {
  const tint = danger ? colors.danger : colors.fg;
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={[label, value, detail].filter(Boolean).join(', ')}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
        paddingVertical: 13,
        paddingHorizontal: 16,
        minHeight: 52,
        backgroundColor: pressed ? '#f2f4f7' : 'transparent',
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: colors.line,
      })}
    >
      <Icon name={icon} color={danger ? colors.danger : colors.accent} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontSize: 16, color: tint, fontWeight: danger ? '600' : '400' }}>{label}</Text>
        {detail && <Text style={s.muted}>{detail}</Text>}
      </View>
      {value && (
        <Text style={[s.muted, { maxWidth: '45%' }]} numberOfLines={1}>
          {value}
        </Text>
      )}
      {onPress && !danger && <Icon name="chevron-forward" size={18} color={colors.muted} />}
    </Pressable>
  );
}

/** A group of menu rows in one card. */
export function MenuGroup({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <View style={{ gap: 8 }}>
      {title && <Text style={s.section}>{title}</Text>}
      <View style={[s.card, { padding: 0, gap: 0, overflow: 'hidden' }]}>{children}</View>
    </View>
  );
}

/** A big square-ish button with an icon, for the Add screen. */
export function Tile({
  icon,
  title,
  detail,
  onPress,
  primary,
}: {
  icon: IconName;
  title: string;
  detail?: string;
  onPress(): void;
  primary?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={detail ? `${title}. ${detail}` : title}
      onPress={onPress}
      style={({ pressed }) => [
        s.card,
        {
          flexGrow: 1,
          flexBasis: 160,
          minHeight: 120,
          gap: 8,
          opacity: pressed ? 0.85 : 1,
        },
        primary && { backgroundColor: colors.accent, borderColor: colors.accent },
      ]}
    >
      <View
        style={{
          width: 42,
          height: 42,
          borderRadius: 12,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: primary ? 'rgba(255,255,255,0.18)' : colors.accentSoft,
        }}
      >
        <Icon name={icon} color={primary ? '#fff' : colors.accent} />
      </View>
      <Text style={{ fontSize: 16, fontWeight: '700', color: primary ? '#fff' : colors.fg }}>{title}</Text>
      {detail && (
        <Text style={{ fontSize: 13, color: primary ? 'rgba(255,255,255,0.85)' : colors.muted }}>
          {detail}
        </Text>
      )}
    </Pressable>
  );
}

/** A number with a label, for the summary at the top of My items. Tapping it filters. */
export function Stat({
  value,
  label,
  tone,
  selected,
  onPress,
}: {
  value: number;
  label: string;
  tone: 'accent' | 'danger' | 'warn';
  selected?: boolean;
  onPress?(): void;
}) {
  const fg = { accent: colors.accent, danger: colors.danger, warn: colors.warn }[tone];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      accessibilityLabel={`${label}: ${value}`}
      onPress={onPress}
      style={[
        s.card,
        { flex: 1, minWidth: 96, paddingVertical: 12, gap: 2 },
        selected && { borderColor: fg, borderWidth: 2, paddingVertical: 11 },
      ]}
    >
      <Text style={{ fontSize: 24, fontWeight: '800', color: value ? fg : colors.muted }}>{value}</Text>
      <Text style={[s.muted, { fontSize: 13 }]} numberOfLines={2}>
        {label}
      </Text>
    </Pressable>
  );
}

/** A friendly empty state: icon, a sentence, and what to do. */
export function EmptyState({ icon, text, children }: { icon: IconName; text: string; children?: ReactNode }) {
  return (
    <View style={{ alignItems: 'center', gap: 12, paddingVertical: 32, paddingHorizontal: 16 }}>
      <View
        style={{
          width: 72,
          height: 72,
          borderRadius: 36,
          backgroundColor: colors.accentSoft,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon name={icon} size={34} color={colors.accent} />
      </View>
      <Text style={[s.text, { textAlign: 'center', color: colors.muted, maxWidth: 420 }]}>{text}</Text>
      {children}
    </View>
  );
}

/** How many columns of cards fit: one on a phone, two on a tablet or a wide browser. */
export function useColumns(): number {
  const { width } = useWindowDimensions();
  return width >= 700 ? 2 : 1;
}

/** A segmented switch between the sections of a screen (Details, Reviews, Coupons). */
export function Segments<K extends string>({
  value,
  options,
  onChange,
}: {
  value: K;
  options: { key: K; label: string; badge?: string }[];
  onChange(k: K): void;
}) {
  return (
    <View
      accessibilityRole="tablist"
      style={{ flexDirection: 'row', backgroundColor: '#e7eaee', borderRadius: 12, padding: 3, gap: 3 }}
    >
      {options.map((o) => {
        const on = o.key === value;
        return (
          <Pressable
            key={o.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={o.badge ? `${o.label}, ${o.badge}` : o.label}
            onPress={() => onChange(o.key)}
            style={{
              flex: 1,
              minHeight: 40,
              borderRadius: 9,
              alignItems: 'center',
              justifyContent: 'center',
              flexDirection: 'row',
              gap: 5,
              paddingHorizontal: 6,
              backgroundColor: on ? colors.surface : 'transparent',
              boxShadow: on ? '0 1px 3px rgba(16,24,40,0.12)' : undefined,
            }}
          >
            <Text
              style={{ fontSize: 15, fontWeight: on ? '700' : '500', color: on ? colors.fg : colors.muted }}
            >
              {o.label}
            </Text>
            {o.badge && (
              <Text style={{ fontSize: 12, color: on ? colors.accent : colors.muted, fontWeight: '600' }}>
                {o.badge}
              </Text>
            )}
          </Pressable>
        );
      })}
    </View>
  );
}
