import { DarkTheme, type Theme } from 'expo-router';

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

/** The web's CollectionGradientLayout: cover color, a dim middle, the page. */
export const collectionGradient = (accent?: string | null) =>
  `linear-gradient(to bottom, ${accent || '#18181b'} 0%, rgba(20,20,20,0.8) 60%, ${colors.background} 100%)`;

/** --radius: 0.5rem, with the web's sm/md/xl offsets. */
export const radius = { sm: 4, md: 6, lg: 8, xl: 12, full: 999 } as const;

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
