export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  images?: { size: number; url: string }[];
  coverAccentHex?: string | null;
  isAdmin?: boolean;
  language?: string;
  isAnonymous?: boolean;
  showRecentlyListenedArtists?: boolean;
  requiresOnboarding?: boolean;
  hasPassword?: boolean;
}

/** Backend user document (`/auth/me`, login responses) → client user. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapBackendUser(u: any): AuthUser {
  return {
    id: u._id,
    email: u.email,
    fullName: u.fullName || u.email,
    images: u.images || [],
    coverAccentHex: u.coverAccentHex ?? null,
    language: u.language,
    isAnonymous: u.isAnonymous,
    showRecentlyListenedArtists: u.showRecentlyListenedArtists,
    isAdmin: u.isAdmin,
    hasPassword: u.hasPassword ?? Boolean(u.passwordHash),
    requiresOnboarding: u.requires_onboarding ?? false,
  };
}

/** Login, verify-email and `/auth/me` all answer with this shape. */
export interface AuthResponse {
  token: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  user: any;
}
