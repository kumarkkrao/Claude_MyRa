import { StyleSheet } from 'react-native';

export const colors = {
  /** Screen background: a soft grey so white cards stand out. */
  bg: '#f4f6f8',
  surface: '#ffffff',
  fg: '#101828',
  muted: '#5d6676',
  line: '#e3e7ec',
  /** MERA green-blue; 5.5:1 on white (WCAG AA for text). */
  accent: '#0e7064',
  accentSoft: '#e5f3f0',
  danger: '#b42318',
  dangerSoft: '#fdecea',
  warn: '#9a4d00',
  warnSoft: '#fff3df',
  ok: '#067647',
  okSoft: '#e7f6ee',
  chip: '#eef3fb',
};

/** Widest a screen's content grows on a tablet or a browser; wider screens centre it. */
export const MAX_WIDTH = 760;

const shadow = { boxShadow: '0px 1px 3px rgba(16, 24, 40, 0.08)' } as const;

export const s = StyleSheet.create({
  screen: { flexGrow: 1, padding: 16, gap: 12, width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center' },
  h1: { fontSize: 26, fontWeight: '700', color: colors.fg, letterSpacing: -0.3 },
  h2: { fontSize: 17, fontWeight: '700', color: colors.fg, marginTop: 12 },
  text: { fontSize: 16, color: colors.fg },
  muted: { fontSize: 14, color: colors.muted },
  error: { fontSize: 14, color: colors.danger },
  ok: { fontSize: 14, color: colors.ok },
  input: {
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: 12,
    fontSize: 16,
    color: colors.fg,
    minHeight: 48,
  },
  button: {
    backgroundColor: colors.accent,
    borderRadius: 12,
    padding: 14,
    alignItems: 'center',
    minHeight: 48,
    justifyContent: 'center',
  },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  secondary: {
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: 14,
    alignItems: 'center',
    minHeight: 48,
    justifyContent: 'center',
  },
  secondaryText: { color: colors.accent, fontSize: 16, fontWeight: '600' },
  chip: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    minHeight: 40,
    justifyContent: 'center',
  },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  note: {
    backgroundColor: colors.warnSoft,
    borderColor: '#f0c36d',
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
  },
  card: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 16,
    padding: 16,
    gap: 6,
    ...shadow,
  },
  /** A heading above a group of cards or menu rows. */
  section: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.muted,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginTop: 12,
  },
});
