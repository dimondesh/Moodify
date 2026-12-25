/** The app icons to choose from, on every platform. The choice is this device's. */
export const APP_ICONS = ['default', 'mono', 'mono-inverted', 'studio'] as const;

export type AppIcon = (typeof APP_ICONS)[number];

export const isAppIcon = (value: unknown): value is AppIcon =>
  APP_ICONS.includes(value as AppIcon);

/** Names: translation keys. */
export const APP_ICON_LABELS: Record<AppIcon, string> = {
  default: 'settings.appIcon.default',
  mono: 'settings.appIcon.mono',
  'mono-inverted': 'settings.appIcon.monoInverted',
  studio: 'settings.appIcon.studio',
};
