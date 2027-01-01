export interface ImageVariant {
  size: number;
  url: string;
}

export interface Artist {
  _id: string;
  name: string;
  coverAccentHex?: string | null;
  bio?: string;
  images?: ImageVariant[];
  songs: Song[];
  albums: Album[];
  addedAt?: string;

  createdAt: string;
  updatedAt: string;
}
export interface Genre {
  _id: string;
  name: string;
}

export interface Mood {
  _id: string;
  name: string;
}
export interface Song {
  _id: string;
  title: string;
  artist: Artist[];
  albumId: string | null;
  trackNumber?: number | null;
  discNumber?: number | null;
  explicit?: boolean;
  images?: ImageVariant[];
  audioUrl?: string | null;
  instrumentalAudioUrl?: string | null;
  canvasUrl?: string;
  duration: number;
  playCount: number;
  coverAccentHex?: string | null;
  genres?: Genre[];
  moods?: Mood[];
  createdAt: string;
  updatedAt: string;
  albumTitle?: string;
  likedAt?: string;
  addedAt?: string | null;
  /** In a playlist: who added it. null when unknown. */
  addedBy?: PlaylistPerson | null;
  lyrics?: string;
  /** Search only: the lyric line the query matched. */
  lyricsMatch?: string;
  /** In a Jam: who put it in the queue. */
  jamAddedBy?: { id: string; name: string };
}

export interface RecentSearchItem {
  _id: string;
  searchId: string;
  itemType: "Artist" | "Album" | "Playlist" | "User" | "Song";

  name?: string;
  title?: string;
  images?: ImageVariant[];

  artist?: Artist[];
  owner?: User;

  albumId?: string | null;
}

export interface Album {
  _id: string;
  title: string;
  artist: Artist[];
  images?: ImageVariant[];
  releaseYear: number;
  songs: Song[];
  type: string;
  createdAt: string;
  updatedAt: string;
  addedAt?: string;
  coverAccentHex?: string | null;
}

export interface Stats {
  totalSongs: number;
  totalAlbums: number;
  totalUsers: number;
  totalArtists: number;
}

export interface Message {
  _id: string;
  senderId: string;
  receiverId: string;
  content: string;
  createdAt: string;
  updatedAt: string;
  type: "text" | "share";
  isRead: boolean;

  shareDetails?: {
    entityType: "song" | "album" | "playlist";
    entityId: string;
  };
}

export interface User {
  _id: string;
  fullName: string;
  images?: ImageVariant[];
  email: string;
  isAdmin?: boolean;
  playlists?: Playlist[];

  followers: string[];
  followingUsers: string[];
  followingArtists: string[];

  followersCount?: number;
  followingUsersCount?: number;
  followingArtistsCount?: number;
  publicPlaylistsCount?: number;
  showRecentlyListenedArtists?: boolean;
  coverAccentHex?: string | null;

  lastActivity?: {
    songId: string;
    songTitle: string;
    artists: { artistId: string; artistName: string }[];
    albumId: string;
  };
  lastActivityAt?: string;
}

export interface SearchState {
  query: string;
  songs: Song[];
  albums: Album[];
  playlists: Playlist[];
  artists: Artist[];

  users: User[];

  loading: boolean;
  error: string | null;
  setQuery: (q: string) => void;
  search: (q: string) => Promise<void>;
}

export interface UserLibrary {
  userId: string;
  albums: Album[];
}

export type PlaylistKind =
  | "USER_CREATED"
  | "GENRE_MIX"
  | "MOOD_MIX"
  | "PERSONAL_MIX"
  | "ON_REPEAT"
  | "DISCOVER_WEEKLY"
  | "ON_REPEAT_REWIND"
  | "NEW_RELEASES"
  | "RADIO"
  | "LIKED_SONGS";

export type PlaylistPerson = Pick<User, "_id" | "fullName" | "images">;

export interface Playlist {
  _id: string;
  title: string;
  description?: string;
  isPublic: boolean;
  owner: User | null;
  /** People who may add and remove songs: users on the playlist page, ids in lists. */
  collaborators?: (PlaylistPerson | string)[];
  /** User this generated playlist was built for (owner stays null). */
  madeFor?: User | string | null;
  songs: Song[];
  /** Server playlist category (not the library UI discriminator) */
  type?: PlaylistKind;
  images?: ImageVariant[];
  likes?: number;
  createdAt: string;
  updatedAt: string;
  isSystem?: boolean;
  sourceName?: string;
  sourceId?: string;
  localizedNames?: { en?: string; ru?: string; uk?: string };
  lastGeneratedAt?: string;
  coverAccentHex?: string | null;
}

/** What an invite link shows before joining. */
export interface PlaylistInvitePreview
  extends Pick<
    Playlist,
    "_id" | "title" | "images" | "coverAccentHex" | "owner"
  > {
  songCount: number;
  collaboratorCount: number;
  isMember: boolean;
}

export interface HubPreviewCover {
  entityType: "album" | "artist";
  images?: ImageVariant[];
  imagePublicId?: string | null;
  coverAccentHex?: string | null;
}

export interface Hub {
  _id: string;
  /** Genre node or mood context; absent on hubs generated before v2. */
  slug?: string;
  name: string;
  localizedNames?: { en?: string; ru?: string; uk?: string };
  categoryType: "Genre" | "Mood";
  accentColor: string;
  previewCovers?: HubPreviewCover[];
}

export interface HubSectionPayload<T> {
  preview: T[];
  total: number;
  items: T[];
}

export interface HubStyleChip {
  slug: string;
  localizedNames?: Hub["localizedNames"];
  /** Under the chosen language; may be 0. */
  trackCount: number;
}

export interface HubLanguageChip {
  /** A language code, or "none" for instrumentals (`hubpage.languages.*`). */
  code: string;
  /** Under the chosen style; may be 0. */
  trackCount: number;
}

export interface HubFilters {
  style?: string | null;
  language?: string | null;
}

export interface HubNode extends Hub {
  trackCount: number;
  languages: HubLanguageChip[];
  /** Genres only. */
  styles?: HubStyleChip[];
}

export interface HubTreeResponse {
  genres: HubNode[];
  contexts: HubNode[];
}

export interface HubDetailResponse {
  hub: Hub & {
    trackCount: number;
    styles: HubStyleChip[];
    languages: HubLanguageChip[];
  };
  filters: HubFilters;
  /** A shelf per top style; empty once a chip is chosen. */
  styleSections: {
    slug: string;
    localizedNames?: Hub["localizedNames"];
    albums: Album[];
  }[];
  albums: HubSectionPayload<Album>;
  artists: HubSectionPayload<Artist>;
  playlists: HubSectionPayload<Playlist>;
}

export interface BaseLibraryItem {
  _id: string;
  title: string;
  images?: ImageVariant[];
  createdAt: Date;
}

export interface AlbumItem extends BaseLibraryItem {
  type: "album";
  artist: Artist[];
  albumType?: string;
}
export interface PlaylistItem extends BaseLibraryItem {
  type: "playlist";
  owner: User | null;
  playlistKind?: PlaylistKind;
}

export interface FollowedArtistItem extends BaseLibraryItem {
  type: "artist";
  artistId: string;
  addedAt?: string;
}

export type LibraryItem = AlbumItem | PlaylistItem | FollowedArtistItem;
export interface LibraryPlaylist extends Playlist {
  addedAt?: string;
}

/** Row in profile followers/following or home horizontal sections */
export type UserSectionItem = {
  images?: ImageVariant[];
  _id: string;
  name: string;
  itemType: "user";
};

export type DisplayItem =
  | (Song & { itemType: "song" })
  | (Album & { itemType: "album" })
  | (Playlist & { itemType: "playlist" })
  | (Artist & { itemType: "artist" })
  | UserSectionItem;
