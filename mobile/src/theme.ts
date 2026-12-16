import { DarkTheme, type Theme } from 'expo-router';
import { LIQUID_GLASS } from '@/lib/appearance';

/** Same tokens as the web app (frontend/src/index.css, :root / .dark). */
export const colors = {
  background: '#0f0f0f',
  foreground: '#ffffff',
  card: '#1a1a1a',
  primary: '#8b5cf6',
  primaryForeground: '#ffffff',
  secondary: '#2a2a2a',
  muted: '#2a2a2a',
  mutedForeground: '#a3a3a3',
  accent: '#2a2a2a',
  destructive: '#ef4444',
  border: '#2a2a2a',
  input: '#2a2a2a',
  ring: '#8b5cf6',
  /** bg-primary/20: the current row and tile. */
  primaryTint: 'rgba(139,92,246,0.2)',
  /** bg-zinc-800/50: home tiles and the follow pill. */
  surface: 'rgba(39,39,42,0.5)',
} as const;

// Eased alpha every 10%: a linear fade shows a visible edge where the color ends.
const FADE = ['ff', 'f7', 'e6', 'c7', 'a1', '78', '52', '30', '17', '08', '00'];

/** A `#rrggbb` color fading out downwards into whatever is behind it. */
export const fadeGradient = (color: string) =>
  `linear-gradient(to bottom, ${FADE.map((alpha, i) => `${color}${alpha} ${i * 10}%`).join(', ')})`;

/** --radius: 0.5rem, with the web's sm/md/xl offsets. */
// iOS 26 rounds everything more, to sit inside its glass shapes.
export const radius = LIQUID_GLASS
  ? ({ sm: 8, md: 14, lg: 18, xl: 26, full: 999 } as const)
  : ({ sm: 4, md: 6, lg: 8, xl: 12, full: 999 } as const);

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

/** The web uses the system sans stack, so the platform font matches it. */
export const typography = {
  title: { fontSize: 28, fontWeight: '700' },
  heading: { fontSize: 20, fontWeight: '700' },
  body: { fontSize: 16, fontWeight: '400' },
  label: { fontSize: 14, fontWeight: '600' },
  caption: { fontSize: 13, fontWeight: '400' },
} as const;

export const navigationTheme: Theme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    primary: colors.primary,
    background: colors.background,
    card: colors.background,
    text: colors.foreground,
    border: colors.border,
    notification: colors.primary,
  },
};
