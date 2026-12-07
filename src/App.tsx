import { preferenceStorage, finiteSettingNumber, defaultLowPerformanceMode } from "./startupSafety";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AlbumArtworkContext, useAlbumArtwork } from "./albumArtwork";
import { getErrorMessage } from "./errorMessage";
import { downloadDiagnostics, recordDiagnostic } from "./diagnostics";
import { listen } from "@tauri-apps/api/event";
import { register, unregister } from "@tauri-apps/plugin-global-shortcut";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { navidromeClient, navidromeKeys, type LyricLine } from "./data/navidrome";
import { canPlayOriginal } from "./localPlayback";
import { isFlac } from "./flacCompatibility";
import { useFlacCompatibility } from "./useFlacCompatibility";
import facetMark from "./assets/brand/facet.svg";
import { fetchRadioLyrics } from "./data/radioLyrics";
import { sortArtistAlbums, sortAlbumSongs, loadArtistDiscography, type ArtistAlbumOrder, type ArtistPlaybackScope, type DiscographyStart } from "./artistDiscography";
import { matchesArtist, matchesTrackArtist, getArtistAlbums, getArtistAppearances, type ArtistCredit } from "./artistCredits";
import { isKnownArtistPlaceholderUrl, isNavidromeArtistPlaceholder, artistPlaceholder, artistImageNeedsRefresh, canRecheckFailedArtistImage, normalizeArtistImageCache, ARTIST_IMAGE_REFRESH_MS, type ArtistImageCache, type ArtistImageEntry } from "./artistArtwork";
import type { ComponentProps, CSSProperties, FormEvent, KeyboardEvent as ReactKeyboardEvent, MouseEvent, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import * as AlertDialog from "@radix-ui/react-alert-dialog";
import * as ContextMenu from "@radix-ui/react-context-menu";
import * as Dialog from "@radix-ui/react-dialog";
import { deleteLibraryCatalog, readLibraryCatalog, writeLibraryCatalog } from "./libraryCatalog";
import { compareVersions, getCurrentReleaseNotes, getUnreadReleaseNotes, WHATS_NEW_RELEASES, type WhatsNewRelease } from "./whatsNew";
import { advancePlaybackQueue, nextRepeatMode, removeSourceQueueOccurrence, toggleShuffleTraversal, type RepeatMode } from "./playbackQueue";
import {
  armedHistorySwipeDirection,
  cancelHistorySwipe,
  completeHistorySwipe,
  createHistorySwipeState,
  HISTORY_SWIPE_IDLE_MS,
  recordHistorySwipe,
  shouldIgnoreHistorySwipeTarget,
} from "./navigationGesture";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  AlertCircle,
  CalendarDays,
  Check,
  Code2,
  Copy,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  Disc3,
  Download,
  ExternalLink,
  Maximize2,
  History,
  Heart,
  Home,
  Info,
  Library,
  ListMusic,
  Loader2,
  Mic2,
  Music2,
  Pause,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightOpen,
  PanelRightClose,
  Play,
  Plus,
  RadioTower,
  RefreshCw,
  Repeat,
  Search,
  Send,
  Settings,
  Shuffle,
  SkipBack,
  SkipForward,
  Star,
  Square,
  Trash2,
  Menu,
  MessageCircle,
  MoreHorizontal,
  UserRound,
  Volume2,
  VolumeX,
  Waves,
  X,
} from "lucide-react";
import packageJson from "../package.json";
import instrumentSansLicense from "./assets/fonts/OFL.txt?raw";

type LibraryViewMode = "overview" | "albums" | "artists" | "songs" | "playlists" | "recentlyAdded" | "recentlyPlayed" | "recentlyPlayedAlbums" | "favorites";
type View = LibraryViewMode | "nowPlaying" | "radio" | "search" | "settings";
type ColorTheme = "prism" | "ocean" | "orchid" | "evergreen";
type ConnectionStatus = "idle" | "checking" | "connected" | "error";
type LibraryStatus = "idle" | "loading" | "ready" | "error";
type CatalogStatus = "idle" | "hydrating" | "syncing" | "ready" | "stale" | "error";
type AlbumViewMode = "art" | "list";
type ArtistViewMode = "art" | "list";
type HomeShelfViewMode = "art" | "list";
type RightPanelTab = "queue" | "schedule" | "request" | "booth";
type PlaybackPanes = "both" | "queue" | "lyrics";
type LyricsStatus = "idle" | "loading" | "ready" | "empty" | "error";
type DiscordPresenceStatus = "idle" | "connecting" | "connected" | "unavailable";
type SongSortKey = "title" | "artist" | "album" | "duration" | "track";
type SongSortDirection = "asc" | "desc";
type HistorySwipeIndicator = {
  direction: "back" | "forward";
  phase: "idle" | "armed" | "committed" | "cancelled";
};

const LIBRARY_SCAN_POLL_INTERVAL_MS = 5 * 60 * 1000;
const MEDIA_SHORTCUTS = [
  ["MediaPlayPause", "toggle"],
  ["MediaTrackNext", "next"],
  ["MediaTrackPrevious", "previous"],
] as const;

type MediaShortcutAction = (typeof MEDIA_SHORTCUTS)[number][1];

function PrismDialog({
  open,
  onOpenChange,
  children,
  className = "",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className={`modal-backdrop ${className}`.trim()} />
        <Dialog.Content asChild>{children}</Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function PrismAlertDialog({
  open,
  onOpenChange,
  children,
  className = "",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className={`modal-backdrop ${className}`.trim()} />
        <AlertDialog.Content asChild>{children}</AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

function libraryCatalogKey(config: Pick<NavidromeConfig, "serverUrl" | "username">) {
  return `${normalizeServerUrl(config.serverUrl).toLowerCase()}::${config.username.trim().toLowerCase()}`;
}

type AvailableUpdate = {
  version: string;
  releaseUrl: string;
};

function shuffled<T>(items: T[]) {
  const next = [...items];
  for (let index = next.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [next[index], next[swapIndex]] = [next[swapIndex], next[index]];
  }
  return next;
}

function versionParts(version: string) {
  return version.replace(/^v/, "").split(".").map((part) => Number.parseInt(part, 10) || 0);
}

function isVersionNewer(candidate: string, current: string) {
  const candidateParts = versionParts(candidate);
  const currentParts = versionParts(current);
  const length = Math.max(candidateParts.length, currentParts.length);

  for (let index = 0; index < length; index += 1) {
    if ((candidateParts[index] ?? 0) !== (currentParts[index] ?? 0)) {
      return (candidateParts[index] ?? 0) > (currentParts[index] ?? 0);
    }
  }

  return false;
}

function isTauriDesktopApp() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function isMacOSDesktopApp() {
  return isTauriDesktopApp() && /mac/i.test(navigator.platform || navigator.userAgent);
}

function historySwipeTargetTraits(target: EventTarget | null) {
  const element = target instanceof Element ? target : null;
  const isControl = Boolean(element?.closest("input, textarea, select, [contenteditable='true'], [role='slider']"));
  let candidate = element;
  let hasHorizontalScroll = false;

  while (candidate) {
    const { overflowX } = getComputedStyle(candidate);
    if ((overflowX === "auto" || overflowX === "scroll") && candidate.scrollWidth > candidate.clientWidth) {
      hasHorizontalScroll = true;
      break;
    }
    candidate = candidate.parentElement;
  }

  return { isControl, hasHorizontalScroll };
}

function isAppForegrounded() {
  return document.visibilityState === "visible" && document.hasFocus();
}

export type NavidromeConfig = {
  serverUrl: string;
  username: string;
  password: string;
};

type StoredNavidromeConfig = Omit<NavidromeConfig, "password"> & {
  // Present only in installations created before native credential storage.
  password?: string;
};

type AppSettings = {
  lastVolume: number;
  defaultAlbumView: AlbumViewMode;
  defaultArtistView: ArtistViewMode;
  homeShelfView: HomeShelfViewMode;
  analyticsEnabled: boolean;
  analyticsPromptDismissed: boolean;
  discordPresenceEnabled: boolean;
  updateDismissedVersion: string;
  lastSeenWhatsNewVersion: string;
  coverWashEnabled: boolean;
  colorTheme: ColorTheme;
  lowPerformanceMode: boolean;
  showSharedPlaylists: boolean;
  radioStationUrl: string;
  radioStationUrls: string[];
  radioStationNames: Record<string, string>;
  trackTransitionSeconds: number;
  flacCompatibility: boolean;
};

const colorThemes: Array<{ id: ColorTheme; label: string; description: string; swatches: [string, string, string] }> = [
  { id: "prism", label: "Facet", description: "Teal, pale blue and periwinkle", swatches: ["#59A99E", "#ADC8DE", "#898FBD"] },
  { id: "ocean", label: "Ocean", description: "Blue and sea-glass", swatches: ["#73c7f2", "#397ec4", "#5dc6b2"] },
  { id: "orchid", label: "Orchid", description: "Violet and rose", swatches: ["#d3a5f7", "#ba5b92", "#8765c5"] },
  { id: "evergreen", label: "Evergreen", description: "Fern and amber", swatches: ["#a9d88a", "#3f8b72", "#d3aa57"] },
];

export type Album = {
  id: string;
  name: string;
  artist: string;
  artistId?: string;
  /** Album-level credits, including every co-primary artist. */
  artists?: ArtistCredit[];
  albumArtists?: ArtistCredit[];
  albumArtist?: string;
  coverArt?: string;
  songCount?: number;
  year?: number;
  created?: string;
  changed?: string;
};

export type Artist = {
  id: string;
  name: string;
  coverArt?: string;
  albumCount?: number;
  musicBrainzId?: string;
};

export type ArtistInfo = {
  biography?: string;
  musicBrainzId?: string;
  lastFmUrl?: string;
  smallImageUrl?: string;
  mediumImageUrl?: string;
  largeImageUrl?: string;
  similarArtist?: Artist[];
};

export type LibraryData = {
  albums: Album[];
  recentAlbums: Album[];
  recentlyPlayedAlbums: Album[];
  frequentAlbums: Album[];
  playlists: Playlist[];
  favorites: {
    artists: Artist[];
    albums: Album[];
    songs: Song[];
  };
};

type CachedLibraryData = LibraryData & { artists?: Artist[] };

export type SearchResults = {
  artists: Artist[];
  albums: Album[];
  songs: Song[];
  playlists: Playlist[];
};

export type Song = {
  contentType?: string;
  suffix?: string;
  id: string;
  title: string;
  albumId?: string;
  artistId?: string;
  /** Track performance credits; these do not establish album ownership. */
  artists?: ArtistCredit[];
  albumArtists?: ArtistCredit[];
  albumArtist?: string;
  artist?: string;
  album?: string;
  coverArt?: string;
  duration?: number;
  track?: number;
  discNumber?: number;
  playCount?: number;
  played?: string;
};

type ListeningSource =
  | { type: "album"; id: string; name: string; coverArt?: string; artist?: string }
  | { type: "playlist"; id: string; name: string; coverArt?: string };

type ListeningHistoryEntry = {
  id: string;
  song: Song;
  playedAt: string;
  playedSeconds: number;
  completed: boolean;
  source: ListeningSource | "library";
};

export type Playlist = {
  id: string;
  name: string;
  songCount?: number;
  duration?: number;
  owner?: string;
  comment?: string;
  public?: boolean;
  created?: string;
  changed?: string;
  coverArt?: string;
};

export type AlbumDetail = Album & {
  song?: Song[];
};

export type PlaylistDetail = Playlist & {
  entry?: Song[];
};

export type ArtistDetail = Artist & {
  album?: Album[];
  info?: ArtistInfo | null;
  topSong?: Song[];
};

type DetailSelection =
  | { type: "album"; data: AlbumDetail }
  | { type: "artist"; data: ArtistDetail }
  | { type: "playlist"; data: PlaylistDetail }
  | null;

type BrowserSnapshot = {
  activeView: View;
  detailSelection: DetailSelection;
};

type PrismHistoryState = {
  prismSnapshot: BrowserSnapshot;
};

type SongContextMenuState = {
  song: Song;
  songs: Song[];
} | null;

type LibraryContextMenuState =
  | { type: "album"; item: Album }
  | { type: "artist"; item: Artist }
  | { type: "playlist"; item: Playlist }
  | null;

export type FavoriteKind = "song" | "album" | "artist";
type FavoriteIds = {
  songs: Set<string>;
  albums: Set<string>;
  artists: Set<string>;
};
export type PlaylistDetailsUpdate = {
  name: string;
  comment: string;
  public: boolean;
};

type PlaybackSnapshot = {
  queue: Song[];
  sourceQueue: Song[];
  currentIndex: number;
  position: number;
  shuffleEnabled: boolean;
  repeatMode: RepeatMode;
};

type RadioTrack = {
  title?: string;
  artist?: string;
  album?: string;
  year?: number;
  duration?: number;
  subsonic_id?: string;
  coverArt?: string;
  coverUrl?: string;
  requestedBy?: string;
  startedAt?: string;
  endedAt?: string;
  timestamp?: number;
};

export type RadioLikeStatus = {
  enabled?: boolean;
  songId?: string | null;
  liked?: boolean;
  count?: number;
  ok?: boolean;
  alreadyLiked?: boolean;
  error?: string;
};

export type RadioStationState = {
  lyrics?: { enabled?: boolean };
  nowPlaying?: RadioTrack | null;
  now_playing?: RadioTrack;
  current?: RadioTrack;
  track?: RadioTrack;
  upcoming?: RadioTrack[];
  queue?: RadioTrack[] | { upcoming?: RadioTrack[]; current?: RadioTrack };
  history?: RadioTrack[];
  listeners?: number | { count?: number; current?: number; total?: number };
  activeShow?: { name?: string; persona?: { name?: string } };
  dj?: { name?: string };
  context?: {
    stationName?: string;
    station?: { name?: string };
  };
  station?: { name?: string };
  stream?: { bufferSeconds?: number | null; bitrate?: number | string | null; format?: string | null; mount?: string | null };
  streamOnline?: boolean | null;
  nowPlayingKnown?: boolean;
  status?: string;
  state?: string;
};

type RadioSessionTurn = {
  t?: string | number;
  role?: string;
  kind?: string;
  text?: string;
};

export type RadioSessionPayload = {
  messages?: RadioSessionTurn[];
};

type RadioStationLocale = "en-GB" | "en-US";

type RadioSchedulePersona = { id?: string; name?: string; tagline?: string };
type RadioScheduleShow = { id?: string; name?: string; topic?: string; mood?: string; personaId?: string; guestPersonaIds?: string[] };

export type RadioSchedulePayload = {
  personas?: RadioSchedulePersona[];
  shows?: RadioScheduleShow[];
  schedule?: Record<string, Array<string | null>>;
  timezone?: string | null;
  locale?: RadioStationLocale;
};

type RadioNowPlayingResponse = {
  nowPlaying?: RadioTrack | null;
  context?: RadioStationState["context"] | null;
  dj?: RadioStationState["dj"] | null;
  activeShow?: RadioStationState["activeShow"] | null;
  listeners?: RadioStationState["listeners"];
  stream?: RadioStationState["stream"];
  streamOnline?: boolean | null;
};

type RadioRequestStatus = "pending" | "resolved" | "failed" | "unknown";

export type RadioRequestResult = {
  success: boolean;
  pending?: boolean;
  ack?: string;
  track?: RadioTrack;
  queuePosition?: number;
  requestId?: string;
  requestText?: string;
  message?: string;
  status?: RadioRequestStatus;
};

type RadioStatus = "idle" | "checking" | "ready" | "playing" | "error";

const STORAGE_KEY = "prism-player.navidrome";
const SETTINGS_KEY = "prism-player.settings";
const LAST_PLAYED_TRACK_KEY = "prism-player.lastPlayedTrack";
const PLAYBACK_STATE_KEY = "prism-player.playbackState";
const LISTENING_HISTORY_KEY = "prism-player.listeningHistory";
const RIGHT_PANEL_OPEN_KEY = "prism-player.rightPanelOpen";
const PLAYBACK_SPLIT_KEY = "prism-player.playbackSplit";
const PLAYBACK_PANES_KEY = "prism-player.playbackPanes";
const LIBRARY_EXPANDED_KEY = "prism-player.libraryExpanded";
const SIDEBAR_COLLAPSED_KEY = "prism-player.sidebarCollapsed";
const SIDEBAR_WIDTH_KEY = "prism-player.sidebarWidth";
const SIDEBAR_MIN_WIDTH = 208;
const SIDEBAR_MAX_WIDTH = 360;
const SIDEBAR_DEFAULT_WIDTH = 248;
const RIGHT_SIDEBAR_WIDTH_KEY = "prism-player.rightSidebarWidth";
const RIGHT_SIDEBAR_MIN_WIDTH = 280;
const RIGHT_SIDEBAR_MAX_WIDTH = 520;
const RIGHT_SIDEBAR_DEFAULT_WIDTH = 338;
const INSTALL_ID_KEY = "prism-player.installId";
const ANALYTICS_LAST_PING_KEY = "prism-player.analyticsLastPing";
const PRISM_RELEASES_URL = "https://github.com/kylejschultz/prism-player/releases/latest";
const PRISM_LATEST_RELEASE_API = "https://api.github.com/repos/kylejschultz/prism-player/releases/latest";
const PRISM_REPOSITORY_URL = "https://github.com/kylejschultz/prism-player";
const PRISM_DISCORD_URL = "https://discord.gg/hzeAqu7EwF";
const APP_VERSION = packageJson.version;
const APP_COMMIT_SHA = __APP_COMMIT_SHA__;
const BEACON_ENDPOINT = "https://beacon.kjschultz.com/ping";
const CLIENT_ID = "PrismPlayer";
const HAVE_FUTURE_DATA = 3;
const RADIO_RECONNECT_BASE_MS = 750;
const RADIO_RECONNECT_MAX_MS = 30_000;
const RADIO_REQUEST_POLL_INTERVAL_MS = 1500;
const RADIO_REQUEST_POLL_DEADLINE_MS = 60_000;
const API_VERSION = "1.16.1";

const emptyConfig: NavidromeConfig = {
  serverUrl: "",
  username: "",
  password: "",
};

const emptySearchResults: SearchResults = {
  artists: [],
  albums: [],
  songs: [],
  playlists: [],
};

const emptyArtists: Artist[] = [];

const emptyLibraryData: LibraryData = {
  albums: [],
  recentAlbums: [],
  recentlyPlayedAlbums: [],
  frequentAlbums: [],
  playlists: [],
  favorites: {
    artists: [],
    albums: [],
    songs: [],
  },
};

const defaultSettings: AppSettings = {
  lastVolume: 0.82,
  defaultAlbumView: "art",
  defaultArtistView: "list",
  homeShelfView: "list",
  analyticsEnabled: false,
  analyticsPromptDismissed: false,
  discordPresenceEnabled: false,
  updateDismissedVersion: "",
  lastSeenWhatsNewVersion: "",
  coverWashEnabled: true,
  colorTheme: "prism",
  lowPerformanceMode: defaultLowPerformanceMode(),
  showSharedPlaylists: true,
  radioStationUrl: "",
  radioStationUrls: [],
  radioStationNames: {},
  trackTransitionSeconds: 0,
  flacCompatibility: false,
};

const ALPHABET = ["#", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];

type AlphaGroup<T> = {
  letter: string;
  items: T[];
};

function alphaSectionId(prefix: string, letter: string) {
  return `${prefix}-${letter === "#" ? "num" : letter}`;
}

function scrollElementWithin(container: HTMLElement, target: HTMLElement, block: "start" | "center" = "start") {
  const containerRect = container.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const targetTop = targetRect.top - containerRect.top + container.scrollTop;
  const pinnedHeader = container.querySelector<HTMLElement>(".library-browser-heading");
  const offset = block === "center" ? (container.clientHeight - targetRect.height) / 2
    : container.matches(".library-browser-content") ? 0 : Math.max(52, (pinnedHeader?.offsetHeight ?? 0) + 12);

  container.scrollTo({
    top: Math.max(0, targetTop - offset),
    behavior: "smooth",
  });
}

function getAlphaKey(value: string) {
  const first = value.trim().charAt(0).toUpperCase();
  return /^[A-Z]$/.test(first) ? first : "#";
}

function groupByAlpha<T>(items: T[], getLabel: (item: T) => string): AlphaGroup<T>[] {
  const buckets = new Map<string, T[]>();

  for (const item of [...items].sort((a, b) => getLabel(a).localeCompare(getLabel(b)))) {
    const letter = getAlphaKey(getLabel(item));
    buckets.set(letter, [...(buckets.get(letter) ?? []), item]);
  }

  return ALPHABET.map((letter) => ({ letter, items: buckets.get(letter) ?? [] })).filter((group) => group.items.length);
}

function getViewLabel(view: View) {
  const labels: Record<View, string> = {
    overview: "Home",
    albums: "Albums",
    artists: "Artists",
    songs: "Songs",
    playlists: "Playlists",
    recentlyAdded: "Recently added",
    recentlyPlayedAlbums: "Recently played albums",
    recentlyPlayed: "Recently Played",
    favorites: "Favorites",
    nowPlaying: "Now Playing",
    radio: "Radio",
    search: "Search",
    settings: "Settings",
  };

  return labels[view];
}

function getArtistImageUrl(info?: ArtistInfo | null) {
  return [info?.largeImageUrl, info?.mediumImageUrl, info?.smallImageUrl]
    .find((url) => url && !isKnownArtistPlaceholderUrl(url)) || null;
}

function cleanBiography(value?: string) {
  if (!value) return "";
  const document = new DOMParser().parseFromString(value, "text/html");
  return document.body.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

function getSafeExternalUrl(value?: string) {
  if (!value) return null;

  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function getMusicBrainzArtistUrl(musicBrainzId?: string) {
  const normalizedId = musicBrainzId?.trim();
  return normalizedId && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(normalizedId)
    ? `https://musicbrainz.org/artist/${normalizedId}`
    : null;
}

function getArtistTopSongs(artist: ArtistDetail, librarySongs: Song[], listeningHistory: ListeningHistoryEntry[]) {
  const albumIds = new Set((artist.album ?? []).map((album) => album.id));
  const navidromeTopSongs = [...new Map((artist.topSong ?? []).map((song) => [song.id, song])).values()];
  const navidromeTopSongIds = new Set(navidromeTopSongs.map((song) => song.id));
  const libraryCandidates = librarySongs.filter((song) =>
    matchesArtist(song, artist) ||
    (!song.artist && !song.artists?.length && albumIds.has(song.albumId ?? "")),
  );
  const fallbackSongs = [...new Map(libraryCandidates
    .filter((song) => !navidromeTopSongIds.has(song.id))
    .map((song) => [song.id, song])).values()];
  const localListens = new Map<string, number>();

  listeningHistory.forEach((entry) => {
    localListens.set(entry.song.id, (localListens.get(entry.song.id) ?? 0) + 1);
  });

  const hasPlayCounts = fallbackSongs.some((song) => Number.isFinite(song.playCount));
  const hasLocalListens = fallbackSongs.some((song) => (localListens.get(song.id) ?? 0) > 0);

  fallbackSongs.sort((left, right) => {
    if (hasPlayCounts) {
      const countDifference = (right.playCount ?? -1) - (left.playCount ?? -1);
      if (countDifference) return countDifference;
    } else if (hasLocalListens) {
      const listenDifference = (localListens.get(right.id) ?? 0) - (localListens.get(left.id) ?? 0);
      if (listenDifference) return listenDifference;
    }

    const playedDifference = (right.played ?? "").localeCompare(left.played ?? "");
    return playedDifference || left.title.localeCompare(right.title) || (left.album ?? "").localeCompare(right.album ?? "") || left.id.localeCompare(right.id);
  });

  // Navidrome's getTopSongs response is already ranked. Keep that ordering
  // authoritative, then fill any short response from real library play data.
  return [...navidromeTopSongs, ...fallbackSongs].slice(0, 5);
}

function readStoredConfig(): StoredNavidromeConfig | null {
  try {
    const raw = preferenceStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredNavidromeConfig;
    if (!parsed.serverUrl || !parsed.username) return null;
    return {
      serverUrl: parsed.serverUrl,
      username: parsed.username,
      password: parsed.password,
    };
  } catch {
    return null;
  }
}

function loadStoredConfig(): NavidromeConfig | null {
  // Browser previews deliberately do not persist a Navidrome password.
  return null;
}

function writeStoredConfig(config: NavidromeConfig) {
  const stored: StoredNavidromeConfig = { serverUrl: config.serverUrl, username: config.username };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
}

async function storeNativePassword(password: string) {
  if (!isTauriDesktopApp()) return;
  await invoke("set_navidrome_password", { password });
}

async function clearNativePassword() {
  if (!isTauriDesktopApp()) return;
  await invoke("clear_navidrome_password");
}

async function loadNativeStoredConfig(): Promise<NavidromeConfig | null> {
  const stored = readStoredConfig();
  if (!stored) return null;

  if (!isTauriDesktopApp()) return null;

  const password = await invoke<string | null>("get_navidrome_password");
  if (password) return { ...stored, password };

  // One-time migration for versions that saved the password in localStorage.
  if (!stored.password) return null;
  await storeNativePassword(stored.password);
  writeStoredConfig({ ...stored, password: stored.password });
  return { ...stored, password: stored.password };
}

function clampNumber(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function normalizeRadioStationList(values: Array<string | undefined | null>) {
  const stations: string[] = [];

  values.forEach((value) => {
    const normalized = normalizeStationUrl(value ?? "");
    if (normalized && !stations.includes(normalized)) stations.push(normalized);
  });

  return stations;
}

function normalizeRadioStationNames(values: Record<string, string> | undefined, stations: string[]) {
  const names: Record<string, string> = {};

  Object.entries(values ?? {}).forEach(([stationUrl, name]) => {
    const origin = normalizeStationUrl(stationUrl);
    const normalizedName = name.trim();
    if (origin && stations.includes(origin) && normalizedName) names[origin] = normalizedName;
  });

  return names;
}

function loadStoredSettings(): AppSettings {
  try {
    const raw = preferenceStorage.getItem(SETTINGS_KEY);
    if (!raw) return defaultSettings;
    const parsed = JSON.parse(raw) as Partial<AppSettings> & { defaultVolume?: number };
    const activeStation = normalizeStationUrl(parsed.radioStationUrl ?? "");
    const radioStationUrls = normalizeRadioStationList([...(parsed.radioStationUrls ?? []), activeStation]);

    return {
      lastVolume: finiteSettingNumber(parsed.lastVolume ?? parsed.defaultVolume, defaultSettings.lastVolume, 0, 1),
      defaultAlbumView: parsed.defaultAlbumView === "list" ? "list" : "art",
      defaultArtistView: parsed.defaultArtistView === "art" ? "art" : "list",
      homeShelfView: parsed.homeShelfView === "art" ? "art" : "list",
      analyticsEnabled: Boolean(parsed.analyticsEnabled),
      analyticsPromptDismissed: Boolean(parsed.analyticsPromptDismissed),
      discordPresenceEnabled: Boolean(parsed.discordPresenceEnabled),
      updateDismissedVersion: typeof parsed.updateDismissedVersion === "string" ? parsed.updateDismissedVersion : "",
      lastSeenWhatsNewVersion: typeof parsed.lastSeenWhatsNewVersion === "string" ? parsed.lastSeenWhatsNewVersion : "",
      coverWashEnabled: parsed.coverWashEnabled ?? defaultSettings.coverWashEnabled,
      colorTheme: colorThemes.some((theme) => theme.id === parsed.colorTheme) ? parsed.colorTheme as ColorTheme : defaultSettings.colorTheme,
      lowPerformanceMode: typeof parsed.lowPerformanceMode === "boolean" ? parsed.lowPerformanceMode : defaultSettings.lowPerformanceMode,
      showSharedPlaylists: parsed.showSharedPlaylists ?? defaultSettings.showSharedPlaylists,
      radioStationUrl: activeStation || radioStationUrls[0] || defaultSettings.radioStationUrl,
      radioStationUrls,
      radioStationNames: normalizeRadioStationNames(parsed.radioStationNames, radioStationUrls),
      trackTransitionSeconds: finiteSettingNumber(parsed.trackTransitionSeconds, defaultSettings.trackTransitionSeconds, 0, 12),
      flacCompatibility: parsed.flacCompatibility === true,
    };
  } catch {
    return defaultSettings;
  }
}

function getInstallId() {
  try {
    const existing = preferenceStorage.getItem(INSTALL_ID_KEY);
    if (existing) return existing;
    const installId = crypto.randomUUID();
    preferenceStorage.setItem(INSTALL_ID_KEY, installId);
    return installId;
  } catch {
    return "unknown-install";
  }
}

function getRuntimePlatform() {
  const userAgentData = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData;
  return userAgentData?.platform || navigator.platform || "unknown";
}

async function getRuntimeArch() {
  if (!isTauriDesktopApp()) return "unknown";

  try {
    const architecture = await invoke<string>("get_native_architecture");
    if (architecture === "arm64" || architecture === "x64") return architecture;
  } catch {
    // Analytics stays best-effort when native runtime details are unavailable.
  }

  return "unknown";
}

function isDevRuntime() {
  return Boolean((import.meta as ImportMeta & { env?: { DEV?: boolean } }).env?.DEV);
}

function getLibraryStats(libraryData?: LibraryData, artistCount?: number) {
  if (!libraryData) return {};

  return {
    artist_count: artistCount,
    album_count: libraryData.albums.length,
    song_count: libraryData.albums.reduce((total, album) => total + (album.songCount ?? 0), 0),
  };
}

async function sendAnalyticsPing(libraryData?: LibraryData, artistCount?: number) {
  const isDev = isDevRuntime();

  await fetch(BEACON_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      project: "prism-player",
      install_id: getInstallId(),
      version: APP_VERSION,
      arch: await getRuntimeArch(),
      timestamp: new Date().toISOString(),
      channel: isDev ? "dev" : "release",
      os: getRuntimePlatform(),
      dev: isDev,
      ...getLibraryStats(libraryData, artistCount),
    }),
  });
}

function loadLastPlayedTrack() {
  try {
    const raw = preferenceStorage.getItem(LAST_PLAYED_TRACK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Song>;
    return typeof parsed.id === "string" && typeof parsed.title === "string" ? (parsed as Song) : null;
  } catch {
    return null;
  }
}

function loadListeningHistory(): ListeningHistoryEntry[] {
  try {
    const raw = preferenceStorage.getItem(LISTENING_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];

    return parsed.filter((entry): entry is ListeningHistoryEntry => {
      if (!entry || typeof entry !== "object") return false;
      const value = entry as Partial<ListeningHistoryEntry>;
      return (
        typeof value.id === "string" &&
        isStoredSong(value.song) &&
        typeof value.playedAt === "string" &&
        Number.isFinite(value.playedSeconds) &&
        typeof value.completed === "boolean" &&
        (value.source === "library" || isListeningSource(value.source))
      );
    });
  } catch {
    return [];
  }
}

function isListeningSource(source: unknown): source is ListeningSource {
  if (!source || typeof source !== "object") return false;
  const value = source as Partial<ListeningSource>;
  return (value.type === "album" || value.type === "playlist") && typeof value.id === "string" && typeof value.name === "string";
}

function albumListeningSource(song: Song): ListeningSource | "library" {
  return song.albumId && song.album
    ? { type: "album", id: song.albumId, name: song.album, coverArt: song.coverArt, artist: song.artist }
    : "library";
}

function createListeningHistoryId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `listen-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function isStoredSong(value: unknown): value is Song {
  return Boolean(
    value &&
      typeof value === "object" &&
      typeof (value as Partial<Song>).id === "string" &&
      typeof (value as Partial<Song>).title === "string",
  );
}

function sameSongIds(first: Song[], second: Song[]) {
  if (first.length !== second.length) return false;
  const counts = new Map<string, number>();
  first.forEach((song) => counts.set(song.id, (counts.get(song.id) ?? 0) + 1));
  second.forEach((song) => counts.set(song.id, (counts.get(song.id) ?? 0) - 1));
  return [...counts.values()].every((count) => count === 0);
}

function playbackSnapshotForSingleTrack(track: Song): PlaybackSnapshot {
  return {
    queue: [track],
    sourceQueue: [track],
    currentIndex: 0,
    position: 0,
    shuffleEnabled: false,
    repeatMode: "off",
  };
}

function loadPlaybackSnapshot(): PlaybackSnapshot | null {
  try {
    const raw = preferenceStorage.getItem(PLAYBACK_STATE_KEY);
    if (!raw) {
      const lastPlayedTrack = loadLastPlayedTrack();
      return lastPlayedTrack ? playbackSnapshotForSingleTrack(lastPlayedTrack) : null;
    }
    const parsed = JSON.parse(raw) as Partial<PlaybackSnapshot>;
    const queue = Array.isArray(parsed.queue) ? parsed.queue.filter(isStoredSong) : [];
    const storedSourceQueue = Array.isArray(parsed.sourceQueue) ? parsed.sourceQueue.filter(isStoredSong) : [];
    const sourceQueue = sameSongIds(queue, storedSourceQueue) ? storedSourceQueue : queue;
    const currentIndex = Math.round(finiteSettingNumber(parsed.currentIndex, 0, 0, Math.max(queue.length - 1, 0)));
    const position = finiteSettingNumber(parsed.position, 0, 0, 24 * 60 * 60);
    const shuffleEnabled = parsed.shuffleEnabled === true;
    const repeatMode = parsed.repeatMode === "all" || parsed.repeatMode === "one" ? parsed.repeatMode : "off";

    return queue.length ? { queue, sourceQueue, currentIndex, position, shuffleEnabled, repeatMode } : null;
  } catch {
    const lastPlayedTrack = loadLastPlayedTrack();
    return lastPlayedTrack ? playbackSnapshotForSingleTrack(lastPlayedTrack) : null;
  }
}

function loadStoredBoolean(key: string, fallback: boolean) {
  try {
    const raw = preferenceStorage.getItem(key);
    if (raw == null) return fallback;
    return raw === "true";
  } catch {
    return fallback;
  }
}

function loadStoredNumber(key: string, fallback: number, min: number, max: number) {
  try {
    return finiteSettingNumber(preferenceStorage.getItem(key), fallback, min, max);
  } catch {
    return fallback;
  }
}

function normalizeServerUrl(value: string) {
  return value.trim().replace(/\/+$/, "");
}

function hasUrlScheme(value: string) {
  return /^[a-z][a-z\d+.-]*:\/\//i.test(value);
}

function getServerUrlCandidates(value: string) {
  const normalized = normalizeServerUrl(value);

  if (!normalized || hasUrlScheme(normalized)) {
    return normalized ? [normalized] : [];
  }

  return [`https://${normalized}`, `http://${normalized}`];
}

function buildNavidromeUrl(config: NavidromeConfig, endpoint: string, params: Record<string, string | string[]>) {
  const url = new URL(`${normalizeServerUrl(config.serverUrl)}/rest/${endpoint}.view`);
  url.searchParams.set("u", config.username);
  url.searchParams.set("p", config.password);
  url.searchParams.set("v", API_VERSION);
  url.searchParams.set("c", CLIENT_ID);
  url.searchParams.set("f", "json");

  Object.entries(params).forEach(([key, value]) => {
    if (Array.isArray(value)) {
      value.forEach((item) => url.searchParams.append(key, item));
      return;
    }

    url.searchParams.set(key, value);
  });

  return url;
}

function buildCoverArtUrl(config: NavidromeConfig, coverArt?: string, size = "420") {
  if (!coverArt) return null;
  return buildNavidromeUrl(config, "getCoverArt", { id: coverArt, size }).toString();
}

function normalizeStationUrl(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const candidate = hasUrlScheme(trimmed) ? trimmed : `https://${trimmed}`;

  try {
    return new URL(candidate).origin;
  } catch {
    return "";
  }
}

function buildRadioApiUrl(stationUrl: string, endpoint: string) {
  return `${normalizeStationUrl(stationUrl)}/api/${endpoint.replace(/^\/+/, "")}`;
}

function buildRadioStreamUrl(stationUrl: string) {
  return `${normalizeStationUrl(stationUrl)}/stream.mp3`;
}

function buildRadioCoverUrl(stationUrl: string, track: RadioTrack | null) {
  const origin = normalizeStationUrl(stationUrl);
  if (!origin || !track) return null;

  if (track.coverUrl) {
    try {
      return new URL(track.coverUrl, origin).toString();
    } catch {
      return track.coverUrl;
    }
  }

  const coverId = track.coverArt ?? track.subsonic_id;
  return coverId ? `${origin}/api/cover/${encodeURIComponent(coverId)}` : null;
}

function normalizeRadioTrackMetadata(track: RadioTrack): RadioTrack {
  const artist = track.artist?.trimEnd();
  const title = track.title?.trim();

  // Some station metadata sources split a parenthesized feature credit at its
  // opening parenthesis, producing `Artist (` and `Title feat. Guest)`. Put
  // that credit back with the artist before rendering it anywhere in Prism.
  const splitFeature = artist?.endsWith("(") && title?.match(/^(.+?)\s+((?:feat\.?|ft\.?|featuring)\s+.+)\)$/i);
  if (!splitFeature) return track;

  return {
    ...track,
    artist: `${artist} ${splitFeature[2]})`,
    title: splitFeature[1]?.trim() ?? title,
  };
}

function normalizeRadioTracks(tracks: RadioTrack[] | undefined) {
  return tracks?.map(normalizeRadioTrackMetadata);
}

function normalizeRadioStateMetadata(state: RadioStationState): RadioStationState {
  return {
    ...state,
    nowPlaying: state.nowPlaying ? normalizeRadioTrackMetadata(state.nowPlaying) : state.nowPlaying,
    now_playing: state.now_playing ? normalizeRadioTrackMetadata(state.now_playing) : state.now_playing,
    current: state.current ? normalizeRadioTrackMetadata(state.current) : state.current,
    track: state.track ? normalizeRadioTrackMetadata(state.track) : state.track,
    upcoming: normalizeRadioTracks(state.upcoming),
    history: normalizeRadioTracks(state.history),
    queue: Array.isArray(state.queue)
      ? normalizeRadioTracks(state.queue)
      : state.queue
        ? {
            ...state.queue,
            current: state.queue.current ? normalizeRadioTrackMetadata(state.queue.current) : state.queue.current,
            upcoming: normalizeRadioTracks(state.queue.upcoming),
          }
        : state.queue,
  };
}

function firstRadioTrack(state: RadioStationState | null): RadioTrack | null {
  if (!state) return null;
  if (state.nowPlayingKnown) return state.nowPlaying ?? null;
  if (state.nowPlaying) return state.nowPlaying;
  if (state.now_playing) return state.now_playing;
  if (state.current) return state.current;
  if (state.track) return state.track;
  if (!Array.isArray(state.queue) && state.queue?.current) return state.queue.current;
  return null;
}

function upcomingRadioTracks(state: RadioStationState | null): RadioTrack[] {
  if (!state) return [];
  if (Array.isArray(state.upcoming)) return state.upcoming;
  if (!Array.isArray(state.queue) && Array.isArray(state.queue?.upcoming)) return state.queue.upcoming;
  if (Array.isArray(state.queue)) return state.queue;
  return [];
}

function previousRadioTracks(state: RadioStationState | null): RadioTrack[] {
  if (!state || !Array.isArray(state.history)) return [];
  return state.history;
}

function radioListenerCount(state: RadioStationState | null): number | null {
  const listeners = state?.listeners;
  if (typeof listeners === "number") return listeners;
  if (!listeners) return null;
  return listeners.count ?? listeners.current ?? listeners.total ?? null;
}

function formatRadioStreamLabel(bitrate: number | string | null | undefined, format: string | null | undefined) {
  const rawFormat = format?.trim().toLowerCase();
  const normalizedFormat = !rawFormat || rawFormat === "audio/mpeg" || rawFormat === "mpeg" ? "MP3" : rawFormat.toUpperCase();
  if (bitrate == null || bitrate === "") return normalizedFormat;

  const parsedBitrate = typeof bitrate === "string" ? Number.parseFloat(bitrate) : bitrate;
  const bitrateText =
    Number.isFinite(parsedBitrate)
      ? `${parsedBitrate > 1000 ? Math.round(parsedBitrate / 1000) : parsedBitrate} kbps`
      : String(bitrate).replace(/\s*kbps$/i, " kbps");
  return `${normalizedFormat} / ${bitrateText}`;
}

function radioStationName(state: RadioStationState | null, stationUrl: string, savedName?: string) {
  return (
    savedName ||
    state?.context?.stationName ||
    state?.context?.station?.name ||
    state?.station?.name ||
    (stationUrl ? new URL(normalizeStationUrl(stationUrl)).host : "Subwave")
  );
}

function radioTurnTimeMs(turn: RadioSessionTurn | null) {
  if (!turn?.t) return null;
  const parsed = new Date(turn.t).getTime();
  return Number.isFinite(parsed) ? parsed : null;
}

function relativeRadioTurnTime(turn: RadioSessionTurn | null) {
  const turnMs = radioTurnTimeMs(turn);
  if (turnMs == null) return "just now";
  const diffSeconds = Math.max(0, Math.floor((Date.now() - turnMs) / 1000));
  if (diffSeconds < 1) return "now";
  if (diffSeconds < 60) return `${diffSeconds}s ago`;
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) return `${diffMinutes}m ago`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  return `${Math.floor(diffHours / 24)}d ago`;
}

function latestRadioVoiceLine(session: RadioSessionPayload | null, track: RadioTrack | null) {
  const messages = session?.messages ?? [];
  const trackStartMs = radioTrackStartedAtMs(track, null);

  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const turn = messages[index];
    if (turn?.role !== "segment") continue;
    const text = turn.text?.trim();
    if (!text) continue;

    const turnMs = radioTurnTimeMs(turn);
    const belongsToTrack = trackStartMs == null || turnMs == null || turnMs >= trackStartMs - 45_000;
    const fresh = turnMs == null || Date.now() - turnMs <= 5 * 60 * 1000;
    if (belongsToTrack && fresh) return turn;
  }

  return null;
}

function radioBoothTurnKey(turn: RadioSessionTurn) {
  return `${turn.t ?? ""}:${turn.role ?? ""}:${turn.kind ?? ""}:${turn.text ?? ""}`;
}

function radioSpokenBoothLines(session: RadioSessionPayload | null) {
  return (session?.messages ?? []).filter((turn) => turn.role === "segment" && Boolean(turn.text?.trim()));
}

function mergeRadioBoothHistory(previous: RadioSessionTurn[], session: RadioSessionPayload | null) {
  const seen = new Set(previous.map(radioBoothTurnKey));
  const next = [...previous];

  for (const turn of radioSpokenBoothLines(session)) {
    const key = radioBoothTurnKey(turn);
    if (seen.has(key)) continue;
    seen.add(key);
    next.push(turn);
  }

  return next.slice(-24);
}

function radioScheduleItems(schedule: RadioSchedulePayload | null, nowMs: number) {
  if (!schedule?.schedule) return [];
  const { day, hour } = zonedDayHour(new Date(nowMs), schedule.timezone);
  const shows = schedule.shows ?? [];
  const personas = schedule.personas ?? [];
  const locale = schedule.locale ?? "en-US";
  const items: Array<{
    key: string;
    time: string;
    showName: string;
    djName: string;
    detail: string;
    isCurrent: boolean;
  }> = [];
  let previousShowId: string | null | undefined = undefined;

  for (let offset = 0; offset < 24 && items.length < 4; offset += 1) {
    const absoluteHour = hour + offset;
    const nextDay = (day + Math.floor(absoluteHour / 24)) % 7;
    const nextHour = absoluteHour % 24;
    const dayGrid = radioScheduleDay(schedule, nextDay);
    const showId = Array.isArray(dayGrid) ? dayGrid[nextHour] ?? null : null;
    if (!showId || showId === previousShowId) {
      previousShowId = showId;
      continue;
    }

    const show = shows.find((candidate) => candidate.id === showId);
    const persona = show?.personaId ? personas.find((candidate) => candidate.id === show.personaId) : null;
    const detail = offset === 0 ? persona?.tagline || show?.mood || "" : "";
    items.push({
      key: `${nextDay}-${nextHour}-${showId}`,
      time: offset === 0 ? "Now" : formatStationHour(nextHour, locale),
      showName: show?.name ?? "Autonomous",
      djName: persona?.name ?? "",
      detail,
      isCurrent: offset === 0,
    });
    previousShowId = showId;
  }

  return items;
}

function sameRadioTrack(first: RadioTrack | null | undefined, second: RadioTrack | null | undefined) {
  if (!first || !second) return false;
  if (first.subsonic_id && second.subsonic_id) return first.subsonic_id === second.subsonic_id;
  return Boolean(first.title && second.title && first.title === second.title && (first.artist ?? "") === (second.artist ?? ""));
}

function parseRadioTimestampMs(value: string | number | undefined | null) {
  if (value == null) return null;
  if (typeof value === "number") {
    const ms = value < 10_000_000_000 ? value * 1000 : value;
    return Number.isFinite(ms) ? ms : null;
  }

  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function radioTrackStartedAtMs(track: RadioTrack | null, state: RadioStationState | null) {
  const directStart = parseRadioTimestampMs(track?.startedAt ?? track?.timestamp);
  if (directStart != null) return directStart;

  const currentStart = sameRadioTrack(track, state?.current) ? parseRadioTimestampMs(state?.current?.startedAt ?? state?.current?.timestamp) : null;
  return currentStart;
}

function radioTrackElapsedSeconds(track: RadioTrack | null, state: RadioStationState | null, nowMs: number) {
  const startedAt = radioTrackStartedAtMs(track, state);
  if (startedAt == null) return 0;

  const bufferSeconds = clampNumber(Number(state?.stream?.bufferSeconds ?? 0), 0, 60);
  const elapsed = Math.floor((nowMs - (startedAt + bufferSeconds * 1000)) / 1000);
  const duration = track?.duration ?? 0;
  return Math.max(0, duration > 0 ? Math.min(elapsed, duration) : elapsed);
}

function radioListenerBufferMs(state: RadioStationState | null) {
  return clampNumber(Number(state?.stream?.bufferSeconds ?? 0), 0, 60) * 1000;
}

function radioTrackAudibleAtMs(track: RadioTrack | null, state: RadioStationState | null) {
  const startedAt = radioTrackStartedAtMs(track, state);
  return startedAt == null ? null : startedAt + radioListenerBufferMs(state);
}

function listenerAlignedRadioState(nextState: RadioStationState, previousState: RadioStationState | null, nowMs: number) {
  const nextTrack = firstRadioTrack(nextState);
  const previousTrack = firstRadioTrack(previousState);
  const audibleAt = radioTrackAudibleAtMs(nextTrack, nextState);

  if (!nextTrack || !previousTrack || sameRadioTrack(nextTrack, previousTrack) || audibleAt == null || audibleAt <= nowMs) {
    return { state: nextState, promoteAt: null };
  }

  const upcoming = upcomingRadioTracks(nextState);
  const heldUpcoming = upcoming.some((track) => sameRadioTrack(track, nextTrack)) ? upcoming : [nextTrack, ...upcoming];

  return {
    state: {
      ...nextState,
      nowPlaying: previousTrack,
      nowPlayingKnown: true,
      current: previousTrack,
      track: previousTrack,
      upcoming: heldUpcoming,
      history: previousState?.history ?? nextState.history,
      queue: Array.isArray(nextState.queue) ? heldUpcoming : { ...(typeof nextState.queue === "object" && nextState.queue ? nextState.queue : {}), current: previousTrack, upcoming: heldUpcoming },
    },
    promoteAt: audibleAt,
  };
}

function padHour(value: number) {
  return value < 10 ? `0${value}` : String(value);
}

function formatStationHour(hour: number, locale: RadioStationLocale = "en-US") {
  const normalizedHour = ((hour % 24) + 24) % 24;
  if (locale === "en-US") {
    const suffix = normalizedHour < 12 ? "AM" : "PM";
    return `${normalizedHour % 12 || 12}:00 ${suffix}`;
  }
  return `${padHour(normalizedHour)}:00`;
}

function splitFeaturedTitle(title: string) {
  const match = title.match(/\s+((?:feat\.?|ft\.?|featuring)\s+.+)$/i);
  if (match?.index) {
    return {
      main: title.slice(0, match.index).trim(),
      feature: match[1]?.trim() ?? "",
    };
  }

  const liveParenthetical = title.match(/\s+(\((?=[^)]*\blive\b)[^)]+\))$/i);
  if (liveParenthetical?.index) {
    return {
      main: title.slice(0, liveParenthetical.index).trim(),
      feature: liveParenthetical[1]?.replace(/^\((.*)\)$/, "$1").trim() ?? "",
    };
  }

  const liveSuffix = title.match(/\s+(?:[-–—]\s*)?((?:live)(?:\s+(?:at|from|in)\b)?.+)$/i);
  if (liveSuffix?.index) {
    return {
      main: title.slice(0, liveSuffix.index).trim(),
      feature: liveSuffix[1]?.trim() ?? "",
    };
  }

  const parentheticalSuffix = title.match(/\s+((?:\([^)]*\)\s*)+)$/);
  if (parentheticalSuffix?.index) {
    const qualifiers = [...parentheticalSuffix[1].matchAll(/\(([^)]*)\)/g)]
      .map((match) => match[1]?.trim())
      .filter((qualifier): qualifier is string => Boolean(qualifier));
    if (qualifiers.length) {
      return {
        main: title.slice(0, parentheticalSuffix.index).trim(),
        feature: qualifiers.join(" · "),
      };
    }
  }

  return {
    main: title,
    feature: "",
  };
}

function zonedDayHour(date: Date, timezone?: string | null) {
  if (!timezone) return { day: date.getDay(), hour: date.getHours() };

  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      weekday: "short",
      hour: "numeric",
      hour12: false,
    }).formatToParts(date);
    const dayName = parts.find((part) => part.type === "weekday")?.value ?? "";
    const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(dayName);
    const hour = Number(parts.find((part) => part.type === "hour")?.value ?? date.getHours());
    return { day: day >= 0 ? day : date.getDay(), hour: hour === 24 ? 0 : hour };
  } catch {
    return { day: date.getDay(), hour: date.getHours() };
  }
}

function radioScheduleDay(schedule: RadioSchedulePayload | null, day: number) {
  return schedule?.schedule?.[String(day)] ?? schedule?.schedule?.[day] ?? null;
}

function radioShowTiming(schedule: RadioSchedulePayload | null, nowMs: number) {
  const grid = schedule?.schedule;
  if (!schedule || !grid) return null;

  const { day, hour } = zonedDayHour(new Date(nowMs), schedule.timezone);
  const dayGrid = radioScheduleDay(schedule, day);
  if (!Array.isArray(dayGrid)) return null;

  const currentShowId = dayGrid[hour] ?? null;
  let endHour = hour;
  while (endHour + 1 < 24 && (dayGrid[endHour + 1] ?? null) === currentShowId) endHour++;

  const shows = schedule.shows ?? [];
  const currentShow = currentShowId ? shows.find((show) => show.id === currentShowId) ?? null : null;
  const locale = schedule.locale ?? "en-US";
  let nextShow: RadioScheduleShow | null = null;
  let nextShowHour: number | null = null;

  for (let offset = 1; offset <= 24 * 7; offset += 1) {
    const nextHourAbsolute = hour + offset;
    const nextDay = (day + Math.floor(nextHourAbsolute / 24)) % 7;
    const nextHour = nextHourAbsolute % 24;
    const nextGrid = radioScheduleDay(schedule, nextDay);
    const nextShowId = Array.isArray(nextGrid) ? nextGrid[nextHour] ?? null : null;
    if (nextShowId !== currentShowId) {
      nextShow = nextShowId ? shows.find((show) => show.id === nextShowId) ?? null : null;
      nextShowHour = nextHour;
      break;
    }
  }

  return {
    currentShow,
    until: `Until ${formatStationHour(endHour + 1, locale)}`,
    nextShow,
    nextShowAt: nextShowHour == null ? null : formatStationHour(nextShowHour, locale),
  };
}

async function fetchRadioJson<T>(stationUrl: string, endpoint: string): Promise<T> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 8000);

  try {
    const response = await fetch(buildRadioApiUrl(stationUrl, endpoint), {
      cache: "no-store",
      signal: controller.signal,
    });

    if (!response.ok) throw new Error("That address answered, but not like a Subwave station.");
    const data = (await response.json()) as T;
    if (!data || typeof data !== "object") throw new Error("That station response was not readable.");
    return data;
  } finally {
    window.clearTimeout(timeout);
  }
}

async function submitRadioRequest(stationUrl: string, text: string, name: string): Promise<RadioRequestResult> {
  const origin = normalizeStationUrl(stationUrl);
  if (!origin) throw new Error("Enter a valid Subwave station URL.");
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 10000);

  try {
    const response = await fetch(buildRadioApiUrl(origin, "request"), {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, name }),
      signal: controller.signal,
    });
    const data = (await response.json().catch(() => ({}))) as Partial<RadioRequestResult> & { error?: string };
    if (!response.ok) {
      return { success: false, message: data.message ?? data.error ?? "The booth could not take that request." };
    }
    return data as RadioRequestResult;
  } finally {
    window.clearTimeout(timeout);
  }
}

async function fetchRadioRequestStatus(stationUrl: string, requestId: string): Promise<RadioRequestResult | null> {
  const origin = normalizeStationUrl(stationUrl);
  if (!origin) throw new Error("Enter a valid Subwave station URL.");
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 8000);

  try {
    const response = await fetch(buildRadioApiUrl(origin, `request/${encodeURIComponent(requestId)}`), {
      cache: "no-store",
      signal: controller.signal,
    });
    if (response.status === 404) return { success: false, status: "unknown" };
    return (await response.json()) as RadioRequestResult;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timeout);
  }
}

async function fetchRadioLikeStatus(stationUrl: string): Promise<RadioLikeStatus | null> {
  const origin = normalizeStationUrl(stationUrl);
  if (!origin) return null;

  try {
    const response = await fetch(buildRadioApiUrl(origin, "like"), { cache: "no-store" });
    return (await response.json()) as RadioLikeStatus;
  } catch {
    return null;
  }
}

async function submitRadioLike(stationUrl: string, songId: string): Promise<RadioLikeStatus | null> {
  const origin = normalizeStationUrl(stationUrl);
  if (!origin || !songId) return null;

  try {
    const response = await fetch(buildRadioApiUrl(origin, "like"), {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ songId }),
    });
    return (await response.json()) as RadioLikeStatus;
  } catch {
    return null;
  }
}

async function fetchRadioSchedule(stationUrl: string): Promise<RadioSchedulePayload> {
  const origin = normalizeStationUrl(stationUrl);
  if (!origin) throw new Error("Enter a valid Subwave station URL.");
  return fetchRadioJson<RadioSchedulePayload>(origin, "schedule");
}

async function fetchRadioSession(stationUrl: string): Promise<RadioSessionPayload> {
  const origin = normalizeStationUrl(stationUrl);
  if (!origin) throw new Error("Enter a valid Subwave station URL.");
  return fetchRadioJson<RadioSessionPayload>(origin, "session");
}

async function fetchRadioState(stationUrl: string): Promise<RadioStationState> {
  const origin = normalizeStationUrl(stationUrl);
  if (!origin) throw new Error("Enter a valid Subwave station URL.");

  const [state, nowPlayingResponse] = await Promise.all([
    fetchRadioJson<RadioStationState>(origin, "state"),
    fetchRadioJson<RadioNowPlayingResponse>(origin, "now-playing").catch(() => null),
  ]);

  if (!nowPlayingResponse) return normalizeRadioStateMetadata(state);

  const stateTrack = firstRadioTrack(state);
  const nowPlaying = nowPlayingResponse.nowPlaying ?? null;
  const mergedNowPlaying = nowPlaying && stateTrack && sameRadioTrack(stateTrack, nowPlaying) ? { ...stateTrack, ...nowPlaying } : nowPlaying;

  return normalizeRadioStateMetadata({
    ...state,
    nowPlaying: mergedNowPlaying,
    nowPlayingKnown: true,
    context: nowPlayingResponse.context ?? state.context,
    dj: nowPlayingResponse.dj ?? state.dj,
    activeShow: nowPlayingResponse.activeShow ?? state.activeShow,
    listeners: nowPlayingResponse.listeners ?? state.listeners,
    stream: nowPlayingResponse.stream ?? state.stream,
    streamOnline: nowPlayingResponse.streamOnline ?? state.streamOnline,
  });
}

// Transitional compatibility helpers. New call sites use data/navidrome.ts;
// this block will be deleted once #118's persistent catalog lands on top of it.
/* eslint-disable @typescript-eslint/no-unused-vars */
async function navidromeRequest<T>(
  config: NavidromeConfig,
  endpoint: string,
  params: Record<string, string | string[]> = {},
): Promise<T> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 10000);

  try {
    const response = await fetch(buildNavidromeUrl(config, endpoint, params), {
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`Server returned HTTP ${response.status}.`);
    }

    const body = await response.json();
    const subsonic = body["subsonic-response"];

    if (!subsonic) {
      throw new Error("Response was not a Subsonic API payload.");
    }

    if (subsonic.status === "failed") {
      throw new Error(subsonic.error?.message ?? "Navidrome rejected the request.");
    }

    return subsonic as T;
  } finally {
    window.clearTimeout(timeout);
  }
}

async function fetchNavidromeProfileName(config: NavidromeConfig) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 10000);

  try {
    const response = await fetch(`${normalizeServerUrl(config.serverUrl)}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: config.username, password: config.password }),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Server returned HTTP ${response.status}.`);

    const profile = (await response.json()) as { name?: string };
    return profile.name?.trim() ?? "";
  } finally {
    window.clearTimeout(timeout);
  }
}

async function resolveNavidromeConfig(config: NavidromeConfig) {
  const candidates = getServerUrlCandidates(config.serverUrl);
  let lastError: unknown = null;

  for (const serverUrl of candidates) {
    const nextConfig = { ...config, serverUrl };

    try {
      await navidromeRequest(nextConfig, "ping");
      return nextConfig;
    } catch (error) {
      lastError = error;
    }
  }

  if (candidates.length > 1) {
    throw new Error(`Could not reach Navidrome over HTTPS or HTTP. ${getErrorMessage(lastError)}`);
  }

  throw lastError instanceof Error ? lastError : new Error("Could not reach Navidrome.");
}

type NavidromeScanStatus = {
  scanning?: boolean;
  lastScan?: string | number;
};

async function fetchNavidromeScanStatus(config: NavidromeConfig): Promise<NavidromeScanStatus | null> {
  const response = await navidromeRequest<{ scanStatus?: NavidromeScanStatus }>(config, "getScanStatus");
  return response.scanStatus ?? null;
}

function scanTimestamp(lastScan: NavidromeScanStatus["lastScan"]) {
  if (lastScan == null) return null;
  return String(lastScan);
}

function scanHasAdvanced(previous: string, next: string) {
  const previousTime = Number.isFinite(Number(previous)) ? Number(previous) : Date.parse(previous);
  const nextTime = Number.isFinite(Number(next)) ? Number(next) : Date.parse(next);

  if (Number.isFinite(previousTime) && Number.isFinite(nextTime)) return nextTime > previousTime;
  return previous !== next;
}

async function fetchLibrary(config: NavidromeConfig): Promise<CachedLibraryData> {
  const [albums, recentAlbumResponse, recentlyPlayedResponse, frequentAlbumResponse, artistResponse, playlistResponse, starredResponse] = await Promise.all([
    fetchAlbumLibrary(config),
    navidromeRequest<{ albumList2?: { album?: Album[] } }>(config, "getAlbumList2", {
      type: "newest",
      size: "60",
    }),
    navidromeRequest<{ albumList2?: { album?: Album[] } }>(config, "getAlbumList2", {
      type: "recent",
      size: "60",
    }),
    navidromeRequest<{ albumList2?: { album?: Album[] } }>(config, "getAlbumList2", {
      type: "frequent",
      size: "60",
    }),
    navidromeRequest<{ artists?: { index?: Array<{ artist?: Artist[] }> } }>(config, "getArtists"),
    navidromeRequest<{ playlists?: { playlist?: Playlist[] } }>(config, "getPlaylists").catch(() => null),
    navidromeRequest<{
      starred2?: {
        artist?: Artist[];
        album?: Album[];
        song?: Song[];
      };
    }>(config, "getStarred2").catch(() => null),
  ]);

  return {
    albums,
    recentAlbums: recentAlbumResponse.albumList2?.album ?? [],
    recentlyPlayedAlbums: recentlyPlayedResponse.albumList2?.album ?? [],
    frequentAlbums: frequentAlbumResponse.albumList2?.album ?? [],
    artists: artistResponse.artists?.index?.flatMap((index) => index.artist ?? []) ?? [],
    playlists: playlistResponse?.playlists?.playlist ?? [],
    favorites: {
      artists: starredResponse?.starred2?.artist ?? [],
      albums: starredResponse?.starred2?.album ?? [],
      songs: starredResponse?.starred2?.song ?? [],
    },
  };
}

async function fetchAlbumLibrary(config: NavidromeConfig): Promise<Album[]> {
  const albums: Album[] = [];
  const size = 500;

  for (let offset = 0; offset < 5000; offset += size) {
    const response = await navidromeRequest<{ albumList2?: { album?: Album[] } }>(config, "getAlbumList2", {
      type: "alphabeticalByName",
      size: String(size),
      offset: String(offset),
    });
    const page = response.albumList2?.album ?? [];
    albums.push(...page);
    if (page.length < size) break;
  }

  return albums;
}

async function fetchAlbumDetail(config: NavidromeConfig, albumId: string): Promise<AlbumDetail> {
  const response = await navidromeRequest<{ album: AlbumDetail }>(config, "getAlbum", { id: albumId });
  return response.album;
}

async function fetchSongLibrary(
  config: NavidromeConfig,
  albums: Album[],
  onProgress?: (completed: number, total: number, songs: number) => void,
  onSongs?: (songs: Song[]) => void,
) {
  const songs: Song[] = [];
  const batchSize = 10;

  for (let index = 0; index < albums.length; index += batchSize) {
    const batch = albums.slice(index, index + batchSize);
    const details = await Promise.all(batch.map((album) => navidromeClient.album(config, album.id)));
    songs.push(...details.flatMap((album) => album.song ?? []));
    onProgress?.(Math.min(index + batch.length, albums.length), albums.length, songs.length);
    onSongs?.(sortSongs(songs, "title", "asc"));
  }

  return songs.sort((left, right) => `${left.title}\u0000${left.artist ?? ""}`.localeCompare(`${right.title}\u0000${right.artist ?? ""}`));
}

async function fetchArtistDetail(config: NavidromeConfig, artistId: string): Promise<ArtistDetail> {
  const [artistResponse, infoResponse] = await Promise.all([
    navidromeRequest<{ artist: ArtistDetail }>(config, "getArtist", { id: artistId }),
    navidromeRequest<{ artistInfo2?: ArtistInfo }>(config, "getArtistInfo2", { id: artistId }).catch(() => null),
  ]);

  const topSongsResponse = await navidromeRequest<{ topSongs?: { song?: Song[] } }>(config, "getTopSongs", {
    artist: artistResponse.artist.name,
    count: "20",
  }).catch(() => null);

  return {
    ...artistResponse.artist,
    info: infoResponse?.artistInfo2 ?? null,
    topSong: topSongsResponse?.topSongs?.song ?? [],
  };
}

async function fetchPlaylistDetail(config: NavidromeConfig, playlistId: string): Promise<PlaylistDetail> {
  const response = await navidromeRequest<{ playlist: PlaylistDetail }>(config, "getPlaylist", { id: playlistId });
  return response.playlist;
}

async function createPlaylist(config: NavidromeConfig, name: string, songs: Song[] = []) {
  await navidromeRequest(config, "createPlaylist", {
    name,
    songId: songs.map((song) => song.id),
  });
}

async function updatePlaylistDetails(config: NavidromeConfig, playlistId: string, details: PlaylistDetailsUpdate) {
  await navidromeRequest(config, "updatePlaylist", {
    playlistId,
    name: details.name,
    comment: details.comment,
    public: String(details.public),
  });
}

async function deletePlaylist(config: NavidromeConfig, playlistId: string) {
  await navidromeRequest(config, "deletePlaylist", { id: playlistId });
}

async function removePlaylistSong(config: NavidromeConfig, playlistId: string, index: number) {
  await navidromeRequest(config, "updatePlaylist", {
    playlistId,
    songIndexToRemove: String(index),
  });
}

async function replacePlaylistSongs(config: NavidromeConfig, playlist: PlaylistDetail, songs: Song[]) {
  const currentSongs = playlist.entry ?? [];
  await navidromeRequest(config, "updatePlaylist", {
    playlistId: playlist.id,
    name: playlist.name,
    comment: playlist.comment ?? "",
    public: String(Boolean(playlist.public)),
    songIndexToRemove: currentSongs.map((_, index) => String(currentSongs.length - index - 1)),
    songIdToAdd: songs.map((song) => song.id),
  });
}

async function addSongsToPlaylist(config: NavidromeConfig, playlistId: string, songs: Song[]) {
  await navidromeRequest(config, "updatePlaylist", {
    playlistId,
    songIdToAdd: songs.map((song) => song.id),
  });
}

async function setNavidromeFavorite(config: NavidromeConfig, kind: FavoriteKind, id: string, favorite: boolean) {
  const params: Record<string, string> =
    kind === "song" ? { id } : kind === "album" ? { albumId: id } : { artistId: id };

  await navidromeRequest(config, favorite ? "star" : "unstar", params);
}

async function scrobbleSong(config: NavidromeConfig, song: Song) {
  await navidromeRequest(config, "scrobble", {
    id: song.id,
    time: String(Date.now()),
    submission: "true",
  });
}

async function fetchSearchResults(config: NavidromeConfig, query: string): Promise<SearchResults> {
  const [response, playlistResponse] = await Promise.all([
    navidromeRequest<{
      searchResult3?: {
        artist?: Artist[];
        album?: Album[];
        song?: Song[];
      };
    }>(config, "search3", {
      query,
      artistCount: "12",
      albumCount: "18",
      songCount: "40",
    }),
    navidromeRequest<{ playlists?: { playlist?: Playlist[] } }>(config, "getPlaylists").catch(() => null),
  ]);

  const normalizedQuery = query.toLocaleLowerCase();
  const playlists =
    playlistResponse?.playlists?.playlist
      ?.filter((playlist) => playlist.name.toLocaleLowerCase().includes(normalizedQuery))
      .slice(0, 20) ?? [];

  return {
    artists: response.searchResult3?.artist ?? [],
    albums: response.searchResult3?.album ?? [],
    songs: response.searchResult3?.song ?? [],
    playlists,
  };
}

/* eslint-enable @typescript-eslint/no-unused-vars */
function formatDuration(seconds?: number) {
  if (!seconds || !Number.isFinite(seconds)) return "-:--";
  const wholeSeconds = Math.max(0, Math.floor(seconds));
  if (wholeSeconds >= 60 * 60) {
    const hours = Math.floor(wholeSeconds / (60 * 60));
    const minutes = Math.floor((wholeSeconds % (60 * 60)) / 60);
    return minutes ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  const minutes = Math.floor(wholeSeconds / 60);
  const remainingSeconds = wholeSeconds % 60;
  return `${minutes}:${remainingSeconds.toString().padStart(2, "0")}`;
}

function sortSongs(songs: Song[], key: SongSortKey, direction: SongSortDirection) {
  const factor = direction === "asc" ? 1 : -1;
  return [...songs].sort((left, right) => {
    if (key === "duration") return ((left.duration ?? 0) - (right.duration ?? 0)) * factor;
    if (key === "track") {
      return (
        getSongDisc(left) - getSongDisc(right)
        || getSongTrack(left) - getSongTrack(right)
        || left.title.localeCompare(right.title)
      ) * factor;
    }
    const leftValue = key === "title" ? left.title : left[key] ?? "";
    const rightValue = key === "title" ? right.title : right[key] ?? "";
    return leftValue.localeCompare(rightValue, undefined, { sensitivity: "base" }) * factor;
  });
}

function getSongDisc(song: Song) {
  return song.discNumber ?? Number.MAX_SAFE_INTEGER;
}

function getSongTrack(song: Song) {
  return song.track ?? Number.MAX_SAFE_INTEGER;
}

type DiscGroup = {
  discNumber: number | null;
  songs: Song[];
};

function groupSongsByDisc(songs: Song[]): DiscGroup[] {
  const groups = new Map<number | null, Song[]>();

  for (const song of songs) {
    const discNumber = song.discNumber ?? null;
    groups.set(discNumber, [...(groups.get(discNumber) ?? []), song]);
  }

  return [...groups.entries()].map(([discNumber, groupedSongs]) => ({
    discNumber,
    songs: groupedSongs,
  }));
}

function snapshotEquals(left: BrowserSnapshot | null, right: BrowserSnapshot | null) {
  if (!left || !right) return left === right;

  return (
    left.activeView === right.activeView &&
    left.detailSelection?.type === right.detailSelection?.type &&
    left.detailSelection?.data.id === right.detailSelection?.data.id
  );
}

export function App() {
  const queryClient = useQueryClient();
  const [initialPlaybackSnapshot] = useState(() => loadPlaybackSnapshot());
  const [activeView, setActiveView] = useState<View>("overview");
  const [config, setConfig] = useState<NavidromeConfig | null>(() => loadStoredConfig());
  const [form, setForm] = useState<NavidromeConfig>(() => loadStoredConfig() ?? emptyConfig);
  const [appSettings, setAppSettings] = useState<AppSettings>(() => loadStoredSettings());
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.prismTheme = appSettings.colorTheme;
    document.documentElement.dataset.prismReducedEffects = String(appSettings.lowPerformanceMode);
  }, [appSettings.colorTheme, appSettings.lowPerformanceMode]);
  const [availableUpdate, setAvailableUpdate] = useState<AvailableUpdate | null>(null);
  const [updateCheckStatus, setUpdateCheckStatus] = useState<"idle" | "checking" | "up-to-date" | "available" | "error">("idle");
  const [status, setStatus] = useState<ConnectionStatus>("idle");
  const [statusMessage, setStatusMessage] = useState("Add a Navidrome server to start syncing.");
  const [libraryStatus, setLibraryStatus] = useState<LibraryStatus>(() => (loadStoredConfig() ? "loading" : "idle"));
  const [libraryData, setLibraryData] = useState<LibraryData>(emptyLibraryData);
  const artistQuery = useQuery({
    queryKey: config ? navidromeKeys.artists(config) : ["navidrome-artists"],
    queryFn: config ? ({ signal }) => navidromeClient.artists(config, signal) : skipToken,
    enabled: status === "connected",
    retry: false,
  });
  const libraryArtists = artistQuery.data ?? emptyArtists;
  const artistCount = config ? artistQuery.data?.length : 0;
  const [artistImageCache, setArtistImageCache] = useState<ArtistImageCache>({});
  const onArtistImageResolved = useCallback((artistId: string, entry: ArtistImageEntry) => {
    setArtistImageCache((current) => ({ ...current, [artistId]: entry }));
  }, []);
  const [artworkCatalogKey, setArtworkCatalogKey] = useState("");
  const [catalogStatus, setCatalogStatus] = useState<CatalogStatus>(() => (loadStoredConfig() ? "hydrating" : "idle"));
  const [catalogProgress, setCatalogProgress] = useState<{ completed: number; total: number } | null>(null);
  const [listenerName, setListenerName] = useState("");
  const [songLibrary, setSongLibrary] = useState<Song[]>([]);
  const [songLibraryStatus, setSongLibraryStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [listeningHistory, setListeningHistory] = useState<ListeningHistoryEntry[]>(() => loadListeningHistory());
  const [setupOpen, setSetupOpen] = useState(() => !loadStoredConfig());
  const [detailSelection, setDetailSelection] = useState<DetailSelection>(null);
  const [artistAlbumOrder, setArtistAlbumOrder] = useState<ArtistAlbumOrder>(() => {
    try { return preferenceStorage.getItem("prism-player.artistAlbumOrder") === "oldest" ? "oldest" : "newest"; } catch { return "newest"; }
  });
  const artistPlaybackRequestRef = useRef(0);
  const artistPlaybackRetryRef = useRef<(() => void) | null>(null);
  const [artistPlaybackNotice, setArtistPlaybackNotice] = useState<{ loading: boolean; message: string } | null>(null);

  function cancelArtistPlayback() {
    artistPlaybackRequestRef.current += 1;
    artistPlaybackRetryRef.current = null;
    setArtistPlaybackNotice(null);
  }

  function changeArtistAlbumOrder(order: ArtistAlbumOrder) {
    cancelArtistPlayback();
    setArtistAlbumOrder(order);
    try { preferenceStorage.setItem("prism-player.artistAlbumOrder", order); } catch { /* Retain the session preference. */ }
  }

  useEffect(() => {
    artistPlaybackRequestRef.current += 1;
    artistPlaybackRetryRef.current = null;
    setArtistPlaybackNotice(null);
  }, [config, activeView, detailSelection]);

  const [detailStatus, setDetailStatus] = useState<"idle" | "loading" | "error">("idle");
  const [detailMessage, setDetailMessage] = useState("");
  const [backStack, setBackStack] = useState<BrowserSnapshot[]>([]);
  const [forwardStack, setForwardStack] = useState<BrowserSnapshot[]>([]);
  const [historySwipeIndicator, setHistorySwipeIndicator] = useState<HistorySwipeIndicator>({
    direction: "back",
    phase: "idle",
  });
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResults>(emptySearchResults);
  const [searchStatus, setSearchStatus] = useState<"idle" | "searching" | "error">("idle");
  const [searchFocused, setSearchFocused] = useState(false);
  const [libraryExpanded, setLibraryExpanded] = useState(() => loadStoredBoolean(LIBRARY_EXPANDED_KEY, true));
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => loadStoredBoolean(SIDEBAR_COLLAPSED_KEY, false));
  const [sidebarWidth, setSidebarWidth] = useState(() => loadStoredNumber(
    SIDEBAR_WIDTH_KEY,
    SIDEBAR_DEFAULT_WIDTH,
    SIDEBAR_MIN_WIDTH,
    SIDEBAR_MAX_WIDTH,
  ));
  const [rightSidebarWidth, setRightSidebarWidth] = useState(() => loadStoredNumber(
    RIGHT_SIDEBAR_WIDTH_KEY,
    RIGHT_SIDEBAR_DEFAULT_WIDTH,
    RIGHT_SIDEBAR_MIN_WIDTH,
    RIGHT_SIDEBAR_MAX_WIDTH,
  ));
  const [albumViewMode, setAlbumViewMode] = useState<AlbumViewMode>(() => loadStoredSettings().defaultAlbumView);
  const [artistViewMode, setArtistViewMode] = useState<ArtistViewMode>(() => loadStoredSettings().defaultArtistView);
  const [queue, setQueue] = useState<Song[]>(() => initialPlaybackSnapshot?.queue ?? []);
  const [sourceQueue, setSourceQueue] = useState<Song[]>(() => initialPlaybackSnapshot?.sourceQueue ?? []);
  const [currentIndex, setCurrentIndex] = useState(() => initialPlaybackSnapshot?.currentIndex ?? 0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [activePlaybackSource, setActivePlaybackSource] = useState<"local" | "radio">("local");
  const [playlistPlaybackSource, setPlaylistPlaybackSource] = useState<Playlist | null>(null);
  const [lastPlayedTrack, setLastPlayedTrack] = useState<Song | null>(
    () => initialPlaybackSnapshot?.queue[initialPlaybackSnapshot.currentIndex] ?? loadLastPlayedTrack(),
  );
  const [localBuffering, setLocalBuffering] = useState(false);
  const [position, setPosition] = useState(() => initialPlaybackSnapshot?.position ?? 0);
  const [mediaSupport] = useState(() => document.createElement("audio"));
  const [serverStreamFallbacks, setServerStreamFallbacks] = useState<Set<string>>(() => new Set());
  const [playerDuration, setPlayerDuration] = useState(() => initialPlaybackSnapshot?.queue[initialPlaybackSnapshot.currentIndex]?.duration ?? 0);
  const [volume, setVolume] = useState(() => loadStoredSettings().lastVolume);
  const [rightPanelOpen, setRightPanelOpen] = useState(() => loadStoredBoolean(RIGHT_PANEL_OPEN_KEY, false));
  const [rightPanelTab, setRightPanelTab] = useState<RightPanelTab>("queue");
  const [playbackPanes, setPlaybackPanes] = useState<PlaybackPanes>(() => {
    try {
      const stored = preferenceStorage.getItem(PLAYBACK_PANES_KEY);
      return stored === "queue" || stored === "lyrics" ? stored : "both";
    } catch { return "both"; }
  });
  const rightPanelToggleRef = useRef<HTMLButtonElement | null>(null);
  const [lyricsStatus, setLyricsStatus] = useState<LyricsStatus>("idle");
  const [lyricsLines, setLyricsLines] = useState<LyricLine[]>([]);
  const [lyricsMessage, setLyricsMessage] = useState("");
  const [radioLyricsOffsetMs, setRadioLyricsOffsetMs] = useState(0);
  const [playerError, setPlayerError] = useState("");
  const [shuffleEnabled, setShuffleEnabled] = useState(() => initialPlaybackSnapshot?.shuffleEnabled ?? false);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>(() => initialPlaybackSnapshot?.repeatMode ?? "off");
  const [radioStationInput, setRadioStationInput] = useState(appSettings.radioStationUrl);
  const [radioStationState, setRadioStationState] = useState<RadioStationState | null>(null);
  const [radioSession, setRadioSession] = useState<RadioSessionPayload | null>(null);
  const [radioBoothHistory, setRadioBoothHistory] = useState<RadioSessionTurn[]>([]);
  const [radioSchedule, setRadioSchedule] = useState<RadioSchedulePayload | null>(null);
  const [radioStatus, setRadioStatus] = useState<RadioStatus>("idle");
  const [radioMessage, setRadioMessage] = useState(appSettings.radioStationUrl ? "Ready to tune in." : "Add a Subwave station URL to start.");
  const [radioVolume, setRadioVolume] = useState(appSettings.lastVolume);
  const [isMuted, setIsMuted] = useState(false);
  const [radioClockNow, setRadioClockNow] = useState(() => Date.now());
  const [radioLikeStatus, setRadioLikeStatus] = useState<RadioLikeStatus | null>(null);
  const [radioLikeBusy, setRadioLikeBusy] = useState(false);
  const [suppressLocalFooter, setSuppressLocalFooter] = useState(false);
  const [isRadioTuning, setIsRadioTuning] = useState(false);
  const [draggedQueueIndex, setDraggedQueueIndex] = useState<number | null>(null);
  const [dragOverQueueIndex, setDragOverQueueIndex] = useState<number | null>(null);
  const [playlistCreatorOpen, setPlaylistCreatorOpen] = useState(false);
  const [playlistName, setPlaylistName] = useState("");
  const [playlistDescription, setPlaylistDescription] = useState("");
  const [playlistPublic, setPlaylistPublic] = useState(false);
  const [playlistFromQueue, setPlaylistFromQueue] = useState(true);
  const [playlistSeedSongs, setPlaylistSeedSongs] = useState<Song[] | null>(null);
  const [playlistCreateStatus, setPlaylistCreateStatus] = useState<"idle" | "saving" | "error">("idle");
  const [playlistCreateMessage, setPlaylistCreateMessage] = useState("");
  const [songContextMenu, setSongContextMenu] = useState<SongContextMenuState>(null);
  const [libraryContextMenu, setLibraryContextMenu] = useState<LibraryContextMenuState>(null);
  const [playlistDeleteTarget, setPlaylistDeleteTarget] = useState<Playlist | null>(null);
  const [playlistDeleteStatus, setPlaylistDeleteStatus] = useState<"idle" | "saving" | "error">("idle");
  const [playlistDeleteMessage, setPlaylistDeleteMessage] = useState("");
  const [playlistEditRequestKey, setPlaylistEditRequestKey] = useState(0);
  const [playlistAddStatus, setPlaylistAddStatus] = useState<"idle" | "saving" | "error">("idle");
  const [playlistAddMessage, setPlaylistAddMessage] = useState("");
  const [favoriteBusyKey, setFavoriteBusyKey] = useState("");
  const primaryAudioRef = useRef<HTMLAudioElement | null>(null);
  const secondaryAudioRef = useRef<HTMLAudioElement | null>(null);
  const [activeAudioSlot, setActiveAudioSlot] = useState<0 | 1>(0);
  const activeAudioSlotRef = useRef(activeAudioSlot);
  activeAudioSlotRef.current = activeAudioSlot;
  const transitionInProgressRef = useRef(false);
  const crossfadeOutgoingAudioRef = useRef<HTMLAudioElement | null>(null);
  const transitionGenerationRef = useRef(0);
  const transitionTimerRef = useRef<number | null>(null);
  const [transitionCompleteNonce, setTransitionCompleteNonce] = useState(0);
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const radioAudioRef = useRef<HTMLAudioElement | null>(null);
  const radioPromoteTimerRef = useRef<number | null>(null);
  const radioWatchdogTimerRef = useRef<number | null>(null);
  const radioRetryCountRef = useRef(0);
  const radioGenerationRef = useRef(0);
  const radioWatchdogArmedAtRef = useRef(0);
  const scrobbledPlayRef = useRef("");
  const locallyRecordedPlayRef = useRef("");
  const pendingResumePositionRef = useRef(initialPlaybackSnapshot?.position ?? 0);
  const lastPlaybackPersistRef = useRef(0);
  const lastPlaybackPersistTrackRef = useRef("");
  const lastLibraryScanRef = useRef<string | null>(null);
  const libraryScanWasInProgressRef = useRef(false);
  const libraryScanCheckInFlightRef = useRef(false);
  const libraryRefreshInFlightRef = useRef(false);
  const libraryRefreshGenerationRef = useRef(0);
  const desktopNotificationTimesRef = useRef(new Map<string, number>());
  const mediaShortcutHandlerRef = useRef<(action: MediaShortcutAction) => void>(() => undefined);
  const lastBackgroundTrackRef = useRef<string | null>(null);
  const libraryDataRef = useRef<LibraryData>(emptyLibraryData);
  const catalogSongsCompleteRef = useRef(false);
  const catalogSongSyncRef = useRef<Promise<void> | null>(null);
  const catalogSongSyncGenerationRef = useRef(0);
  const catalogHydrationRef = useRef<Promise<void> | null>(null);
  const songLibraryRef = useRef(songLibrary);
  songLibraryRef.current = songLibrary;
  const catalogHydratedKeyRef = useRef("");
  const [discordPresenceSyncNonce, setDiscordPresenceSyncNonce] = useState(0);
  const [discordPresenceStatus, setDiscordPresenceStatus] = useState<DiscordPresenceStatus>("idle");
  const navigationStateRef = useRef({
    snapshot: { activeView, detailSelection } satisfies BrowserSnapshot,
    backStack,
    forwardStack,
  });

  navigationStateRef.current = {
    snapshot: { activeView, detailSelection },
    backStack,
    forwardStack,
  };

  const currentReleaseNotes = useMemo(() => getCurrentReleaseNotes(APP_VERSION), []);
  const unreadReleaseNotes = useMemo(
    () => getUnreadReleaseNotes(APP_VERSION, appSettings.lastSeenWhatsNewVersion),
    [appSettings.lastSeenWhatsNewVersion],
  );
  const whatsNewReleases = unreadReleaseNotes.length ? unreadReleaseNotes : currentReleaseNotes ? [currentReleaseNotes] : [];

  useEffect(() => {
    if (unreadReleaseNotes.length) setWhatsNewOpen(true);
  }, [unreadReleaseNotes]);

  useEffect(() => {
    window.history.replaceState({ prismSnapshot: navigationStateRef.current.snapshot } satisfies PrismHistoryState, "");

    const handlePopState = (event: PopStateEvent) => {
      const target = (event.state as PrismHistoryState | null)?.prismSnapshot;
      if (!target) return;

      const { snapshot, backStack: currentBackStack, forwardStack: currentForwardStack } = navigationStateRef.current;
      if (snapshotEquals(snapshot, target)) return;

      if (snapshotEquals(currentBackStack[currentBackStack.length - 1] ?? null, target)) {
        setBackStack(currentBackStack.slice(0, -1));
        setForwardStack([snapshot, ...currentForwardStack].slice(0, 40));
      } else if (snapshotEquals(currentForwardStack[0] ?? null, target)) {
        setBackStack([...currentBackStack, snapshot].slice(-40));
        setForwardStack(currentForwardStack.slice(1));
      } else {
        setBackStack([]);
        setForwardStack([]);
      }

      setActiveView(target.activeView);
      setDetailSelection(target.detailSelection);
      setDetailStatus("idle");
      setDetailMessage("");
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    if (!isMacOSDesktopApp()) return;

    let swipe = createHistorySwipeState();
    let completionTimer: number | null = null;
    let indicatorTimer: number | null = null;

    function clearCompletionTimer() {
      if (completionTimer != null) window.clearTimeout(completionTimer);
      completionTimer = null;
    }

    function clearIndicatorTimer() {
      if (indicatorTimer != null) window.clearTimeout(indicatorTimer);
      indicatorTimer = null;
    }

    function cancelIndicator() {
      clearIndicatorTimer();
      setHistorySwipeIndicator((current) => current.phase === "idle"
        ? current
        : { ...current, phase: "cancelled" });
      indicatorTimer = window.setTimeout(() => {
        indicatorTimer = null;
        setHistorySwipeIndicator((current) => ({ ...current, phase: "idle" }));
      }, 100);
    }

    function completeSwipe() {
      completionTimer = null;
      const { backStack: currentBackStack, forwardStack: currentForwardStack } = navigationStateRef.current;
      const availability = {
        back: currentBackStack.length > 0,
        forward: currentForwardStack.length > 0,
      };
      const completed = completeHistorySwipe(swipe, performance.now(), availability);
      swipe = completed.state;

      if (completed.direction) {
        clearIndicatorTimer();
        setHistorySwipeIndicator({ direction: completed.direction, phase: "committed" });
        indicatorTimer = window.setTimeout(() => {
          indicatorTimer = null;
          setHistorySwipeIndicator((current) => ({ ...current, phase: "idle" }));
        }, 100);
        if (completed.direction === "back") window.history.back();
        if (completed.direction === "forward") window.history.forward();
      } else {
        cancelIndicator();
      }
    }

    function handleHistorySwipe(event: WheelEvent) {
      if (event.ctrlKey || event.shiftKey || shouldIgnoreHistorySwipeTarget(historySwipeTargetTraits(event.target))) {
        swipe = cancelHistorySwipe(swipe);
        clearCompletionTimer();
        cancelIndicator();
        return;
      }

      swipe = recordHistorySwipe(swipe, event.deltaX, event.deltaY, performance.now());
      const { backStack: currentBackStack, forwardStack: currentForwardStack } = navigationStateRef.current;
      const armedDirection = armedHistorySwipeDirection(swipe, {
        back: currentBackStack.length > 0,
        forward: currentForwardStack.length > 0,
      });
      if (armedDirection) {
        clearIndicatorTimer();
        setHistorySwipeIndicator({ direction: armedDirection, phase: "armed" });
      } else {
        cancelIndicator();
      }
      clearCompletionTimer();
      if (swipe.active) completionTimer = window.setTimeout(completeSwipe, HISTORY_SWIPE_IDLE_MS);
    }

    window.addEventListener("wheel", handleHistorySwipe, { passive: true });
    return () => {
      clearCompletionTimer();
      clearIndicatorTimer();
      window.removeEventListener("wheel", handleHistorySwipe);
    };
  }, []);

  const hasConfig = Boolean(config);
  const canNavigateBack = backStack.length > 0;
  const onNavigateBack = navigateBack;
  const albumLookup = useMemo(() => {
    const albums = [
      ...libraryData.albums,
      ...libraryData.recentAlbums,
      ...libraryData.recentlyPlayedAlbums,
      ...libraryData.favorites.albums,
      ...libraryData.frequentAlbums,
      ...searchResults.albums,
    ];
    return new Map(albums.map((album) => [album.id, album]));
  }, [libraryData.albums, libraryData.favorites.albums, libraryData.recentAlbums, libraryData.recentlyPlayedAlbums, libraryData.frequentAlbums, searchResults.albums]);
  const artworkReady = Boolean(config && artworkCatalogKey === libraryCatalogKey(config));
  const currentTrack = queue[currentIndex] ?? null;
  const currentAlbumArt = useAlbumArtwork(config, currentTrack?.albumId, albumLookup, artworkReady);
  const currentCoverArt = currentTrack?.albumId ? currentAlbumArt : currentTrack?.coverArt;
  const currentTrackCoverUrl = config && currentTrack ? buildCoverArtUrl(config, currentCoverArt, "160") : null;
  const currentTrackArtworkUrl = config && currentTrack ? buildCoverArtUrl(config, currentCoverArt, "900") : null;
  const radioStationUrl = normalizeStationUrl(appSettings.radioStationUrl);
  const radioNowPlaying = firstRadioTrack(radioStationState);
  const radioNowPlayingSongId = radioNowPlaying?.subsonic_id ? String(radioNowPlaying.subsonic_id) : "";
  const radioUpcoming = upcomingRadioTracks(radioStationState);
  const radioHistory = previousRadioTracks(radioStationState);
  const isRadioPlaying = radioStatus === "playing";
  const isRadioPresentation = isRadioPlaying || isRadioTuning;
  const radioElapsed = isRadioPlaying ? radioTrackElapsedSeconds(radioNowPlaying, radioStationState, radioClockNow) : 0;
  const radioCoverUrl = buildRadioCoverUrl(radioStationUrl, radioNowPlaying);
  const footerTrack = isRadioPresentation || suppressLocalFooter ? null : currentTrack ?? lastPlayedTrack;
  const footerAlbumArt = useAlbumArtwork(config, footerTrack?.albumId, albumLookup, artworkReady);
  const footerTrackCoverUrl = config && footerTrack ? buildCoverArtUrl(config, footerTrack.albumId ? footerAlbumArt : footerTrack.coverArt, "160") : null;
  const visualEffectsEnabled = !appSettings.lowPerformanceMode;
  async function notifyDesktop(key: string, title: string, body: string, cooldownMs = 15_000) {
    if (!isTauriDesktopApp() || isAppForegrounded()) return;

    const now = Date.now();
    const lastNotification = desktopNotificationTimesRef.current.get(key) ?? 0;
    if (now - lastNotification < cooldownMs) return;

    try {
      desktopNotificationTimesRef.current.set(key, now);
      await invoke("send_desktop_notification", { title, body });
    } catch {
      // Native notifications are optional: preview builds and restricted OS
      // notification settings must never interrupt playback.
    }
  }
  const coverWashUrl = appSettings.coverWashEnabled && visualEffectsEnabled
    ? isRadioPlaying
      ? radioCoverUrl
      : isPlaying && config && currentTrack
          ? buildCoverArtUrl(config, currentCoverArt, "900")
          : null
    : null;
  const playlistFallbackTrack = detailSelection?.type === "playlist" && !detailSelection.data.coverArt ? detailSelection.data.entry?.[0] : undefined;
  const playlistAlbumArt = useAlbumArtwork(config, playlistFallbackTrack?.albumId, albumLookup, artworkReady);
  const playlistFallbackArt = playlistFallbackTrack?.albumId ? playlistAlbumArt : playlistFallbackTrack?.coverArt;
  const detailArtworkWashUrl = config && detailSelection
    ? detailSelection.type === "album"
      ? buildCoverArtUrl(
          config,
          detailSelection.data.coverArt,
          "900",
        )
      : detailSelection.type === "playlist"
        ? buildCoverArtUrl(config, detailSelection.data.coverArt ?? playlistFallbackArt, "900")
        : getArtistImageUrl(detailSelection.data.info) ??
          buildCoverArtUrl(config, detailSelection.data.album?.find((album) => album.coverArt)?.coverArt, "900")
    : null;
  const workspaceWashUrl = appSettings.coverWashEnabled && visualEffectsEnabled
    ? detailArtworkWashUrl ?? (activeView === "nowPlaying" ? currentTrackArtworkUrl : null) ?? coverWashUrl
    : null;

  useEffect(() => {
    let cancelled = false;

    setRadioLikeStatus(null);
    if (!isRadioPlaying || !radioStationUrl || !radioNowPlayingSongId) return;

    void fetchRadioLikeStatus(radioStationUrl).then((status) => {
      if (cancelled) return;
      if (status?.songId && status.songId !== radioNowPlayingSongId) return;
      setRadioLikeStatus(status);
    });

    return () => {
      cancelled = true;
    };
  }, [isRadioPlaying, radioNowPlayingSongId, radioStationUrl]);
  const flacModeEnabled = isMacOSDesktopApp() && appSettings.flacCompatibility;
  const currentRawStreamUrl = config && currentTrack ? navidromeClient.buildStreamUrl(config, currentTrack.id,
    !serverStreamFallbacks.has(currentTrack.id) && ((flacModeEnabled && isFlac(currentTrack)) || canPlayOriginal(currentTrack, type => mediaSupport.canPlayType(type)))) : null;
  const nextTrack = currentIndex < queue.length - 1 ? queue[currentIndex + 1] : null;
  const nextRawStreamUrl = config && nextTrack ? navidromeClient.buildStreamUrl(config, nextTrack.id,
    !serverStreamFallbacks.has(nextTrack.id) && ((flacModeEnabled && isFlac(nextTrack)) || canPlayOriginal(nextTrack, type => mediaSupport.canPlayType(type)))) : null;

  const currentFlacSource = flacModeEnabled && currentTrack && isFlac(currentTrack) && currentRawStreamUrl && !serverStreamFallbacks.has(currentTrack.id) ? currentRawStreamUrl : null;
  const nextFlacSource = flacModeEnabled && nextTrack && isFlac(nextTrack) && nextRawStreamUrl && !serverStreamFallbacks.has(nextTrack.id) ? nextRawStreamUrl : null;
  const compatibility = useFlacCompatibility(currentFlacSource, transitionInProgressRef.current || activePlaybackSource !== "local" ? null : nextFlacSource,
    crossfadeOutgoingAudioRef.current?.src ?? null);
  const currentStreamUrl = currentFlacSource ? compatibility.current.url : currentRawStreamUrl;
  const nextStreamUrl = nextFlacSource ? compatibility.next.url : nextRawStreamUrl;
  const preparingFlac = Boolean(currentFlacSource && compatibility.current.preparing);

  function setFlacCompatibility(enabled: boolean) {
    const audio = getActiveAudio();
    stopTrackTransition();
    pendingResumePositionRef.current = audio?.currentTime || position;
    updateAppSettings({ ...appSettings, flacCompatibility: enabled });
  }

  function getActiveAudio() {
    return activeAudioSlotRef.current === 0 ? primaryAudioRef.current : secondaryAudioRef.current;
  }

  function getStandbyAudio() {
    return activeAudioSlotRef.current === 0 ? secondaryAudioRef.current : primaryAudioRef.current;
  }

  function clearTrackTransitionTimer() {
    if (transitionTimerRef.current != null) {
      window.clearInterval(transitionTimerRef.current);
      transitionTimerRef.current = null;
    }
  }

  function stopTrackTransition(pauseAll = false) {
    transitionGenerationRef.current += 1;
    clearTrackTransitionTimer();
    transitionInProgressRef.current = false;
    crossfadeOutgoingAudioRef.current = null;
    const activeAudio = getActiveAudio();
    if (activeAudio) activeAudio.volume = volumeRef.current;
    [primaryAudioRef.current, secondaryAudioRef.current].forEach((audio) => {
      if (audio && (pauseAll || audio !== activeAudio)) {
        audio.pause();
        audio.currentTime = 0;
        audio.volume = volume;
      }
    });
  }

  useEffect(() => () => {
    if (transitionTimerRef.current != null) window.clearInterval(transitionTimerRef.current);
  }, []);

  function recordListeningHistory(completed = false, seconds = position) {
    if (!currentTrack || !Number.isFinite(seconds) || seconds < 5) return;

    const playKey = `${currentTrack.id}:${currentStreamUrl ?? ""}`;
    if (locallyRecordedPlayRef.current.startsWith(`${playKey}:`)) {
      const entryId = locallyRecordedPlayRef.current.slice(playKey.length + 1);
      setListeningHistory((previous) => {
        const next = previous.map((entry) =>
          entry.id === entryId
            ? { ...entry, playedSeconds: Math.max(entry.playedSeconds, Math.round(seconds)), completed: entry.completed || completed }
            : entry,
        );
        preferenceStorage.setItem(LISTENING_HISTORY_KEY, JSON.stringify(next));
        return next;
      });
      return;
    }

    const entry: ListeningHistoryEntry = {
      id: createListeningHistoryId(),
      song: currentTrack,
      playedAt: new Date().toISOString(),
      playedSeconds: Math.round(seconds),
      completed,
      source: playlistPlaybackSource
        ? { type: "playlist", id: playlistPlaybackSource.id, name: playlistPlaybackSource.name }
        : albumListeningSource(currentTrack),
    };
    locallyRecordedPlayRef.current = `${playKey}:${entry.id}`;

    setListeningHistory((previous) => {
      const next = [entry, ...previous].slice(0, 250);
      preferenceStorage.setItem(LISTENING_HISTORY_KEY, JSON.stringify(next));
      return next;
    });
  }

  function clearListeningHistory() {
    setListeningHistory([]);
    preferenceStorage.removeItem(LISTENING_HISTORY_KEY);
  }
  const favoriteIds = useMemo<FavoriteIds>(
    () => ({
      songs: new Set(libraryData.favorites.songs.map((song) => song.id)),
      albums: new Set(libraryData.favorites.albums.map((album) => album.id)),
      artists: new Set(libraryData.favorites.artists.map((artist) => artist.id)),
    }),
    [libraryData.favorites.albums, libraryData.favorites.artists, libraryData.favorites.songs],
  );
  const artistLookup = useMemo(() => {
    const artists = [...libraryArtists, ...libraryData.favorites.artists, ...searchResults.artists];
    return new Map(artists.map((artist) => [artist.id, artist]));
  }, [libraryArtists, libraryData.favorites.artists, searchResults.artists]);
  const playlistLookup = useMemo(() => {
    const playlists = [...libraryData.playlists, ...searchResults.playlists];
    return new Map(playlists.map((playlist) => [playlist.id, playlist]));
  }, [libraryData.playlists, searchResults.playlists]);
    const displayedQueue = useMemo(
      () => queue.map((song, index) => ({ song, index })).slice(Math.max(currentIndex, 0)),
      [currentIndex, queue],
    );
  function normalizeAppSettings(nextSettings: AppSettings) {
    const radioStationUrls = normalizeRadioStationList([...nextSettings.radioStationUrls, nextSettings.radioStationUrl]);
    const activeStation = normalizeStationUrl(nextSettings.radioStationUrl) || radioStationUrls[0] || "";

    return {
      ...nextSettings,
      lastVolume: clampNumber(nextSettings.lastVolume, 0, 1),
      trackTransitionSeconds: clampNumber(nextSettings.trackTransitionSeconds, 0, 12),
      radioStationUrl: activeStation,
      radioStationUrls: radioStationUrls.includes(activeStation) ? radioStationUrls : normalizeRadioStationList([activeStation, ...radioStationUrls]),
      radioStationNames: normalizeRadioStationNames(nextSettings.radioStationNames, radioStationUrls),
    };
  }

  function updateAppSettings(nextSettings: AppSettings) {
    const normalizedSettings = normalizeAppSettings(nextSettings);

    setAppSettings(normalizedSettings);
    preferenceStorage.setItem(SETTINGS_KEY, JSON.stringify(normalizedSettings));
  }

  function dismissWhatsNew() {
    updateAppSettings({ ...appSettings, lastSeenWhatsNewVersion: APP_VERSION });
    setWhatsNewOpen(false);
  }

  function saveRadioStation(origin: string, discoveredName?: string) {
    const normalized = normalizeStationUrl(origin);
    if (!normalized) return;

    const stationUrls = normalizeRadioStationList([...appSettings.radioStationUrls, normalized]);
    const existingName = appSettings.radioStationNames[normalized];
    const name = discoveredName?.trim();

    updateAppSettings({
      ...appSettings,
      radioStationUrl: normalized,
      radioStationUrls: stationUrls,
      // The first name returned by a station is remembered. A value edited in
      // Settings is intentionally left alone as a user-friendly override.
      radioStationNames: existingName || !name ? appSettings.radioStationNames : { ...appSettings.radioStationNames, [normalized]: name },
    });
    setRadioStationInput(normalized);
  }

  function selectRadioStation(nextUrl: string) {
    const origin = normalizeStationUrl(nextUrl);
    if (!origin) return;

    tuneOutRadio("Ready to tune in.");
    setRadioStationState(null);
    setRadioSession(null);
    setRadioBoothHistory([]);
    setRadioSchedule(null);
    saveRadioStation(origin);
    void refreshRadio(origin);
  }

  function removeRadioStation(nextUrl: string) {
    const origin = normalizeStationUrl(nextUrl);
    if (!origin) return;

    const remainingStations = appSettings.radioStationUrls.filter((stationUrl) => stationUrl !== origin);
    const activeStation = radioStationUrl === origin ? remainingStations[0] ?? "" : radioStationUrl;

    if (radioStationUrl === origin) {
      tuneOutRadio(activeStation ? "Ready to tune in." : "Add a Subwave station URL to start.");
      setRadioStationState(null);
      setRadioSession(null);
      setRadioBoothHistory([]);
      setRadioSchedule(null);
    }

    updateAppSettings({
      ...appSettings,
      radioStationUrl: activeStation,
      radioStationUrls: remainingStations,
      radioStationNames: normalizeRadioStationNames(appSettings.radioStationNames, remainingStations),
    });
    setRadioStationInput(activeStation);
  }

  function applyRadioStationState(nextState: RadioStationState, requestGeneration = radioGenerationRef.current) {
    if (requestGeneration !== radioGenerationRef.current) return;

    if (radioPromoteTimerRef.current != null) {
      window.clearTimeout(radioPromoteTimerRef.current);
      radioPromoteTimerRef.current = null;
    }

    setRadioStationState((previousState) => {
      const aligned = listenerAlignedRadioState(nextState, previousState, Date.now());
      if (aligned.promoteAt != null) {
        radioPromoteTimerRef.current = window.setTimeout(() => {
          radioPromoteTimerRef.current = null;
          setRadioStationState(nextState);
        }, Math.max(0, aligned.promoteAt - Date.now()));
      }
      return aligned.state;
    });
  }

  function applyRadioSession(nextSession: RadioSessionPayload | null) {
    setRadioSession(nextSession);
    setRadioBoothHistory((previous) => mergeRadioBoothHistory(previous, nextSession));
  }

  function clearRadioWatchdog() {
    if (radioWatchdogTimerRef.current != null) {
      window.clearTimeout(radioWatchdogTimerRef.current);
      radioWatchdogTimerRef.current = null;
    }
  }

  function closeRadioStream(audio: HTMLAudioElement) {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
  }

  function buildRadioPlaybackUrl(origin: string) {
    const streamUrl = new URL(buildRadioStreamUrl(origin));
    streamUrl.searchParams.set("t", String(Date.now()));
    return streamUrl.toString();
  }

  async function refreshRadio(nextUrl = radioStationInput) {
    const origin = normalizeStationUrl(nextUrl);
    if (!origin) {
      setRadioStatus("error");
      setRadioMessage("Enter a valid Subwave station URL.");
      return null;
    }

    setRadioStatus((currentStatus) => (currentStatus === "playing" ? "playing" : "checking"));
    setRadioMessage("Checking station...");

    const requestGeneration = radioGenerationRef.current;

    try {
      const [nextState, nextSession] = await Promise.all([
        fetchRadioState(origin),
        fetchRadioSession(origin).catch(() => null),
      ]);
      if (requestGeneration !== radioGenerationRef.current) return null;

      applyRadioStationState(nextState, requestGeneration);
      if (nextSession) applyRadioSession(nextSession);
      saveRadioStation(origin, radioStationName(nextState, origin));
      setRadioStatus((currentStatus) => (currentStatus === "playing" ? "playing" : "ready"));
      setRadioMessage("Station connected.");
      return nextState;
    } catch (error) {
      setRadioStatus("error");
      setRadioMessage(getErrorMessage(error));
      return null;
    }
  }

  function tuneOutRadio(nextMessage?: string) {
    const message = nextMessage ?? (radioStationState ? "Ready to tune in." : "Add a Subwave station URL to start.");
    const audio = radioAudioRef.current;
    radioGenerationRef.current += 1;
    clearRadioWatchdog();
    radioRetryCountRef.current = 0;
    if (audio) closeRadioStream(audio);
    setSuppressLocalFooter(true);
    setIsRadioTuning(false);
    setRadioStatus(radioStationState ? "ready" : "idle");
    setRadioMessage(message);
  }

  async function tuneInRadio(nextUrl?: string) {
    cancelArtistPlayback();
    const origin = normalizeStationUrl(nextUrl || radioStationInput || appSettings.radioStationUrl);
    const radioAudio = radioAudioRef.current;
    if (!origin || !radioAudio) {
      setRadioStatus("error");
      setRadioMessage("Enter a valid Subwave station URL.");
      return;
    }

    stopTrackTransition(true);

    // Invalidate in-flight metadata before starting another connection. A
    // station can answer an earlier request after audio has already resumed.
    radioGenerationRef.current += 1;

    // A previous station's state must never be presented as the next station
    // is connecting. The footer has a dedicated tuning state until fresh
    // metadata arrives from this connection.
    setSuppressLocalFooter(true);
    setRadioStationState(null);
    setRadioSession(null);
    setRadioBoothHistory([]);
    setRadioSchedule(null);
    setIsRadioTuning(true);
    setRadioStatus("checking");
    setRadioMessage("Tuning in...");

    const nextState = await refreshRadio(origin);
    if (!nextState) return;

    getActiveAudio()?.pause();
    setIsPlaying(false);
    radioGenerationRef.current += 1;
    radioRetryCountRef.current = 0;
    clearRadioWatchdog();
    radioAudio.src = buildRadioPlaybackUrl(origin);
    radioAudio.volume = radioVolume;
    try {
      await radioAudio.play();
      setSuppressLocalFooter(false);
      setIsRadioTuning(false);
      setRadioStatus("playing");
      setRadioMessage("");
    } catch {
      setIsRadioTuning(false);
      setRadioStatus("error");
      setRadioMessage("The stream could not start.");
    }
  }

  function setRadioPlaybackVolume(nextVolume: number) {
    const clamped = clampNumber(nextVolume, 0, 1);
    const audio = radioAudioRef.current;
    if (audio) audio.volume = clamped;
    setRadioVolume(clamped);
    updateAppSettings({ ...appSettings, lastVolume: clamped });
  }

  function setRightPanelState(open: boolean) {
    setRightPanelOpen(open);
    try { preferenceStorage.setItem(RIGHT_PANEL_OPEN_KEY, String(open)); } catch { /* The sidebar still works without storage. */ }
    if (!open) rightPanelToggleRef.current?.focus();
  }

  function setPlaybackPanesState(panes: PlaybackPanes) {
    setPlaybackPanes(panes);
    try { preferenceStorage.setItem(PLAYBACK_PANES_KEY, panes); } catch { /* Keep the session preference when storage is unavailable. */ }
  }

  function togglePlaybackPane(pane: "queue" | "lyrics") {
    if (playbackPanes === pane) {
      // Retain this last pane so reopening restores only the pane just closed.
      setRightPanelState(false);
    } else {
      const remainingPane = pane === "queue" ? "lyrics" : "queue";
      setPlaybackPanesState(playbackPanes === "both" ? remainingPane : "both");
    }
  }

  function selectRightPanelTab(tab: RightPanelTab) {
    if (playbackPanes === "lyrics") setPlaybackPanesState("both");
    setRightPanelTab(rightPanelOpen && playbackPanes !== "lyrics" && rightPanelTab === tab ? "queue" : tab);
    setRightPanelState(true);
  }

  function setLibraryExpandedState(expanded: boolean) {
    setLibraryExpanded(expanded);
    preferenceStorage.setItem(LIBRARY_EXPANDED_KEY, String(expanded));
  }

  function setSidebarCollapsedState(collapsed: boolean) {
    setSidebarCollapsed(collapsed);
    preferenceStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(collapsed));
  }

  function setSidebarWidthState(nextWidth: number) {
    const width = clampNumber(nextWidth, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH);
    setSidebarWidth(width);
    preferenceStorage.setItem(SIDEBAR_WIDTH_KEY, String(width));
  }

  function setRightSidebarWidthState(nextWidth: number) {
    const width = clampNumber(nextWidth, RIGHT_SIDEBAR_MIN_WIDTH, RIGHT_SIDEBAR_MAX_WIDTH);
    setRightSidebarWidth(width);
    preferenceStorage.setItem(RIGHT_SIDEBAR_WIDTH_KEY, String(width));
  }

  function beginSidebarResize(event: ReactPointerEvent<HTMLDivElement>) {
    if (sidebarCollapsed) return;

    event.preventDefault();
    const initialWidth = sidebarWidth;
    const startX = event.clientX;
    let nextWidth = initialWidth;

    document.body.classList.add("sidebar-resizing");

    const handleMove = (moveEvent: PointerEvent) => {
      nextWidth = clampNumber(initialWidth + moveEvent.clientX - startX, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH);
      setSidebarWidth(nextWidth);
    };
    const handleEnd = () => {
      document.body.classList.remove("sidebar-resizing");
      preferenceStorage.setItem(SIDEBAR_WIDTH_KEY, String(nextWidth));
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleEnd);
      window.removeEventListener("pointercancel", handleEnd);
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleEnd, { once: true });
    window.addEventListener("pointercancel", handleEnd, { once: true });
  }

  function beginRightSidebarResize(event: ReactPointerEvent<HTMLDivElement>) {
    event.preventDefault();
    const initialWidth = rightSidebarWidth;
    const startX = event.clientX;
    let nextWidth = initialWidth;

    document.body.classList.add("right-sidebar-resizing");

    const handleMove = (moveEvent: PointerEvent) => {
      nextWidth = clampNumber(initialWidth + startX - moveEvent.clientX, RIGHT_SIDEBAR_MIN_WIDTH, RIGHT_SIDEBAR_MAX_WIDTH);
      setRightSidebarWidth(nextWidth);
    };
    const handleEnd = () => {
      document.body.classList.remove("right-sidebar-resizing");
      preferenceStorage.setItem(RIGHT_SIDEBAR_WIDTH_KEY, String(nextWidth));
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleEnd);
      window.removeEventListener("pointercancel", handleEnd);
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleEnd, { once: true });
    window.addEventListener("pointercancel", handleEnd, { once: true });
  }

  function setAnalyticsConsent(enabled: boolean) {
    updateAppSettings({
      ...appSettings,
      analyticsEnabled: enabled,
      analyticsPromptDismissed: true,
    });

    if (enabled) {
      void sendAnalyticsPing(libraryData, artistCount)
        .then(() => preferenceStorage.setItem(ANALYTICS_LAST_PING_KEY, new Date().toISOString()))
        .catch(() => undefined);
    }
  }

  function dismissAnalyticsPrompt() {
    updateAppSettings({
      ...appSettings,
      analyticsPromptDismissed: true,
    });
  }

  function resetAppSettings() {
    updateAppSettings(defaultSettings);
    setAlbumViewMode(defaultSettings.defaultAlbumView);
    setArtistViewMode(defaultSettings.defaultArtistView);
    const audio = getActiveAudio();
    if (audio) audio.volume = defaultSettings.lastVolume;
    setVolume(defaultSettings.lastVolume);
  }

  // These wrappers are the migration seam for server-owned data. They make
  // repeated navigation reuse a response while preserving the existing local
  // playback and navigation state machine.
  function loadLibraryData(nextConfig: NavidromeConfig) {
    return queryClient.fetchQuery({
      queryKey: navidromeKeys.library(nextConfig),
      queryFn: () => navidromeClient.library(nextConfig),
    });
  }

  function loadAlbumDetail(nextConfig: NavidromeConfig, albumId: string) {
    return queryClient.fetchQuery({
      queryKey: navidromeKeys.album(nextConfig, albumId),
      queryFn: () => navidromeClient.album(nextConfig, albumId),
    });
  }

  function loadArtistDetail(nextConfig: NavidromeConfig, artistId: string) {
    return queryClient.fetchQuery({
      queryKey: navidromeKeys.artist(nextConfig, artistId),
      queryFn: () => navidromeClient.artist(nextConfig, artistId),
    });
  }

  function loadPlaylistDetail(nextConfig: NavidromeConfig, playlistId: string) {
    return queryClient.fetchQuery({
      queryKey: navidromeKeys.playlist(nextConfig, playlistId),
      queryFn: () => navidromeClient.playlist(nextConfig, playlistId),
    });
  }

  function loadSearchResults(nextConfig: NavidromeConfig, query: string) {
    return queryClient.fetchQuery({
      queryKey: navidromeKeys.search(nextConfig, query),
      queryFn: () => navidromeClient.search(nextConfig, query),
      staleTime: 15_000,
    });
  }

  async function invalidateNavidromeData(nextConfig: NavidromeConfig) {
    await queryClient.invalidateQueries({ queryKey: navidromeKeys.root(nextConfig) });
  }

  async function syncFullSongCatalog(syncConfig: NavidromeConfig, albums: Album[], refresh = false) {
    if (!refresh && catalogSongsCompleteRef.current) return;
    if (!refresh && catalogSongSyncRef.current) return catalogSongSyncRef.current;

    const generation = ++catalogSongSyncGenerationRef.current;
    const connectionGeneration = libraryRefreshGenerationRef.current;
    const previousSync = catalogSongSyncRef.current;
    const isCurrent = () => generation === catalogSongSyncGenerationRef.current
      && connectionGeneration === libraryRefreshGenerationRef.current;
    catalogSongsCompleteRef.current = false;

    // Serialize refreshes; a superseded run stops at the next batch boundary.
    const sync = (async () => {
      await previousSync;
      if (!isCurrent()) return;
      const startedAt = performance.now();
      let completedAlbums = 0;
      let songCount = 0;
      const reportSync = (phase: "started" | "progress" | "complete" | "failed" | "superseded") =>
        recordDiagnostic({
          event: "catalog.sync", phase, completedAlbums, totalAlbums: albums.length, songs: songCount,
          durationMs: Math.round(performance.now() - startedAt),
        });
      reportSync("started");
      const hasCachedSongs = songLibraryRef.current.length > 0;
      setCatalogStatus("syncing");
      setCatalogProgress({ completed: 0, total: albums.length });
      setSongLibraryStatus(hasCachedSongs ? "ready" : "loading");

      try {
        const songs = await fetchSongLibrary(
          syncConfig,
          albums,
          (completed, total, songs) => {
            if (!isCurrent()) throw new Error("Catalog refresh superseded.");
            completedAlbums = completed;
            songCount = songs;
            if (completed === Math.min(10, total) || completed % 100 === 0) reportSync("progress");
            setCatalogProgress({ completed, total });
          },
          (nextSongs) => {
            if (!isCurrent() || hasCachedSongs) return;
            songLibraryRef.current = nextSongs;
            setSongLibrary(nextSongs);
            setSongLibraryStatus("ready");
          },
        );
        if (!isCurrent()) {
          reportSync("superseded");
          return;
        }
        reportSync("complete");
        songLibraryRef.current = songs;
        setSongLibrary(songs);
        setSongLibraryStatus("ready");
        catalogSongsCompleteRef.current = true;
        setCatalogStatus("ready");
      } catch {
        if (!isCurrent()) {
          reportSync("superseded");
          return;
        }
        reportSync("failed");
        // Preserve usable songs; a later refresh or Songs visit retries.
        setSongLibraryStatus(songLibraryRef.current.length ? "ready" : "error");
        setCatalogStatus("error");
      } finally {
        if (isCurrent()) setCatalogProgress(null);
      }
    })();
    catalogSongSyncRef.current = sync;
    await sync;
    if (catalogSongSyncRef.current === sync) catalogSongSyncRef.current = null;
  }

  async function refreshLibrary(nextConfig = config, savePassword = false) {
    if (!nextConfig || libraryRefreshInFlightRef.current) return false;

    const refreshGeneration = libraryRefreshGenerationRef.current;
    libraryRefreshInFlightRef.current = true;
    const startedAt = performance.now();
    const source = savePassword ? "connect" : "refresh";
    recordDiagnostic({ event: "library.refresh", phase: "started", source });

    setStatus("checking");
    if (libraryDataRef.current.albums.length === 0) setLibraryStatus("loading");
    setStatusMessage(libraryDataRef.current.albums.length ? "Refreshing library in the background..." : "Checking Navidrome and loading library...");

    try {
      const resolvedConfig = await navidromeClient.resolveConfig(nextConfig);
      const [scanStatus, nextLibrary] = await Promise.all([
        navidromeClient.scanStatus(resolvedConfig).catch(() => null),
        loadLibraryData(resolvedConfig),
      ]);
      await catalogHydrationRef.current;
      if (refreshGeneration !== libraryRefreshGenerationRef.current) return false;
      // Background/startup refreshes already have the password in memory.
      // Only an explicit connection save should write to the credential store.
      if (savePassword) await storeNativePassword(resolvedConfig.password);
      writeStoredConfig(resolvedConfig);
      setLibraryData(nextLibrary);
      libraryDataRef.current = nextLibrary;
      setConfig(resolvedConfig);
      setForm(resolvedConfig);
      void queryClient.invalidateQueries({ queryKey: navidromeKeys.artists(resolvedConfig) });
      setStatus("connected");
      setLibraryStatus("ready");
      setStatusMessage(`Connected to ${resolvedConfig.serverUrl}.`);
      libraryScanWasInProgressRef.current = Boolean(scanStatus?.scanning);
      const lastScan = scanTimestamp(scanStatus?.lastScan);
      if (lastScan) lastLibraryScanRef.current = lastScan;
      recordDiagnostic({
        event: "library.refresh", phase: "complete", source, albums: nextLibrary.albums.length,
        durationMs: Math.round(performance.now() - startedAt),
      });
      void syncFullSongCatalog(resolvedConfig, nextLibrary.albums, true);
      return true;
    } catch (error) {
      if (refreshGeneration !== libraryRefreshGenerationRef.current) return false;
      recordDiagnostic({
        event: "library.refresh", phase: "failed", source, durationMs: Math.round(performance.now() - startedAt),
      });

      setStatus("error");
      if (libraryDataRef.current.albums.length) {
        setLibraryStatus("ready");
        setCatalogStatus("stale");
        setStatusMessage("Showing your saved library. Prism will refresh it when Navidrome is available.");
      } else {
        setLibraryStatus("error");
        setCatalogStatus("error");
        setStatusMessage(getErrorMessage(error));
      }
      return false;
    } finally {
      libraryRefreshInFlightRef.current = false;
    }
  }

  async function saveConnection(event?: FormEvent<HTMLFormElement>) {
    cancelArtistPlayback();
    event?.preventDefault();

    const nextConfig = {
      serverUrl: normalizeServerUrl(form.serverUrl),
      username: form.username.trim(),
      password: form.password,
    };

    if (!nextConfig.serverUrl || !nextConfig.username || !nextConfig.password) {
      setStatus("error");
      setStatusMessage("Server URL, username, and password are required.");
      return;
    }

    const connected = await refreshLibrary(nextConfig, true);

    if (connected) {
      setSetupOpen(false);
      setBackStack([]);
      setForwardStack([]);
      setDetailSelection(null);
      setActiveView("overview");
      replaceBrowserHistory({ activeView: "overview", detailSelection: null });
    }
  }

  async function openAlbumById(albumId: string, label = "album") {
    cancelArtistPlayback();
    if (!config) return;
    const origin = { activeView, detailSelection };

    setDetailStatus("loading");
    setDetailMessage(`Loading ${label}...`);
    setActiveView("albums");

    try {
      const albumDetail = await loadAlbumDetail(config, albumId);
      const nextSnapshot: BrowserSnapshot = { activeView: "albums", detailSelection: { type: "album", data: albumDetail } };
      pushBrowserHistory(nextSnapshot, origin);
      setDetailSelection({ type: "album", data: albumDetail });
      setDetailStatus("idle");
      setDetailMessage("");
    } catch (error) {
      setDetailStatus("error");
      setDetailMessage(getErrorMessage(error));
    }
  }

  async function openAlbum(album: Album) {
    await openAlbumById(album.id, album.name);
  }

  async function openArtistById(artistId: string, label = "artist") {
    cancelArtistPlayback();
    if (!config) return;
    const origin = { activeView, detailSelection };

    setDetailStatus("loading");
    setDetailMessage(`Loading ${label}...`);
    setActiveView("artists");

    try {
      const artistDetail = await loadArtistDetail(config, artistId);
      const nextSnapshot: BrowserSnapshot = { activeView: "artists", detailSelection: { type: "artist", data: artistDetail } };
      pushBrowserHistory(nextSnapshot, origin);
      setDetailSelection({ type: "artist", data: artistDetail });
      setDetailStatus("idle");
      setDetailMessage("");
    } catch (error) {
      setDetailStatus("error");
      setDetailMessage(getErrorMessage(error));
    }
  }

  async function openArtist(artist: Artist) {
    await openArtistById(artist.id, artist.name);
  }

  async function openPlaylistById(playlistId: string, label = "playlist", editAfterOpen = false) {
    cancelArtistPlayback();
    if (!config) return;
    const origin = { activeView, detailSelection };

    setDetailStatus("loading");
    setDetailMessage(`Loading ${label}...`);
    setActiveView("playlists");

    try {
      const playlistDetail = await loadPlaylistDetail(config, playlistId);
      const nextSnapshot: BrowserSnapshot = { activeView: "playlists", detailSelection: { type: "playlist", data: playlistDetail } };
      pushBrowserHistory(nextSnapshot, origin);
      setDetailSelection({ type: "playlist", data: playlistDetail });
      if (editAfterOpen) {
        setPlaylistEditRequestKey((key) => key + 1);
      }
      setDetailStatus("idle");
      setDetailMessage("");
    } catch (error) {
      setDetailStatus("error");
      setDetailMessage(getErrorMessage(error));
    }
  }

  async function openPlaylist(playlist: Playlist) {
    await openPlaylistById(playlist.id, playlist.name);
  }

  async function openPlaylistForEdit(playlist: Playlist) {
    await openPlaylistById(playlist.id, playlist.name, true);
  }

  async function playAlbum(album: Album) {
    cancelArtistPlayback();
    if (!config) return;

    try {
      const albumDetail = await loadAlbumDetail(config, album.id);
      replaceQueue(sortAlbumSongs(albumDetail.song ?? []));
    } catch (error) {
      setDetailStatus("error");
      setDetailMessage(getErrorMessage(error));
    }
  }

  async function playArtist(artist: Artist | ArtistDetail, shuffleTracks = false, start?: DiscographyStart, scope: ArtistPlaybackScope = "albums") {
    if (!config) return;
    const requestId = ++artistPlaybackRequestRef.current;
    const isCurrent = () => requestId === artistPlaybackRequestRef.current;
    artistPlaybackRetryRef.current = () => { void playArtist(artist, shuffleTracks, start, scope); };
    setArtistPlaybackNotice({ loading: true, message: `Preparing ${artist.name}’s ${scope === "appearances" ? "appearances" : "discography"}…` });
    try {
      const artistDetail = "album" in artist ? artist : await loadArtistDetail(config, artist.id);
      if (!isCurrent()) return;
      const releases = scope === "appearances"
        ? getArtistAppearances(artistDetail, libraryData.albums, songLibrary)
        : getArtistAlbums(artistDetail, libraryData.albums);
      const albums = sortArtistAlbums(releases, artistAlbumOrder);
      const result = await loadArtistDiscography(albums, id => loadAlbumDetail(config, id), isCurrent, start,
        scope === "appearances" ? song => matchesTrackArtist(song, artistDetail) : undefined);
      if (!result || !isCurrent()) return;
      replaceQueue(shuffleTracks ? shuffled(result.songs) : result.songs, shuffleTracks ? 0 : result.startIndex);
    } catch (error) {
      if (isCurrent()) setArtistPlaybackNotice({ loading: false, message: `Could not prepare ${scope === "appearances" ? "appearances" : "discography"}. ${getErrorMessage(error)}` });
    }
  }

  async function playPlaylist(playlist: Playlist) {
    cancelArtistPlayback();
    if (!config) return;

    try {
      const playlistDetail = await loadPlaylistDetail(config, playlist.id);
      replaceQueue(playlistDetail.entry ?? [], 0, playlist);
    } catch (error) {
      setDetailStatus("error");
      setDetailMessage(getErrorMessage(error));
    }
  }

  async function savePlaylist(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!config || playlistCreateStatus === "saving") return;

    const trimmedName = playlistName.trim();
    if (!trimmedName) {
      setPlaylistCreateStatus("error");
      setPlaylistCreateMessage("Playlist name is required.");
      return;
    }

    const seedSongs = playlistSeedSongs ?? (playlistFromQueue ? queue : []);
    const trimmedDescription = playlistDescription.trim();
    setPlaylistCreateStatus("saving");
    setPlaylistCreateMessage("Creating playlist...");

    try {
      await navidromeClient.createPlaylist(config, trimmedName, seedSongs);
      await invalidateNavidromeData(config);
      let nextLibrary = await loadLibraryData(config);

      let createdPlaylist = [...nextLibrary.playlists]
        .filter((playlist) => playlist.name === trimmedName)
        .sort((a, b) => (b.changed ?? b.created ?? "").localeCompare(a.changed ?? a.created ?? ""))[0];

      if (createdPlaylist && (trimmedDescription || playlistPublic)) {
        await navidromeClient.updatePlaylist(config, createdPlaylist.id, {
          name: trimmedName,
          comment: trimmedDescription,
          public: playlistPublic,
        });
        await invalidateNavidromeData(config);
        nextLibrary = await loadLibraryData(config);
        createdPlaylist =
          nextLibrary.playlists.find((playlist) => playlist.id === createdPlaylist?.id) ??
          [...nextLibrary.playlists]
            .filter((playlist) => playlist.name === trimmedName)
            .sort((a, b) => (b.changed ?? b.created ?? "").localeCompare(a.changed ?? a.created ?? ""))[0];
      }

      setLibraryData(nextLibrary);
      setPlaylistName("");
      setPlaylistDescription("");
      setPlaylistPublic(false);
      setPlaylistSeedSongs(null);
      setPlaylistCreatorOpen(false);
      setPlaylistCreateStatus("idle");
      setPlaylistCreateMessage("");

      if (createdPlaylist) {
        await openPlaylist(createdPlaylist);
      } else {
        selectView("playlists");
      }
    } catch (error) {
      setPlaylistCreateStatus("error");
      setPlaylistCreateMessage(getErrorMessage(error));
    }
  }

  async function savePlaylistDetails(playlist: Playlist, details: PlaylistDetailsUpdate) {
    if (!config) return;

    await navidromeClient.updatePlaylist(config, playlist.id, details);
    await invalidateNavidromeData(config);
    const [nextLibrary, updatedPlaylist] = await Promise.all([
      loadLibraryData(config),
      loadPlaylistDetail(config, playlist.id),
    ]);

    setLibraryData(nextLibrary);
    setDetailSelection({ type: "playlist", data: updatedPlaylist });
  }

  async function deletePlaylistAndReturn(playlist: Playlist) {
    if (!config) return;

    await navidromeClient.deletePlaylist(config, playlist.id);
    await invalidateNavidromeData(config);
    const nextLibrary = await loadLibraryData(config);
    setLibraryData(nextLibrary);
    setDetailSelection(null);
    selectView("playlists");
  }

  async function confirmContextPlaylistDelete() {
    if (!playlistDeleteTarget) return;

    setPlaylistDeleteStatus("saving");
    setPlaylistDeleteMessage("Deleting playlist...");

    try {
      await deletePlaylistAndReturn(playlistDeleteTarget);
      setPlaylistDeleteTarget(null);
      setPlaylistDeleteStatus("idle");
      setPlaylistDeleteMessage("");
    } catch (error) {
      setPlaylistDeleteStatus("error");
      setPlaylistDeleteMessage(getErrorMessage(error));
    }
  }

  async function removeSongFromPlaylistAndRefresh(playlist: PlaylistDetail, index: number) {
    if (!config) return;

    await navidromeClient.removePlaylistSong(config, playlist.id, index);
    await invalidateNavidromeData(config);
    const [nextLibrary, updatedPlaylist] = await Promise.all([
      loadLibraryData(config),
      loadPlaylistDetail(config, playlist.id),
    ]);
    setLibraryData(nextLibrary);
    setDetailSelection({ type: "playlist", data: updatedPlaylist });
  }

  async function reorderPlaylistAndRefresh(playlist: PlaylistDetail, songs: Song[]) {
    if (!config) return;

    await navidromeClient.replacePlaylistSongs(config, playlist, songs);
    await invalidateNavidromeData(config);
    const [nextLibrary, updatedPlaylist] = await Promise.all([
      loadLibraryData(config),
      loadPlaylistDetail(config, playlist.id),
    ]);
    setLibraryData(nextLibrary);
    setDetailSelection({ type: "playlist", data: updatedPlaylist });
  }

  async function addSongsToSelectedPlaylist(playlist: Playlist, songs: Song[]) {
    if (!config || playlistAddStatus === "saving") return;

    setPlaylistAddStatus("saving");
    setPlaylistAddMessage(`Adding ${songs.length === 1 ? "song" : `${songs.length} songs`} to ${playlist.name}...`);

    try {
      await navidromeClient.addPlaylistSongs(config, playlist.id, songs);
      await invalidateNavidromeData(config);
      const [nextLibrary, updatedPlaylist] = await Promise.all([
        loadLibraryData(config),
        detailSelection?.type === "playlist" && detailSelection.data.id === playlist.id
          ? loadPlaylistDetail(config, playlist.id).catch(() => null)
          : Promise.resolve(null),
      ]);

      setLibraryData(nextLibrary);
      if (updatedPlaylist) {
        setDetailSelection({ type: "playlist", data: updatedPlaylist });
      }
      setPlaylistAddStatus("idle");
      setPlaylistAddMessage("");
      setSongContextMenu(null);
      setLibraryContextMenu(null);
    } catch (error) {
      setPlaylistAddStatus("error");
      setPlaylistAddMessage(getErrorMessage(error));
    }
  }

  async function addAlbumToPlaylist(playlist: Playlist, album: Album) {
    if (!config) return;

    try {
      const detail = await loadAlbumDetail(config, album.id);
      await addSongsToSelectedPlaylist(playlist, sortAlbumSongs(detail.song ?? []));
    } catch (error) {
      setPlaylistAddStatus("error");
      setPlaylistAddMessage(getErrorMessage(error));
    }
  }

  async function addArtistToPlaylist(playlist: Playlist, artist: Artist) {
    if (!config) return;

    try {
      const detail = await loadArtistDetail(config, artist.id);
      const albums = detail.album ?? [];
      const albumDetails = await Promise.all(albums.slice(0, 50).map((album) => loadAlbumDetail(config, album.id)));
      await addSongsToSelectedPlaylist(playlist, albumDetails.flatMap((album) => album.song ?? []));
    } catch (error) {
      setPlaylistAddStatus("error");
      setPlaylistAddMessage(getErrorMessage(error));
    }
  }

  async function toggleFavorite(kind: FavoriteKind, id: string, favorite: boolean) {
    if (!config) return;

    const busyKey = `${kind}:${id}`;
    setFavoriteBusyKey(busyKey);

    try {
      await navidromeClient.setFavorite(config, kind, id, favorite);
      await invalidateNavidromeData(config);
      const nextLibrary = await loadLibraryData(config);
      setLibraryData(nextLibrary);
      setSongContextMenu(null);
    } catch (error) {
      setPlaylistAddStatus("error");
      setPlaylistAddMessage(getErrorMessage(error));
    } finally {
      setFavoriteBusyKey("");
    }
  }

  async function likeCurrentRadioTrack() {
    if (!radioStationUrl || !radioNowPlayingSongId || radioLikeBusy) return;

    setRadioLikeBusy(true);
    try {
      const result = await submitRadioLike(radioStationUrl, radioNowPlayingSongId);
      if (result?.ok || result?.alreadyLiked || result?.liked) {
        setRadioLikeStatus({
          ...result,
          enabled: result.enabled ?? radioLikeStatus?.enabled ?? true,
          songId: result.songId ?? radioNowPlayingSongId,
          liked: true,
          count: result.count ?? radioLikeStatus?.count ?? 0,
        });
        return;
      }

      const status = await fetchRadioLikeStatus(radioStationUrl);
      setRadioLikeStatus(status);
    } finally {
      setRadioLikeBusy(false);
    }
  }

  function openSongContextMenu(event: MouseEvent<HTMLElement>, song: Song, selectedSongs: Song[] = [song]) {
    setLibraryContextMenu(null);
    setPlaylistAddStatus("idle");
    setPlaylistAddMessage("");
    setSongContextMenu({ song, songs: selectedSongs.some((selectedSong) => selectedSong.id === song.id) ? selectedSongs : [song] });
  }

  function openLibraryContextMenu(event: MouseEvent<HTMLElement>) {
    const target = event.target instanceof HTMLElement ? event.target : null;
    const element = target?.closest<HTMLElement>("[data-context-kind][data-context-id]");
    if (!element || target?.closest(".search-song-row, .track-row, .song-context-menu, .library-context-menu")) return;

    const id = element.dataset.contextId;
    const type = element.dataset.contextKind;
    if (!id || !type) return;

    if (type === "album") {
      const item = albumLookup.get(id);
      if (!item) return;
      setSongContextMenu(null);
      setLibraryContextMenu({ type, item });
      return;
    }

    if (type === "artist") {
      const item = artistLookup.get(id);
      if (!item) return;
      setSongContextMenu(null);
      setLibraryContextMenu({ type, item });
      return;
    }

    if (type === "playlist") {
      const item = playlistLookup.get(id);
      if (!item) return;
      setSongContextMenu(null);
      setLibraryContextMenu({ type, item });
    }
  }

  function clearDetail() {
    setDetailSelection(null);
    setDetailStatus("idle");
    setDetailMessage("");
  }

  function currentSnapshot(): BrowserSnapshot {
    return { activeView, detailSelection };
  }

  function pushBrowserHistory(nextSnapshot: BrowserSnapshot, origin = currentSnapshot()) {
    setBackStack((currentStack) => {
      if (snapshotEquals(currentStack[currentStack.length - 1] ?? null, origin)) return currentStack;
      return [...currentStack, origin].slice(-40);
    });
    setForwardStack([]);
    window.history.pushState({ prismSnapshot: nextSnapshot } satisfies PrismHistoryState, "");
  }

  function replaceBrowserHistory(snapshot: BrowserSnapshot) {
    window.history.replaceState({ prismSnapshot: snapshot } satisfies PrismHistoryState, "");
  }

  function selectView(view: View) {
    cancelArtistPlayback();
    if (["artists", "albums", "songs", "playlists"].includes(view)) setLibraryExpandedState(true);
    const nextSnapshot: BrowserSnapshot = { activeView: view, detailSelection: null };
    if (snapshotEquals(currentSnapshot(), nextSnapshot)) return;

    pushBrowserHistory(nextSnapshot);
    clearDetail();
    setActiveView(view);
    if (view === "songs" && config && !catalogSongsCompleteRef.current && songLibraryStatus !== "loading") void loadSongLibrary();
  }

  async function loadSongLibrary() {
    if (!config) return;
    await syncFullSongCatalog(config, libraryData.albums);
  }

  function openSettings(section?: "radio") {
    const nextSnapshot: BrowserSnapshot = { activeView: "settings", detailSelection: null };
    if (!snapshotEquals(currentSnapshot(), nextSnapshot)) {
      pushBrowserHistory(nextSnapshot);
      clearDetail();
      setActiveView("settings");
    }

    if (section) {
      window.requestAnimationFrame(() => {
        document.getElementById(`settings-panel-${section}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  }

  function openSearchView() {
    selectView("search");
    setSearchFocused(false);
  }

  function navigateBack() {
    if (!backStack.length) return;
    window.history.back();
  }

  function resetPlaybackPosition() {
    pendingResumePositionRef.current = 0;
    setPosition(0);
  }

  function replaceQueue(songs: Song[], startIndex = 0, playlistSource: Playlist | null = null) {
    cancelArtistPlayback();
    if (!songs.length) return;
    const safeStartIndex = Math.min(Math.max(startIndex, 0), songs.length - 1);
    stopTrackTransition(songs[safeStartIndex]?.id !== currentTrack?.id);
    recordListeningHistory();
    tuneOutRadio();
    setActivePlaybackSource("local");
    setPlaylistPlaybackSource(playlistSource);
    setSuppressLocalFooter(false);
    scrobbledPlayRef.current = "";
    locallyRecordedPlayRef.current = "";
    const nextQueue = shuffleEnabled
      ? [songs[safeStartIndex], ...shuffled(songs.filter((_, index) => index !== safeStartIndex))]
      : songs;
    setSourceQueue(songs);
    setQueue(nextQueue);
    setCurrentIndex(shuffleEnabled ? 0 : safeStartIndex);
    resetPlaybackPosition();
    setPlayerError("");
    setIsPlaying(true);
  }

  function appendToQueue(song: Song) {
    setQueue((currentQueue) => [...currentQueue, song]);
    setSourceQueue((currentSourceQueue) => [...currentSourceQueue, song]);
  }

  function insertNextInQueue(song: Song) {
    setQueue((currentQueue) => {
      if (!currentQueue.length) return [song];
      const nextQueue = [...currentQueue];
      nextQueue.splice(currentIndex + 1, 0, song);
      return nextQueue;
    });
    setSourceQueue((currentSourceQueue) => {
      const sourceIndex = currentTrack ? currentSourceQueue.indexOf(currentTrack) : -1;
      const nextSourceQueue = [...currentSourceQueue];
      nextSourceQueue.splice(sourceIndex >= 0 ? sourceIndex + 1 : nextSourceQueue.length, 0, song);
      return nextSourceQueue;
    });
  }

  function playSong(song: Song) {
    cancelArtistPlayback();
    const existingIndex = queue.findIndex((queuedSong) => queuedSong.id === song.id);
    stopTrackTransition(existingIndex !== currentIndex);
    recordListeningHistory();
    tuneOutRadio();
    setActivePlaybackSource("local");
    setPlaylistPlaybackSource(null);
    setSuppressLocalFooter(false);

    if (existingIndex >= 0) {
      scrobbledPlayRef.current = "";
      locallyRecordedPlayRef.current = "";
      setCurrentIndex(existingIndex);
      resetPlaybackPosition();
      setPlayerError("");
      setIsPlaying(true);
      return;
    }

    scrobbledPlayRef.current = "";
    locallyRecordedPlayRef.current = "";
    setQueue((currentQueue) => [...currentQueue, song]);
    setSourceQueue((currentSourceQueue) => [...currentSourceQueue, song]);
    setCurrentIndex(queue.length);
    resetPlaybackPosition();
    setPlayerError("");
    setIsPlaying(true);
  }

  function playNext(fromTrackEnd = false) {
    if (!fromTrackEnd) cancelArtistPlayback();
    if (!queue.length) return;
    if (!fromTrackEnd) stopTrackTransition();
    recordListeningHistory(fromTrackEnd, fromTrackEnd ? playerDuration || currentTrack?.duration || position : position);
    const transition = advancePlaybackQueue(
      { queue, sourceQueue, currentIndex, shuffleEnabled, repeatMode },
      fromTrackEnd,
      shuffled,
    );

    if (transition.effect === "restart") {
      scrobbledPlayRef.current = "";
      locallyRecordedPlayRef.current = "";
      seekTo(0);
      pendingResumePositionRef.current = 0;
      setIsPlaying(true);
      void getActiveAudio()?.play().catch(() => {
        setPlayerError("Playback was blocked by the browser.");
      });
      return;
    }

    if (transition.effect === "stop") {
      setIsPlaying(false);
      seekTo(0);
      return;
    }

    getActiveAudio()?.pause();
    scrobbledPlayRef.current = "";
    locallyRecordedPlayRef.current = "";
    if (transition.queue !== queue) setQueue(transition.queue);
    setCurrentIndex(transition.currentIndex);
    resetPlaybackPosition();
    setPlayerError("");
    setIsPlaying(true);
  }

  async function advanceWithPreloadedTrack(fromTrackEnd = false) {
    const activeAudio = getActiveAudio();
    const standbyAudio = getStandbyAudio();
    const nextIndex = currentIndex + 1;

    if (!activeAudio || !standbyAudio || !nextTrack || !nextStreamUrl || standbyAudio.src !== nextStreamUrl) return false;
    if (standbyAudio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return false;

    const transitionGeneration = transitionGenerationRef.current;
    transitionInProgressRef.current = true;
    recordListeningHistory(true, activeAudio.currentTime);
    scrobbledPlayRef.current = "";
    locallyRecordedPlayRef.current = "";

    const fadeSeconds = fromTrackEnd ? 0 : appSettings.trackTransitionSeconds;
    const fadeDurationMs = fadeSeconds * 1000;
    crossfadeOutgoingAudioRef.current = fadeDurationMs > 0 ? activeAudio : null;
    standbyAudio.muted = isMuted;
    standbyAudio.volume = fadeDurationMs > 0 ? 0 : volumeRef.current;

    // Select the destination before play() resolves: a decoder/network wait
    // belongs to the new song, rather than leaving the finished song displayed.
    const nextSlot = activeAudioSlotRef.current === 0 ? 1 : 0;
    activeAudioSlotRef.current = nextSlot;
    setActiveAudioSlot(nextSlot);
    setCurrentIndex(nextIndex);
    setPosition(0);
    setLocalBuffering(true);
    setPlayerDuration(Number.isFinite(standbyAudio.duration) && standbyAudio.duration > 0 ? standbyAudio.duration : nextTrack.duration || 0);
    setPlayerError("");
    if (!fadeDurationMs) {
      activeAudio.pause();
      activeAudio.removeAttribute("src");
      activeAudio.load();
    }

    try {
      await standbyAudio.play();
    } catch {
      if (transitionGenerationRef.current === transitionGeneration) {
        transitionInProgressRef.current = false;
        crossfadeOutgoingAudioRef.current = null;
        activeAudio.pause();
        activeAudio.volume = volumeRef.current;
        setTransitionCompleteNonce((nonce) => nonce + 1);
      }
      // The active player's effect owns errors and the bounded stream fallback.
      // Selection has already advanced, so the old ended handler must not skip again.
      return true;
    }

    if (transitionGenerationRef.current !== transitionGeneration) {
      if (standbyAudio !== getActiveAudio()) {
        standbyAudio.pause();
        standbyAudio.currentTime = 0;
        standbyAudio.volume = volumeRef.current;
      }
      return true;
    }

    setLocalBuffering(false);
    if (!fadeDurationMs) {
      activeAudio.pause();
      activeAudio.currentTime = 0;
      activeAudio.volume = volumeRef.current;
      transitionInProgressRef.current = false;
      crossfadeOutgoingAudioRef.current = null;
      setTransitionCompleteNonce((nonce) => nonce + 1);
      return true;
    }

    const startedAt = performance.now();
    clearTrackTransitionTimer();
    transitionTimerRef.current = window.setInterval(() => {
      const progress = Math.min((performance.now() - startedAt) / fadeDurationMs, 1);
      activeAudio.volume = volumeRef.current * (1 - progress);
      standbyAudio.volume = volumeRef.current * progress;
      if (progress < 1) return;

      clearTrackTransitionTimer();
      activeAudio.pause();
      activeAudio.currentTime = 0;
      activeAudio.volume = volumeRef.current;
      standbyAudio.volume = volumeRef.current;
      transitionInProgressRef.current = false;
      crossfadeOutgoingAudioRef.current = null;
      setTransitionCompleteNonce((nonce) => nonce + 1);
    }, 50);

    return true;
  }

  function guardLocalPlayback(audio: HTMLAudioElement) {
    if (audio === getActiveAudio() || audio === crossfadeOutgoingAudioRef.current) return true;
    // A delayed engine/play request must not make the preloaded player audible.
    audio.pause();
    return false;
  }

  function handleLocalTimeUpdate(audio: HTMLAudioElement) {
    if (!guardLocalPlayback(audio) || audio !== getActiveAudio()) return;
    if (!audio.seeking) setPosition(audio.currentTime);

    const duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : currentTrack?.duration || 0;
    if (Number.isFinite(audio.duration) && audio.duration > 0) setPlayerDuration(audio.duration);
    if (
      isPlaying
      && !transitionInProgressRef.current
      && appSettings.trackTransitionSeconds > 0
      && repeatMode !== "one"
      && nextTrack
      && !audio.seeking
      && duration > 0
      && duration - audio.currentTime <= appSettings.trackTransitionSeconds
    ) {
      void advanceWithPreloadedTrack();
    }
  }

  function handleLocalTrackEnded(audio: HTMLAudioElement) {
    if (!isPlaying || audio !== getActiveAudio() || transitionInProgressRef.current) return;
    if (nextTrack && repeatMode !== "one") {
      void advanceWithPreloadedTrack(true).then((advanced) => {
        if (!advanced) playNext(true);
      });
      return;
    }
    playNext(true);
  }

  function playPrevious() {
    cancelArtistPlayback();
    if (!queue.length) return;
    stopTrackTransition();
    recordListeningHistory();
    getActiveAudio()?.pause();
    scrobbledPlayRef.current = "";
    locallyRecordedPlayRef.current = "";
    setCurrentIndex((index) => Math.max(index - 1, 0));
    resetPlaybackPosition();
    setPlayerError("");
    setIsPlaying(true);
  }

  function seekTo(nextPosition: number) {
    const audio = getActiveAudio();
    if (!audio || !Number.isFinite(nextPosition)) return;
    if (preparingFlac) {
      pendingResumePositionRef.current = Math.max(0, Math.min(nextPosition, currentTrack?.duration || nextPosition));
      setPosition(pendingResumePositionRef.current);
      return;
    }
    audio.currentTime = Math.max(0, Math.min(nextPosition, playerDuration || currentTrack?.duration || nextPosition));
    // The engine may clamp or reject a seek. Publish its confirmed position on seeked.
    if (!audio.seeking) setPosition(audio.currentTime);
    setDiscordPresenceSyncNonce((nonce) => nonce + 1);
  }

  function handleLocalSeeked(audio: HTMLAudioElement) {
    if (audio !== getActiveAudio()) return;
    // An explicit seek to the exact endpoint means skip the remaining audio tail.
    if (isPlaying && !audio.seeking && Number.isFinite(audio.duration) && audio.duration > 0 && audio.currentTime >= audio.duration) {
      handleLocalTrackEnded(audio);
      return;
    }
    handleLocalTimeUpdate(audio);
  }

  function handleLoadedMetadata(audio: HTMLAudioElement) {
    if (audio !== getActiveAudio()) return;
    const duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : currentTrack?.duration || 0;
    setPlayerDuration(duration);

    const resumePosition = pendingResumePositionRef.current;
    pendingResumePositionRef.current = 0;

    if (!audio || !currentTrack || resumePosition <= 0) return;

    const safeDuration = duration || currentTrack.duration || 0;
    const safePosition = safeDuration > 0 ? Math.min(resumePosition, Math.max(safeDuration - 2, 0)) : resumePosition;

    if (safePosition <= 0) return;
    audio.currentTime = safePosition;
    if (!audio.seeking) setPosition(audio.currentTime);
  }

  function retryServerStream(audio: HTMLAudioElement) {
    const active = audio === getActiveAudio();
    const track = active ? currentTrack : nextTrack;
    const rawSource = active ? currentFlacSource : nextFlacSource;
    if (rawSource && audio.src.startsWith("blob:") && compatibility.reject(rawSource, audio.src)) {
      if (active) pendingResumePositionRef.current = audio.currentTime || pendingResumePositionRef.current;
      return true;
    }
    if (!track || !audio.src || audio.src !== (active ? currentStreamUrl : nextStreamUrl) || new URL(audio.src).searchParams.get("format") !== "raw") return false;
    if (active) pendingResumePositionRef.current = audio.currentTime || pendingResumePositionRef.current;
    setServerStreamFallbacks(previous => previous.has(track.id) ? previous : new Set([...previous, track.id]));
    return true;
  }

  function handleLocalStreamError(audio: HTMLAudioElement) {
    if (retryServerStream(audio)) return;
    if (audio === getActiveAudio() && currentTrack) {
      setIsPlaying(false);
      setPlayerError("Track stream failed.");
    }
  }

  function handleLocalDurationChange(audio: HTMLAudioElement) {
    if (audio !== getActiveAudio() || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
    setPlayerDuration(audio.duration);
  }

  function persistPlaybackSnapshot(positionOverride = position) {
    if (!queue.length) {
      preferenceStorage.removeItem(PLAYBACK_STATE_KEY);
      return;
    }

    const safeIndex = Math.min(Math.max(currentIndex, 0), queue.length - 1);
    const safePosition = clampNumber(positionOverride, 0, 24 * 60 * 60);
    preferenceStorage.setItem(
      PLAYBACK_STATE_KEY,
      JSON.stringify({
        queue,
        sourceQueue,
        currentIndex: safeIndex,
        position: safePosition,
        shuffleEnabled,
        repeatMode,
      }),
    );
  }

  function selectQueueTrack(index: number) {
    cancelArtistPlayback();
    tuneOutRadio();
    setSuppressLocalFooter(false);
    stopTrackTransition();
    getActiveAudio()?.pause();
    scrobbledPlayRef.current = "";
    setCurrentIndex(index);
    resetPlaybackPosition();
    setPlayerError("");
    setIsPlaying(true);
  }

  function cycleRepeatMode() {
    setRepeatMode(nextRepeatMode);
  }

  function toggleShuffle() {
    if (queue.length < 2 || !currentTrack) return;
    stopTrackTransition();
    const next = toggleShuffleTraversal(
      { queue, sourceQueue, currentIndex, shuffleEnabled },
      shuffled,
      (song) => song.id,
    );
    setQueue(next.queue);
    setCurrentIndex(next.currentIndex);
    setShuffleEnabled(next.shuffleEnabled);
  }

    function reorderQueueItem(fromIndex: number, insertAtIndex: number) {
      if (!queue[fromIndex]) return;
      const toIndex = insertAtIndex > fromIndex ? insertAtIndex - 1 : insertAtIndex;
      if (fromIndex === toIndex) return;
      stopTrackTransition();

    setQueue((currentQueue) => {
      const nextQueue = [...currentQueue];
      const [movedSong] = nextQueue.splice(fromIndex, 1);
      nextQueue.splice(toIndex, 0, movedSong);
      return nextQueue;
    });

    if (!shuffleEnabled) {
      setSourceQueue((currentSourceQueue) => {
        const nextSourceQueue = [...currentSourceQueue];
        const [movedSong] = nextSourceQueue.splice(fromIndex, 1);
        nextSourceQueue.splice(toIndex, 0, movedSong);
        return nextSourceQueue;
      });
    }

    if (currentIndex === fromIndex) {
      setCurrentIndex(toIndex);
    } else if (fromIndex < currentIndex && toIndex >= currentIndex) {
      setCurrentIndex((index) => index - 1);
    } else if (fromIndex > currentIndex && toIndex <= currentIndex) {
      setCurrentIndex((index) => index + 1);
    }
  }

    function dropQueueItem(insertAtIndex: number, fromIndex = draggedQueueIndex) {
      if (fromIndex == null) return;
      reorderQueueItem(fromIndex, insertAtIndex);
    setDraggedQueueIndex(null);
    setDragOverQueueIndex(null);
  }

  function removeQueueItem(index: number) {
    if (!queue[index]) return;
    stopTrackTransition();

    const removingCurrentTrack = index === currentIndex;
    setQueue((currentQueue) => currentQueue.filter((_, queueIndex) => queueIndex !== index));
    setSourceQueue((currentSourceQueue) => removeSourceQueueOccurrence(currentSourceQueue, queue[index], (song) => song.id));

    if (queue.length <= 1) {
      getActiveAudio()?.pause();
      setCurrentIndex(0);
      resetPlaybackPosition();
      setIsPlaying(false);
      return;
    }

    if (index < currentIndex) {
      setCurrentIndex((current) => Math.max(0, current - 1));
    } else if (removingCurrentTrack) {
      getActiveAudio()?.pause();
      scrobbledPlayRef.current = "";
      setCurrentIndex(Math.min(currentIndex, queue.length - 2));
      resetPlaybackPosition();
      setPlayerError("");
      setIsPlaying(true);
    }
  }

  function clearQueue() {
    cancelArtistPlayback();
    stopTrackTransition();
    getActiveAudio()?.pause();
    setQueue([]);
    setSourceQueue([]);
    setCurrentIndex(0);
    resetPlaybackPosition();
    setPlayerDuration(0);
    setPlayerError("");
    setIsPlaying(false);
  }

  function closePlaylistCreator() {
    setPlaylistCreatorOpen(false);
    setPlaylistName("");
    setPlaylistDescription("");
    setPlaylistPublic(false);
    setPlaylistSeedSongs(null);
  }

  function createPlaylistFromSongs(name: string, songs: Song[]) {
    setPlaylistName(name);
    setPlaylistDescription("");
    setPlaylistPublic(false);
    setPlaylistFromQueue(false);
    setPlaylistSeedSongs(songs);
    setSongContextMenu(null);
    setLibraryContextMenu(null);
    setPlaylistCreatorOpen(true);
  }

  function togglePlayback() {
    cancelArtistPlayback();
    if (activePlaybackSource === "radio" && radioStationUrl) {
      const radioAudio = radioAudioRef.current;
      if (isRadioPlaying) {
        radioAudio?.pause();
        setRadioMessage("Radio paused.");
      } else if (radioAudio?.src) {
        void radioAudio.play().catch(() => {
          setRadioStatus("error");
          setRadioMessage("The stream could not resume.");
        });
      } else {
        void tuneInRadio();
      }
      return;
    }

    if (!queue.length) return;
    const audio = getActiveAudio();

    if (isPlaying) {
      // Cancel any crossfade and clear the standby player without resetting
      // the active element, so playback resumes from the paused position.
      stopTrackTransition();
      setIsPlaying(false);
      return;
    }

    tuneOutRadio();
    setSuppressLocalFooter(false);
    if (audio && currentStreamUrl) {
      const requestedSource = audio.src;
      void audio.play().catch(() => {
        if (audio.src !== requestedSource || (audio.error && retryServerStream(audio))) return;
        setPlayerError("Playback was blocked by the browser.");
      });
    }

    setIsPlaying(true);
  }

  mediaShortcutHandlerRef.current = (action) => {
    if (action === "toggle") {
      togglePlayback();
      return;
    }

    // Live radio has no meaningful next/previous track control. Returning
    // here also prevents a media key from changing a paused local queue
    // behind an active Subwave session.
    if (activePlaybackSource === "radio" && radioStationUrl) return;

    if (action === "next") playNext(false);
    if (action === "previous") playPrevious();
  };

  function setPlayerVolume(nextVolume: number) {
    const clampedVolume = Math.min(1, Math.max(0, nextVolume));
    const audio = getActiveAudio();
    if (audio) audio.volume = clampedVolume;
    setVolume(clampedVolume);
    updateAppSettings({ ...appSettings, lastVolume: clampedVolume });
  }

  function toggleMuted() {
    setIsMuted((muted) => !muted);
  }

  async function resetConnection() {
    cancelArtistPlayback();
    try {
      await clearNativePassword();
    } catch (error) {
      setStatus("error");
      setStatusMessage(`Could not remove the saved password. ${getErrorMessage(error)}`);
      return;
    }

    libraryRefreshGenerationRef.current += 1;
    catalogSongSyncGenerationRef.current += 1;
    songLibraryRef.current = [];
    lastLibraryScanRef.current = null;
    libraryScanWasInProgressRef.current = false;
    const catalogKey = config ? libraryCatalogKey(config) : null;
    if (catalogKey) void deleteLibraryCatalog(catalogKey).catch(() => undefined);
    if (config) queryClient.removeQueries({ queryKey: navidromeKeys.artists(config) });
    catalogHydratedKeyRef.current = "";
    setArtworkCatalogKey("");
    catalogSongsCompleteRef.current = false;
    setArtistImageCache({});
    preferenceStorage.removeItem(STORAGE_KEY);
    preferenceStorage.removeItem(LAST_PLAYED_TRACK_KEY);
    preferenceStorage.removeItem(PLAYBACK_STATE_KEY);
    setConfig(null);
    setForm(emptyConfig);
    setListenerName("");
    setLibraryData(emptyLibraryData);
    setArtistImageCache({});
    libraryDataRef.current = emptyLibraryData;
    setSongLibrary([]);
    setSongLibraryStatus("idle");
    setDetailSelection(null);
    setBackStack([]);
    setForwardStack([]);
    setSearchQuery("");
    setSearchResults(emptySearchResults);
    setSearchStatus("idle");
    setQueue([]);
    setSourceQueue([]);
    setLastPlayedTrack(null);
    setCurrentIndex(0);
    setIsPlaying(false);
    setStatus("idle");
    setLibraryStatus("idle");
    setCatalogStatus("idle");
    setCatalogProgress(null);
    setStatusMessage("Add a Navidrome server to start syncing.");
    setSetupOpen(true);
    setActiveView("settings");
    replaceBrowserHistory({ activeView: "settings", detailSelection: null });
  }

  useEffect(() => {
    if (!isTauriDesktopApp()) {
      // Remove a password that may have been saved by an older browser preview.
      const stored = readStoredConfig();
      if (stored?.password) writeStoredConfig({ ...stored, password: stored.password });
      return;
    }

    if (!appSettings.discordPresenceEnabled) {
      setDiscordPresenceStatus("idle");
      void invoke("clear_discord_presence").catch(() => undefined);
      return;
    }

    const radioPresence = activePlaybackSource === "radio" && isRadioPlaying && radioNowPlaying;
    const localPresence = activePlaybackSource === "local" && isPlaying && currentTrack;

    if (!radioPresence && !localPresence) {
      setDiscordPresenceStatus("idle");
      void invoke("clear_discord_presence").catch(() => undefined);
      return;
    }

    const track = radioPresence || localPresence;
    if (!track) return;

    setDiscordPresenceStatus("connecting");
    void invoke("update_discord_presence", {
      presence: {
        title: track.title ?? "Live radio",
        artist: track.artist ?? (radioPresence ? "Subwave" : "Unknown artist"),
        station: radioPresence ? radioStationName(radioStationState, radioStationUrl, appSettings.radioStationNames[radioStationUrl]) : null,
        playing: radioPresence ? true : isPlaying,
        startedAt: radioPresence || !isPlaying ? null : Date.now() - Math.round(position * 1000),
      },
    }).catch(() => undefined);
  }, [activePlaybackSource, appSettings.discordPresenceEnabled, currentTrack?.id, discordPresenceSyncNonce, isPlaying, isRadioPlaying, radioNowPlaying?.artist, radioNowPlaying?.album, radioNowPlaying?.title, radioStationState, radioStationUrl]);

  useEffect(() => () => {
    if (isTauriDesktopApp()) void invoke("clear_discord_presence").catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!isTauriDesktopApp()) return;

    let unlisten: (() => void) | undefined;
    void listen<{ state: DiscordPresenceStatus }>("discord-presence-status", (event) => {
      setDiscordPresenceStatus(event.payload.state);
    }).then((nextUnlisten) => {
      unlisten = nextUnlisten;
    });

    return () => unlisten?.();
  }, []);

  useEffect(() => {
    if (!isTauriDesktopApp()) return;

    let cancelled = false;
    void loadNativeStoredConfig()
      .then((storedConfig) => {
        if (cancelled || !storedConfig) return;
        setConfig(storedConfig);
        setForm(storedConfig);
        setSetupOpen(false);
        setLibraryStatus("loading");
        setStatus("checking");
        setStatusMessage("Loading your saved Navidrome connection...");
      })
      .catch((error) => {
        if (cancelled) return;
        setStatus("error");
        setStatusMessage(`Could not access the saved password. ${getErrorMessage(error)}`);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setListenerName("");
    if (!config) return;
    const controller = new AbortController();
    void navidromeClient.profileName(config, controller.signal)
      .then((name) => {
        if (!controller.signal.aborted) setListenerName(name);
      })
      .catch(() => { /* The greeting is optional; the library remains usable. */ });
    return () => controller.abort();
  }, [config?.serverUrl, config?.username, config?.password]);

  useEffect(() => {
    if (!config) return;
    const catalogKey = libraryCatalogKey(config);
    let cancelled = false;
    catalogHydratedKeyRef.current = "";
    catalogSongsCompleteRef.current = false;
    catalogSongSyncGenerationRef.current += 1;
    setCatalogStatus("hydrating");

    catalogHydrationRef.current = readLibraryCatalog<CachedLibraryData, Song>(catalogKey)
      .then((snapshot) => {
        if (cancelled) return;
        if (snapshot?.version === 1) {
          const { artists, ...cachedLibrary } = snapshot.library;
          const artistKey = navidromeKeys.artists(config);
          if (artists && queryClient.getQueryData(artistKey) === undefined) {
            queryClient.setQueryData(artistKey, artists, { updatedAt: 1 });
          }
          setLibraryData(cachedLibrary);
          libraryDataRef.current = cachedLibrary;
          songLibraryRef.current = snapshot.songs;
          setSongLibrary(snapshot.songs);
          setArtistImageCache(normalizeArtistImageCache(snapshot.artistImages));
          setSongLibraryStatus(snapshot.songs.length ? "ready" : "idle");
          catalogSongsCompleteRef.current = snapshot.songsComplete;
          setLibraryStatus("ready");
          setCatalogStatus("stale");
          setStatusMessage(`Showing your saved library from ${new Date(snapshot.savedAt).toLocaleString()}. Refreshing in the background...`);
        } else {
          setCatalogStatus("idle");
        }
      })
      .catch(() => {
        if (!cancelled) setCatalogStatus("error");
      })
      .finally(() => {
        if (!cancelled) {
          catalogHydratedKeyRef.current = catalogKey;
          setArtworkCatalogKey(catalogKey);
        }
      });

    return () => { cancelled = true; catalogSongSyncGenerationRef.current += 1; };
  }, [config?.serverUrl, config?.username]);

  useEffect(() => {
    if (!config) return;
    const catalogKey = libraryCatalogKey(config);
    if (artworkCatalogKey !== catalogKey) return;

    const timer = window.setTimeout(() => {
      void writeLibraryCatalog<CachedLibraryData, Song>({
        key: catalogKey,
        version: 1,
        savedAt: new Date().toISOString(),
        library: { ...libraryData, artists: artistQuery.data },
        songs: songLibrary,
        artistImages: artistImageCache,
        songsComplete: catalogSongsCompleteRef.current,
      }).catch(() => setCatalogStatus("error"));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [config?.serverUrl, config?.username, artworkCatalogKey, libraryData, songLibrary, artistImageCache, artistQuery.data]);

  useEffect(() => {
    if (config) {
      void refreshLibrary(config);
    }
  }, [config?.serverUrl, config?.username, config?.password]);

  useEffect(() => {
    if (!config) return;
    const scanConfig = config as NavidromeConfig;

    let cancelled = false;

    async function checkForLibraryUpdates() {
      if (
        cancelled
        || document.visibilityState === "hidden"
        || libraryRefreshInFlightRef.current
        || libraryScanCheckInFlightRef.current
      ) return;

      libraryScanCheckInFlightRef.current = true;
      try {
        const scanStatus = await fetchNavidromeScanStatus(scanConfig);
        if (scanStatus?.scanning) {
          libraryScanWasInProgressRef.current = true;
          return;
        }

        const nextLastScan = scanTimestamp(scanStatus?.lastScan);
        const previousLastScan = lastLibraryScanRef.current;
        const shouldRefreshAfterScan = libraryScanWasInProgressRef.current;

        if (cancelled || !nextLastScan) return;
        if (!previousLastScan && !shouldRefreshAfterScan) {
          lastLibraryScanRef.current = nextLastScan;
          return;
        }
        const scanAdvanced = previousLastScan ? scanHasAdvanced(previousLastScan, nextLastScan) : false;
        if (!shouldRefreshAfterScan && !scanAdvanced) return;

        const refreshed = await refreshLibrary(scanConfig);
        if (refreshed) {
          lastLibraryScanRef.current = nextLastScan;
          libraryScanWasInProgressRef.current = false;
        }
      } catch {
        // Keep the active library and try again on the next foreground check.
      } finally {
        libraryScanCheckInFlightRef.current = false;
      }
    }

    function checkWhenVisible() {
      if (document.visibilityState === "visible") void checkForLibraryUpdates();
    }

    const interval = window.setInterval(() => void checkForLibraryUpdates(), LIBRARY_SCAN_POLL_INTERVAL_MS);
    window.addEventListener("focus", checkWhenVisible);
    document.addEventListener("visibilitychange", checkWhenVisible);
    void checkForLibraryUpdates();

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.removeEventListener("focus", checkWhenVisible);
      document.removeEventListener("visibilitychange", checkWhenVisible);
    };
  }, [config]);

  useEffect(() => {
    if (!appSettings.analyticsEnabled) return;
    if (config && libraryStatus !== "ready") return;

    const lastPing = preferenceStorage.getItem(ANALYTICS_LAST_PING_KEY);
    const lastPingTime = lastPing ? new Date(lastPing).getTime() : 0;
    const shouldPing = !lastPingTime || Date.now() - lastPingTime > 12 * 60 * 60 * 1000;

    if (!shouldPing) return;

    void sendAnalyticsPing(libraryData, artistCount)
      .then(() => preferenceStorage.setItem(ANALYTICS_LAST_PING_KEY, new Date().toISOString()))
      .catch(() => undefined);
  }, [appSettings.analyticsEnabled, config, libraryData, libraryStatus, artistCount]);

  useEffect(() => {
    if (!rightPanelOpen) return;
    const isRadioLyricsSession = radioStatus === "playing" || radioStatus === "checking";

    setRadioLyricsOffsetMs(0);
    if (isRadioLyricsSession) {
      setLyricsLines([]);
      setLyricsStatus("empty");
      if (radioStationState?.lyrics?.enabled !== true) {
        setLyricsMessage(radioStationState?.lyrics?.enabled === false
          ? "Lyrics are switched off on this station."
          : "This station does not advertise lyrics support yet.");
        return;
      }
      if (radioStatus !== "playing" || !radioNowPlayingSongId) {
        setLyricsMessage("Waiting for track information.");
        return;
      }
      const controller = new AbortController();
      let retryTimer: number | undefined;
      let attempts = 0;
      setLyricsStatus("loading");
      setLyricsMessage("");
      async function load() {
        const result = await fetchRadioLyrics(radioStationUrl, radioNowPlayingSongId, controller.signal);
        if (controller.signal.aborted) return;
        if (result.state === "ready") {
          setLyricsLines(result.lines);
          setRadioLyricsOffsetMs(result.offsetMs);
          setLyricsStatus(result.lines.length ? "ready" : "empty");
          setLyricsMessage(result.lines.length ? "" : "No lyrics for this radio track.");
        } else if (result.state === "unavailable" && result.retryAfterMs != null && attempts++ < 3) {
          // Only outages retry. Respect the station's window and cap the attempts.
          retryTimer = window.setTimeout(() => void load(), Math.min(2_147_483_647, Math.max(result.retryAfterMs!, 5_000 * 2 ** attempts)));
        } else {
          setLyricsStatus("empty");
          setLyricsMessage({
            unsupported: "This station does not support lyrics yet.",
            disabled: "Lyrics are switched off on this station.",
            locked: "This station requires listener authentication for lyrics.",
            stale: "Lyrics are not available for this radio track anymore.",
            unavailable: "Radio lyrics are temporarily unavailable.",
          }[result.state]);
        }
      }
      void load();
      return () => { controller.abort(); window.clearTimeout(retryTimer); };
    }

    if (!config || !currentTrack) {
      setLyricsStatus("idle");
      setLyricsLines([]);
      setLyricsMessage(currentTrack ? "Connect to Navidrome to load lyrics." : "Play a track to load lyrics.");
      return;
    }

    const controller = new AbortController();
    setLyricsStatus("loading");
    setLyricsLines([]);
    setLyricsMessage("");

    void navidromeClient.lyrics(config, currentTrack, controller.signal)
      .then((lines) => {
        if (controller.signal.aborted) return;
        setLyricsLines(lines);
        setLyricsStatus(lines.length ? "ready" : "empty");
        setLyricsMessage(lines.length ? "" : "No lyrics found for this track.");
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setLyricsLines([]);
        setLyricsStatus("error");
        setLyricsMessage("Lyrics are unavailable for this track.");
      });

    return () => {
      controller.abort();
    };
  }, [config, currentTrack, radioStatus, rightPanelOpen, radioStationUrl, radioNowPlayingSongId, radioStationState?.lyrics?.enabled]);

  useEffect(() => {
    [primaryAudioRef.current, secondaryAudioRef.current].forEach((audio) => {
      if (audio) audio.volume = volume;
    });
  }, [volume]);

  useEffect(() => {
    if (primaryAudioRef.current) primaryAudioRef.current.muted = isMuted;
    if (secondaryAudioRef.current) secondaryAudioRef.current.muted = isMuted;
    if (radioAudioRef.current) radioAudioRef.current.muted = isMuted;
  }, [isMuted]);

  useEffect(() => {
    setRadioStationInput(appSettings.radioStationUrl);
  }, [appSettings.radioStationUrl]);

  useEffect(() => {
    setRadioVolume(appSettings.lastVolume);
    if (radioAudioRef.current) radioAudioRef.current.volume = appSettings.lastVolume;
  }, [appSettings.lastVolume]);

  useEffect(() => {
    if (!radioStationUrl) return;
    if (!isRadioPlaying) return;
    void fetchRadioSchedule(radioStationUrl)
      .then(setRadioSchedule)
      .catch(() => setRadioSchedule(null));
    void fetchRadioSession(radioStationUrl)
      .then(applyRadioSession)
      .catch(() => setRadioSession(null));
    const interval = window.setInterval(() => {
      const requestGeneration = radioGenerationRef.current;
      void fetchRadioState(radioStationUrl)
        .then((nextState) => applyRadioStationState(nextState, requestGeneration))
        .catch(() => undefined);
      void fetchRadioSchedule(radioStationUrl)
        .then(setRadioSchedule)
        .catch(() => undefined);
      void fetchRadioSession(radioStationUrl)
        .then(applyRadioSession)
        .catch(() => undefined);
    }, 12000);

    return () => {
      window.clearInterval(interval);
      if (radioPromoteTimerRef.current != null) {
        window.clearTimeout(radioPromoteTimerRef.current);
        radioPromoteTimerRef.current = null;
      }
    };
  }, [radioStationUrl, isRadioPlaying]);

  useEffect(() => {
    const audio = radioAudioRef.current;
    if (!audio) return;

    function reconnectRadio() {
      radioWatchdogTimerRef.current = null;
      const audio = radioAudioRef.current;
      if (!audio || !radioStationUrl || audio.paused || !audio.src) return;

      if (audio.readyState >= HAVE_FUTURE_DATA && audio.currentTime > radioWatchdogArmedAtRef.current) {
        radioRetryCountRef.current = 0;
        setRadioStatus("playing");
        return;
      }

      const myGeneration = radioGenerationRef.current;
      const delay = Math.min(RADIO_RECONNECT_BASE_MS * 2 ** radioRetryCountRef.current, RADIO_RECONNECT_MAX_MS);
      radioRetryCountRef.current += 1;
      audio.src = buildRadioPlaybackUrl(radioStationUrl);
      audio.volume = radioVolume;
      setIsRadioTuning(true);
      setRadioStatus("checking");
      setRadioMessage("Reconnecting radio...");

      void audio.play().then(() => {
        if (radioGenerationRef.current !== myGeneration) return;
        radioRetryCountRef.current = 0;
        setSuppressLocalFooter(false);
        setIsRadioTuning(false);
        setRadioStatus("playing");
        setRadioMessage("");
      }).catch(() => {
        if (radioGenerationRef.current !== myGeneration) return;
        radioWatchdogArmedAtRef.current = audio.currentTime;
        radioWatchdogTimerRef.current = window.setTimeout(reconnectRadio, delay);
      });
    }

    function armRadioWatchdog(delay = 5000) {
      const activeAudio = radioAudioRef.current;
      if (!activeAudio || !radioStationUrl || activeAudio.paused || !activeAudio.src) return;
      clearRadioWatchdog();
      radioWatchdogArmedAtRef.current = activeAudio.currentTime;
      radioWatchdogTimerRef.current = window.setTimeout(reconnectRadio, delay);
    }

    function handlePlaying() {
      clearRadioWatchdog();
      radioRetryCountRef.current = 0;
      setIsRadioTuning(false);
      setRadioStatus("playing");
      setRadioMessage("");
    }

    function handleWaiting() {
      setRadioStatus((currentStatus) => (currentStatus === "playing" ? "checking" : currentStatus));
      armRadioWatchdog();
    }

    function handleStalled() {
      armRadioWatchdog();
    }

    function handleError() {
      const activeAudio = radioAudioRef.current;
      if (!activeAudio || !radioStationUrl || activeAudio.paused || !activeAudio.src) return;
      const delay = Math.min(RADIO_RECONNECT_BASE_MS * 2 ** radioRetryCountRef.current, RADIO_RECONNECT_MAX_MS);
      armRadioWatchdog(delay);
    }

    audio.addEventListener("playing", handlePlaying);
    audio.addEventListener("waiting", handleWaiting);
    audio.addEventListener("stalled", handleStalled);
    audio.addEventListener("error", handleError);

    return () => {
      clearRadioWatchdog();
      audio.removeEventListener("playing", handlePlaying);
      audio.removeEventListener("waiting", handleWaiting);
      audio.removeEventListener("stalled", handleStalled);
      audio.removeEventListener("error", handleError);
    };
  }, [radioStationUrl, radioVolume]);

  useEffect(() => {
    if (!isRadioPlaying) return;
    setRadioClockNow(Date.now());
    const interval = window.setInterval(() => setRadioClockNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [isRadioPlaying]);

  useEffect(() => {
    if (!currentTrack) return;
    setLastPlayedTrack(currentTrack);
    preferenceStorage.setItem(LAST_PLAYED_TRACK_KEY, JSON.stringify(currentTrack));
  }, [currentTrack]);

  useEffect(() => {
    const audio = getActiveAudio();
    if (!audio) return;

    if (preparingFlac) {
      audio.pause(); audio.removeAttribute("src"); audio.load();
      setLocalBuffering(isPlaying);
      setPosition(pendingResumePositionRef.current || 0);
      setPlayerDuration(currentTrack?.duration || 0);
      setPlayerError("");
      return;
    }
    if (!currentStreamUrl) {
      audio.removeAttribute("src");
      resetPlaybackPosition();
      setPlayerDuration(0);
      return;
    }

    if (audio.src === currentStreamUrl) return;
    audio.src = currentStreamUrl;
    setLocalBuffering(isPlaying);
    audio.load();
    setPosition(pendingResumePositionRef.current || 0);
    setPlayerDuration(currentTrack?.duration ?? 0);
    setPlayerError("");

    if (isPlaying) {
      const requestedSource = audio.src;
      void audio.play().catch(() => {
        if (audio.src !== requestedSource) return;
        if (audio.error && retryServerStream(audio)) return;
        setIsPlaying(false);
        setPlayerError("Playback was blocked by the browser.");
      });
    }
  }, [activeAudioSlot, currentStreamUrl, currentRawStreamUrl, preparingFlac]);

  useEffect(() => {
    const standbyAudio = getStandbyAudio();
    if (!standbyAudio || transitionInProgressRef.current) return;

    standbyAudio.pause();
    standbyAudio.currentTime = 0;
    standbyAudio.volume = volume;

    if (!nextStreamUrl) {
      standbyAudio.removeAttribute("src");
      standbyAudio.load();
      return;
    }

    if (standbyAudio.src !== nextStreamUrl) {
      standbyAudio.src = nextStreamUrl;
      standbyAudio.load();
    }
  }, [activeAudioSlot, nextStreamUrl, transitionCompleteNonce, volume]);

  useEffect(() => {
    if (!queue.length) {
      preferenceStorage.removeItem(PLAYBACK_STATE_KEY);
      return;
    }

    const now = Date.now();
    const trackKey = queue[currentIndex]?.id ?? "";
    const trackChanged = trackKey !== lastPlaybackPersistTrackRef.current;

    if (!trackChanged && now - lastPlaybackPersistRef.current < 2000) return;

    lastPlaybackPersistRef.current = now;
    lastPlaybackPersistTrackRef.current = trackKey;
    persistPlaybackSnapshot(position);
  }, [currentIndex, position, queue, repeatMode, shuffleEnabled, sourceQueue]);

  useEffect(() => {
    function persistBeforeUnload() {
      persistPlaybackSnapshot(getActiveAudio()?.currentTime ?? position);
    }

    window.addEventListener("beforeunload", persistBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", persistBeforeUnload);
    };
  }, [currentIndex, position, queue, repeatMode, shuffleEnabled, sourceQueue]);

  async function checkForUpdates(signal?: AbortSignal) {
    setUpdateCheckStatus("checking");

    try {
      const response = await fetch(PRISM_LATEST_RELEASE_API, {
      headers: { Accept: "application/vnd.github+json" },
        signal,
      });
      if (!response.ok) throw new Error("Unable to check for updates.");

      const release = (await response.json()) as { tag_name?: string; html_url?: string; draft?: boolean; prerelease?: boolean };
      const version = release.tag_name?.replace(/^v/, "") ?? "";
      if (!release.draft && !release.prerelease && version && isVersionNewer(version, packageJson.version)) {
        setAvailableUpdate({ version, releaseUrl: release.html_url || PRISM_RELEASES_URL });
        setUpdateCheckStatus("available");
        return;
      }

      setAvailableUpdate(null);
      setUpdateCheckStatus("up-to-date");
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        setAvailableUpdate(null);
        setUpdateCheckStatus("error");
      }
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void checkForUpdates(controller.signal);

    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!currentTrack || !isPlaying || activePlaybackSource !== "local") return;

    if (position >= 5) recordListeningHistory(false, position);
  }, [activePlaybackSource, currentTrack, isPlaying, playerDuration, position]);

  useEffect(() => {
    if (!config || !currentTrack || !isPlaying) return;

    const listenThreshold = 5;
    const playKey = `${currentTrack.id}:${currentStreamUrl ?? ""}`;

    if (position < listenThreshold || scrobbledPlayRef.current === playKey) return;

    scrobbledPlayRef.current = playKey;
    void navidromeClient.scrobble(config, currentTrack)
      .then(async () => {
        await invalidateNavidromeData(config);
        return loadLibraryData(config);
      })
      .then((nextLibrary) => setLibraryData(nextLibrary))
      .catch(() => {
        scrobbledPlayRef.current = "";
      });
  }, [config, currentStreamUrl, currentTrack, isPlaying, playerDuration, position]);

  useEffect(() => {
    const audio = getActiveAudio();
    if (!audio || !currentStreamUrl) {
      if (audio && preparingFlac) { audio.pause(); setLocalBuffering(isPlaying); }
      return;
    }

    if (isPlaying) {
      const requestedSource = audio.src;
      void audio.play().catch(() => {
        if (audio.src !== requestedSource) return;
        if (audio.error && retryServerStream(audio)) return;
        setIsPlaying(false);
        setPlayerError("Playback was blocked by the browser.");
      });
    } else {
      audio.pause();
    }
  }, [activeAudioSlot, isPlaying, currentStreamUrl, preparingFlac]);

  useEffect(() => {
    function isTextInputTarget(target: EventTarget | null) {
      if (!(target instanceof HTMLElement)) return false;
      return Boolean(target.closest("input, textarea, select, [contenteditable='true']"));
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a") {
        const target = event.target instanceof HTMLElement ? event.target : null;
        if (isTextInputTarget(target)) return;

        const selector = ".track-list, .search-song-list, .listening-history-list";
        const trackList = target?.closest<HTMLElement>(selector)
          ?? Array.from(document.querySelectorAll<HTMLElement>(selector)).find((list) => list.getClientRects().length > 0);

        event.preventDefault();
        if (trackList) window.dispatchEvent(new CustomEvent<HTMLElement>("prism:select-all-tracks", { detail: trackList }));
        return;
      }

      if (isTextInputTarget(event.target)) return;

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchFocused(true);
        document.querySelector<HTMLInputElement>(".global-search input")?.focus();
        return;
      }

      // Native controls keep Space/arrow activation; shortcuts apply to the workspace.
      if (event.target instanceof Element && event.target.closest(
        "button, a[href], input, textarea, select, summary, [role='button'], [role='slider'], [role='separator'], [role='menuitem'], [role='tab']",
      )) return;

      if (event.key === " ") {
        event.preventDefault();
        togglePlayback();
        return;
      }

      if (event.key === "ArrowRight") {
        event.preventDefault();
        seekTo(Math.min((playerDuration || currentTrack?.duration || 0), position + 10));
        return;
      }

      if (event.key === "ArrowLeft") {
        event.preventDefault();
        seekTo(Math.max(0, position - 10));
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [currentTrack?.duration, playerDuration, position, queue.length, isPlaying, currentStreamUrl, isRadioPlaying]);

  useEffect(() => {
    if (!isTauriDesktopApp()) return;

    let active = true;
    const registeredShortcuts: string[] = [];

    void (async () => {
      for (const [shortcut, action] of MEDIA_SHORTCUTS) {
        try {
          await register(shortcut, (event) => {
            if (event.state === "Pressed") mediaShortcutHandlerRef.current(action);
          });

          if (!active) {
            void unregister(shortcut).catch(() => undefined);
            continue;
          }
          registeredShortcuts.push(shortcut);
        } catch {
          // Another app or the operating system may reserve a media key.
          // Prism continues to expose the same controls in its player UI.
        }
      }
    })();

    return () => {
      active = false;
      void Promise.all(registeredShortcuts.map((shortcut) => unregister(shortcut).catch(() => undefined)));
    };
  }, []);

  useEffect(() => {
    if (!("mediaSession" in navigator)) return;

    const controlsRadio = activePlaybackSource === "radio" && Boolean(radioStationUrl);

    if (controlsRadio && radioNowPlaying) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: radioNowPlaying.title ?? "Subwave Radio",
        artist: radioNowPlaying.artist ?? "Subwave",
        album: radioNowPlaying.album ?? "Live radio",
        artwork: radioCoverUrl ? [{ src: radioCoverUrl, sizes: "160x160", type: "image/jpeg" }] : [],
      });
    } else if (currentTrack) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentTrack.title,
        artist: currentTrack.artist ?? "Unknown artist",
        album: currentTrack.album ?? "",
        artwork: currentTrackCoverUrl ? [{ src: currentTrackCoverUrl, sizes: "160x160", type: "image/jpeg" }] : [],
      });
    } else {
      navigator.mediaSession.metadata = null;
    }

    navigator.mediaSession.playbackState = controlsRadio ? (isRadioPlaying ? "playing" : "paused") : isPlaying ? "playing" : "paused";
    navigator.mediaSession.setActionHandler("play", () => {
      cancelArtistPlayback();
      if (controlsRadio) {
        const radioAudio = radioAudioRef.current;
        if (radioAudio?.src) {
          void radioAudio.play().catch(() => {
            setRadioStatus("error");
            setRadioMessage("The stream could not resume.");
          });
        } else {
          void tuneInRadio();
        }
        return;
      }
      setIsPlaying(true);
    });
    navigator.mediaSession.setActionHandler("pause", () => {
      cancelArtistPlayback();
      if (controlsRadio) {
        radioAudioRef.current?.pause();
        setRadioMessage("Radio paused.");
        return;
      }
      stopTrackTransition();
      setIsPlaying(false);
    });
    navigator.mediaSession.setActionHandler("previoustrack", controlsRadio ? null : playPrevious);
    navigator.mediaSession.setActionHandler("nexttrack", controlsRadio ? null : () => playNext(false));
    navigator.mediaSession.setActionHandler("seekbackward", controlsRadio ? null : () => seekTo(Math.max(0, position - 10)));
    navigator.mediaSession.setActionHandler("seekforward", controlsRadio ? null : () => seekTo(Math.min((playerDuration || currentTrack?.duration || 0), position + 10)));

    return () => {
      navigator.mediaSession.setActionHandler("play", null);
      navigator.mediaSession.setActionHandler("pause", null);
      navigator.mediaSession.setActionHandler("previoustrack", null);
      navigator.mediaSession.setActionHandler("nexttrack", null);
      navigator.mediaSession.setActionHandler("seekbackward", null);
      navigator.mediaSession.setActionHandler("seekforward", null);
    };
  }, [activePlaybackSource, currentTrack, currentTrackCoverUrl, isPlaying, isRadioPlaying, playerDuration, position, radioCoverUrl, radioNowPlaying, radioStationUrl]);

  useEffect(() => {
    const activeRadio = activePlaybackSource === "radio" && radioStationUrl;
    const trackKey = activeRadio
      ? radioNowPlaying
        ? `radio:${radioStationUrl}:${radioNowPlaying.subsonic_id ?? radioNowPlaying.title ?? "unknown"}`
        : null
      : isPlaying && currentTrack
        ? `local:${currentTrack.id}`
        : null;

    if (!trackKey) return;

    const previousTrackKey = lastBackgroundTrackRef.current;
    lastBackgroundTrackRef.current = trackKey;
    if (!previousTrackKey || previousTrackKey === trackKey) return;

    const title = activeRadio ? radioNowPlaying?.title ?? "Subwave Radio" : currentTrack?.title ?? "Now playing";
    const artist = activeRadio ? radioNowPlaying?.artist ?? "Subwave" : currentTrack?.artist ?? "Unknown artist";
    void notifyDesktop("track-change", title, artist, 2_000);
  }, [activePlaybackSource, currentTrack, isPlaying, radioNowPlaying, radioStationUrl]);

  useEffect(() => {
    if (!playerError) return;
    void notifyDesktop("playback-error", "Playback needs attention", playerError);
  }, [playerError]);

  useEffect(() => {
    if (radioStatus !== "error") return;
    void notifyDesktop("radio-error", "Subwave needs attention", radioMessage || "The station could not keep playing.");
  }, [radioMessage, radioStatus]);

  useEffect(() => {
    const trimmedQuery = searchQuery.trim();

    if (!config || trimmedQuery.length < 2) {
      setSearchResults(emptySearchResults);
      setSearchStatus("idle");
      return;
    }

    setSearchStatus("searching");

    const timeout = window.setTimeout(() => {
      void loadSearchResults(config, trimmedQuery)
        .then((results) => {
          setSearchResults(results);
          setSearchStatus("idle");
        })
        .catch(() => {
          setSearchResults(emptySearchResults);
          setSearchStatus("error");
        });
    }, 240);

    return () => window.clearTimeout(timeout);
  }, [config, searchQuery]);

  const radioDuration = radioNowPlaying?.duration ?? 0;
  const radioHasTimedTrack = Boolean(isRadioPlaying && radioNowPlaying && radioDuration > 0);
  const footerRadioTitle = radioNowPlaying?.title ?? radioStationName(radioStationState, radioStationUrl, appSettings.radioStationNames[radioStationUrl]);
  const footerRadioMeta = radioNowPlaying
    ? radioNowPlaying.artist || radioStationName(radioStationState, radioStationUrl, appSettings.radioStationNames[radioStationUrl])
    : "Live broadcast";
  const seekDuration = isRadioPlaying ? (radioHasTimedTrack ? radioDuration : Math.max(radioElapsed, 1)) : playerDuration || currentTrack?.duration || 0;
  const seekPosition = isRadioPlaying ? (radioHasTimedTrack ? Math.min(radioElapsed, radioDuration) : 0) : position;
  const radioScheduleMenuItems = radioScheduleItems(radioSchedule, radioClockNow);
  const radioBoothLines = radioBoothHistory.slice(-12).reverse();
  const radioCanLike = radioLikeStatus?.enabled !== false && Boolean(radioNowPlayingSongId);
  const radioIsLiked = Boolean(radioLikeStatus?.liked && (!radioLikeStatus.songId || radioLikeStatus.songId === radioNowPlayingSongId));

  useEffect(() => {
    if (!isRadioPlaying && rightPanelTab !== "queue") setRightPanelTab("queue");
  }, [isRadioPlaying, rightPanelTab]);

  return (
    <AlbumArtworkContext.Provider value={{ config, albums: albumLookup, ready: artworkReady }}>
    <ContextMenu.Root
      open={Boolean(songContextMenu || libraryContextMenu)}
      onOpenChange={(open) => {
        if (!open) {
          setSongContextMenu(null);
          setLibraryContextMenu(null);
          setPlaylistAddStatus("idle");
          setPlaylistAddMessage("");
        }
      }}
      modal={false}
    >
      <ContextMenu.Trigger asChild>
    <main
      className={`app-shell ${isMacOSDesktopApp() ? "macos-titlebar" : ""} theme-${appSettings.colorTheme} ${rightPanelOpen ? "with-right-panel" : "right-panel-collapsed"} ${
        sidebarCollapsed ? "sidebar-collapsed" : ""
      } ${workspaceWashUrl ? "with-cover-wash" : ""}`}
      style={{ "--sidebar-width": `${sidebarWidth}px`, "--right-sidebar-width": `${rightSidebarWidth}px` } as CSSProperties}
      onContextMenu={openLibraryContextMenu}
    >
      {isMacOSDesktopApp() ? <div className="native-window-drag-region" data-tauri-drag-region aria-hidden="true" /> : null}
      {workspaceWashUrl ? <div className="cover-wash-backdrop" style={{ backgroundImage: `url(${workspaceWashUrl})` }} aria-hidden="true" /> : null}
      <div
        className={`history-swipe-indicator history-swipe-indicator-${historySwipeIndicator.direction}`}
        data-phase={historySwipeIndicator.phase}
        aria-hidden="true"
      >
        {historySwipeIndicator.direction === "back" ? <ChevronLeft size={20} /> : <ChevronRight size={20} />}
      </div>
      {!sidebarCollapsed ? <aside className="sidebar" aria-label="Primary navigation">
        <div className="brand">
          <PrismMark className="brand-mark" />
          <div className="brand-wordmark">
            <h1>PRISM</h1>
            <p>Music player</p>
          </div>
          <button
            className="icon-button sidebar-brand-toggle"
            type="button"
            aria-label="Hide left sidebar"
            onClick={() => setSidebarCollapsedState(true)}
          >
            <PanelLeftClose size={16} />
          </button>
        </div>
        <nav className="nav-list">
          <button
            className={`nav-item nav-home ${activeView === "overview" ? "active" : ""}`}
            type="button"
            onClick={() => selectView("overview")}
          >
            <Home size={18} />
            Home
          </button>
          <button
            className={`nav-item ${activeView === "recentlyAdded" ? "active" : ""}`}
            type="button"
            onClick={() => selectView("recentlyAdded")}
          >
            <Disc3 size={18} />
            Recently added
          </button>
          <button
            className={`nav-item ${activeView === "radio" ? "active" : ""}`}
            type="button"
            onClick={() => selectView("radio")}
          >
            <RadioTower size={18} />
            Radio
          </button>
          <button
            className={`nav-item nav-library ${!libraryExpanded && ["artists", "albums", "songs", "playlists"].includes(activeView) ? "active" : ""}`}
            type="button"
            aria-expanded={libraryExpanded}
            aria-controls="library-navigation"
            onClick={() => setLibraryExpandedState(!libraryExpanded)}
          >
            <Library size={18} />
            <span>Library</span>
            <ChevronDown className={libraryExpanded ? "expanded" : ""} size={15} aria-hidden="true" />
          </button>
          <div className="sidebar-collection-nav" id="library-navigation" aria-label="Library sections" hidden={!libraryExpanded}>
            <button className={activeView === "artists" ? "active" : ""} type="button" aria-current={activeView === "artists" ? "page" : undefined} onClick={() => selectView("artists")}><UserRound size={16} />Artists</button>
            <button className={activeView === "albums" ? "active" : ""} type="button" aria-current={activeView === "albums" ? "page" : undefined} onClick={() => selectView("albums")}><Disc3 size={16} />Albums</button>
            <button className={activeView === "songs" ? "active" : ""} type="button" aria-current={activeView === "songs" ? "page" : undefined} onClick={() => selectView("songs")}><Music2 size={16} />Songs</button>
            <button className={activeView === "playlists" ? "active" : ""} type="button" aria-current={activeView === "playlists" ? "page" : undefined} onClick={() => selectView("playlists")}><ListMusic size={16} />Playlists</button>
          </div>
        </nav>

        <div className="sidebar-actions">
          <button
            className={`nav-item sidebar-settings ${activeView === "settings" ? "active" : ""}`}
            type="button"
            onClick={() => openSettings()}
          >
            <Settings size={18} />
            Settings
          </button>
        </div>
        <div
          className="sidebar-resize-handle"
          role="separator"
          aria-label="Resize sidebar"
          aria-orientation="vertical"
          aria-valuemin={SIDEBAR_MIN_WIDTH}
          aria-valuemax={SIDEBAR_MAX_WIDTH}
          aria-valuenow={sidebarWidth}
          tabIndex={0}
          onPointerDown={beginSidebarResize}
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft") {
              event.preventDefault();
              setSidebarWidthState(sidebarWidth - 16);
            }
            if (event.key === "ArrowRight") {
              event.preventDefault();
              setSidebarWidthState(sidebarWidth + 16);
            }
            if (event.key === "Home") {
              event.preventDefault();
              setSidebarWidthState(SIDEBAR_MIN_WIDTH);
            }
            if (event.key === "End") {
              event.preventDefault();
              setSidebarWidthState(SIDEBAR_MAX_WIDTH);
            }
          }}
        />
      </aside> : (
        <div className="sidebar-rail sidebar-rail-left">
          <button
            className="sidebar-edge-button sidebar-edge-button-left"
            type="button"
            aria-label="Show left sidebar"
            onClick={() => setSidebarCollapsedState(false)}
          >
            <PanelLeftOpen size={16} />
          </button>
        </div>
      )}

      <section className={`workspace ${activeView === "radio" ? "radio-workspace-active" : ""}`} aria-label="Music workspace">
        <header className="topbar" data-tauri-drag-region={isMacOSDesktopApp() || undefined}>
          {detailSelection && canNavigateBack ? (
            <button className="content-back-button topbar-back-button" type="button" onClick={onNavigateBack}>
              <ChevronLeft size={16} aria-hidden="true" />
              Back
            </button>
          ) : null}
          <SearchBox
            query={searchQuery}
            setQuery={setSearchQuery}
            status={searchStatus}
            results={searchResults}
            hasConfig={hasConfig}
            isFocused={searchFocused}
            setFocused={setSearchFocused}
            onSubmit={openSearchView}
            onOpenAlbum={(album) => void openAlbum(album)}
            onOpenArtist={(artist) => void openArtist(artist)}
            onOpenPlaylist={openPlaylist}
            onPlaySong={playSong}
          />
        </header>

        <div className={`workspace-viewport ${["artists", "albums", "songs", "playlists"].includes(activeView) && !detailSelection ? "library-workspace" : ""} ${activeView === "settings" ? "settings-workspace" : ""} ${activeView === "radio" ? "radio-workspace" : ""}`}>
          {!appSettings.analyticsEnabled && !appSettings.analyticsPromptDismissed ? (
            <AnalyticsBanner onEnable={() => setAnalyticsConsent(true)} onDismiss={dismissAnalyticsPrompt} />
          ) : null}
          {availableUpdate && appSettings.updateDismissedVersion !== availableUpdate.version ? (
            <UpdateBanner
              update={availableUpdate}
              onDismiss={() => updateAppSettings({ ...appSettings, updateDismissedVersion: availableUpdate.version })}
            />
          ) : null}

          {activeView === "settings" ? (
            <SettingsView
              form={form}
              setForm={setForm}
              status={status}
              statusMessage={statusMessage}
              appSettings={appSettings}
              playbackCompatibilityPanel={isMacOSDesktopApp() ? <section className="settings-panel settings-section" aria-labelledby="flac-compatibility-title">
                <div className="panel-heading"><div><p className="eyebrow">Playback</p><h3 id="flac-compatibility-title">FLAC compatibility</h3></div><Music2 size={18} /></div>
                <label className="settings-checkbox"><input type="checkbox" checked={appSettings.flacCompatibility} onChange={event => setFlacCompatibility(event.target.checked)} /><span>Prepare FLAC tracks for accurate seeking</span></label>
                <p className="settings-note">Work around macOS FLAC seek timing errors. Downloads and prepares the current and next track in memory before playback, preserving audio quality. Adds initial buffering and memory use; no permanent files are saved.</p>
                <p className="settings-note">For tracks that are too large or can’t be prepared, Prism uses original streaming; the FLAC seek limitation may still apply.</p>
                {preparingFlac ? <p className="settings-note" role="status">Preparing lossless audio…</p> : null}
              </section> : null}
              discordPresenceStatus={discordPresenceStatus}
              updateAppSettings={updateAppSettings}
              onSelectRadioStation={selectRadioStation}
              onRemoveRadioStation={removeRadioStation}
              setAnalyticsConsent={setAnalyticsConsent}
              resetAppSettings={resetAppSettings}
              setAlbumViewMode={setAlbumViewMode}
              setArtistViewMode={setArtistViewMode}
              availableUpdate={availableUpdate}
              updateCheckStatus={updateCheckStatus}
              onCheckForUpdates={() => void checkForUpdates()}
              onSave={saveConnection}
              onReset={resetConnection}
            />
          ) : (
            <LibraryView
              artistAlbumOrder={artistAlbumOrder}
              onArtistAlbumOrderChange={changeArtistAlbumOrder}
              artistPlaybackNotice={artistPlaybackNotice ? <div className="artist-playback-notice" role="status"><StateNotice
                tone={artistPlaybackNotice.loading ? "neutral" : "bad"}
                icon={artistPlaybackNotice.loading ? <Loader2 size={16} className="spin" /> : <AlertCircle size={16} />}
                title={artistPlaybackNotice.loading ? "Preparing playback" : "Playback could not start"}
                text={artistPlaybackNotice.message}
                actionLabel={artistPlaybackNotice.loading ? "Cancel" : "Retry"}
                onAction={() => artistPlaybackNotice.loading ? cancelArtistPlayback() : artistPlaybackRetryRef.current?.()}
              /></div> : null}
              activeView={activeView}
              config={config}
              listenerName={listenerName}
              libraryStatus={libraryStatus}
              statusMessage={statusMessage}
              appSettings={appSettings}
              onSelectRadioStation={selectRadioStation}
              onOpenRadioSettings={() => openSettings("radio")}
              radioStationState={radioStationState}
              radioSession={radioSession}
              radioSchedule={radioSchedule}
              radioStatus={radioStatus}
              radioMessage={radioMessage}
              tuneInRadio={tuneInRadio}
              onStartRadio={() => {
                selectView("radio");
                if (radioStatus !== "playing") void tuneInRadio();
              }}
              onAddFirstRadioStation={tuneInRadio}
              albums={libraryData.albums}
              recentAlbums={libraryData.recentAlbums}
              recentlyPlayedAlbums={libraryData.recentlyPlayedAlbums}
              frequentAlbums={libraryData.frequentAlbums ?? []}
              listeningHistory={listeningHistory}
              onSelectView={selectView}
              onClearListeningHistory={clearListeningHistory}
              songs={songLibrary}
              songLibraryStatus={songLibraryStatus}
              onRetrySongs={() => void loadSongLibrary()}
              favorites={libraryData.favorites}
              playlists={libraryData.playlists}
              albumViewMode={albumViewMode}
              setAlbumViewMode={setAlbumViewMode}
              artistViewMode={artistViewMode}
              setArtistViewMode={setArtistViewMode}
              artists={libraryArtists}
              artistsLoading={artistQuery.isFetching}
              artistError={artistQuery.isError && !artistQuery.isFetching ? getErrorMessage(artistQuery.error) : null}
              onRetryArtists={() => void artistQuery.refetch()}
              artistImageCache={artistImageCache}
              onArtistImageResolved={onArtistImageResolved}
              searchQuery={searchQuery}
              searchResults={searchResults}
              searchStatus={searchStatus}
              setPlaylistCreatorOpen={setPlaylistCreatorOpen}
              onSongContextMenu={openSongContextMenu}
              onRetryLibrary={() => void refreshLibrary()}
              detailSelection={detailSelection}
              detailStatus={detailStatus}
              detailMessage={detailMessage}
              currentTrack={currentTrack}
              currentTrackCoverUrl={currentTrackArtworkUrl}
              isPlaying={isPlaying}
              duration={playerDuration || currentTrack?.duration || 0}
              favoriteIds={favoriteIds}
              favoriteBusyKey={favoriteBusyKey}
              onToggleFavorite={toggleFavorite}
              onOpenAlbum={(album) => void openAlbum(album)}
              onOpenArtist={(artist) => void openArtist(artist)}
              onOpenPlaylist={openPlaylist}
              onPlayAlbum={(album) => void playAlbum(album)}
              onPlayArtist={(artist, shuffleTracks, start, scope) => void playArtist(artist, shuffleTracks, start, scope)}
              onPlayPlaylist={(playlist) => void playPlaylist(playlist)}
              onSavePlaylistDetails={savePlaylistDetails}
              onDeletePlaylist={deletePlaylistAndReturn}
              playlistEditRequestKey={playlistEditRequestKey}
              onRemovePlaylistSong={removeSongFromPlaylistAndRefresh}
              onReorderPlaylist={reorderPlaylistAndRefresh}
              onReplaceQueue={replaceQueue}
              onPlaySong={playSong}
              onQueueSong={appendToQueue}
            />
          )}
        </div>
      </section>

      <footer className="player-bar" aria-label="Playback controls">
        <audio
          ref={primaryAudioRef}
          preload="auto"
          onPlay={(event) => { if (guardLocalPlayback(event.currentTarget)) setActivePlaybackSource("local"); }}
          onTimeUpdate={(event) => handleLocalTimeUpdate(event.currentTarget)}
          onSeeked={(event) => handleLocalSeeked(event.currentTarget)}
          onLoadedMetadata={(event) => handleLoadedMetadata(event.currentTarget)}
          onDurationChange={(event) => handleLocalDurationChange(event.currentTarget)}
          onWaiting={(event) => { if (event.currentTarget === getActiveAudio()) setLocalBuffering(true); }}
          onPlaying={(event) => { if (guardLocalPlayback(event.currentTarget) && event.currentTarget === getActiveAudio()) setLocalBuffering(false); }}
          onEnded={(event) => { if (event.currentTarget.ended) handleLocalTrackEnded(event.currentTarget); }}
          onError={(event) => handleLocalStreamError(event.currentTarget)}
        />
        <audio
          ref={secondaryAudioRef}
          preload="auto"
          onPlay={(event) => { if (guardLocalPlayback(event.currentTarget)) setActivePlaybackSource("local"); }}
          onTimeUpdate={(event) => handleLocalTimeUpdate(event.currentTarget)}
          onSeeked={(event) => handleLocalSeeked(event.currentTarget)}
          onLoadedMetadata={(event) => handleLoadedMetadata(event.currentTarget)}
          onDurationChange={(event) => handleLocalDurationChange(event.currentTarget)}
          onWaiting={(event) => { if (event.currentTarget === getActiveAudio()) setLocalBuffering(true); }}
          onPlaying={(event) => { if (guardLocalPlayback(event.currentTarget) && event.currentTarget === getActiveAudio()) setLocalBuffering(false); }}
          onEnded={(event) => { if (event.currentTarget.ended) handleLocalTrackEnded(event.currentTarget); }}
          onError={(event) => handleLocalStreamError(event.currentTarget)}
        />
        <audio
          ref={radioAudioRef}
          preload="none"
          onPlay={() => {
            setIsRadioTuning(false);
            setActivePlaybackSource("radio");
            setRadioStatus("playing");
          }}
          onPause={() => setRadioStatus(radioStationState ? "ready" : "idle")}
          onError={() => {
            if (!radioAudioRef.current?.src) return;
            setRadioStatus("checking");
            setRadioMessage("Reconnecting radio...");
          }}
        />

        <div className={`now-playing ${footerTrack || isRadioPresentation ? "" : "empty"}`}>
          {isRadioPresentation ? (
            <button className="player-now-playing-trigger" type="button" onClick={() => selectView("radio")} aria-label="Open Radio">
              <CoverArt src={isRadioTuning ? null : radioCoverUrl} label={isRadioTuning ? "Tuning In" : radioNowPlaying?.title ?? "Radio"} className="player-cover" fallbackIcon={<RadioTower size={20} />} />
              <Maximize2 size={14} aria-hidden="true" />
            </button>
          ) : footerTrack ? (
            <button
              className="player-now-playing-trigger"
              type="button"
              onClick={() => selectView("nowPlaying")}
              aria-label={`Open Now Playing for ${footerTrack.title}`}
            >
              <CoverArt src={footerTrackCoverUrl} label={footerTrack.title} className="player-cover" fallbackIcon={<Music2 size={20} />} />
              <Maximize2 size={14} aria-hidden="true" />
            </button>
          ) : null}
          <div className="now-playing-copy">
            {isRadioPresentation ? (
              <>
                <span className="track-title radio-footer-title">{isRadioTuning ? "Tuning In" : footerRadioTitle}</span>
                <p className="track-meta">
                  <span>{isRadioTuning ? "Connecting to station…" : footerRadioMeta}</span>
                </p>
                {!isRadioTuning && radioNowPlaying?.album ? <p className="track-album">{radioNowPlaying.album}</p> : null}
              </>
            ) : footerTrack ? (
              <>
                <button
                  className="track-title track-link"
                  type="button"
                  onClick={() => footerTrack.albumId && void openAlbumById(footerTrack.albumId, footerTrack.album ?? footerTrack.title)}
                  disabled={!footerTrack.albumId}
                >
                  {footerTrack.title}
                </button>
                <p className="track-meta">
                  <button
                    className="track-link"
                    type="button"
                    onClick={() => footerTrack.artistId && void openArtistById(footerTrack.artistId, footerTrack.artist ?? "artist")}
                    disabled={!footerTrack.artistId}
                  >
                    {footerTrack.artist ?? "Unknown artist"}
                  </button>
                </p>
                {preparingFlac && isPlaying ? <p className="player-loading" role="status">Preparing lossless audio…</p> : localBuffering && isPlaying ? <p className="player-loading" role="status">Loading…</p> : footerTrack.album ? (
                  <p className="track-album">
                    <button
                      className="track-link"
                      type="button"
                      onClick={() => footerTrack.albumId && void openAlbumById(footerTrack.albumId, footerTrack.album ?? footerTrack.title)}
                      disabled={!footerTrack.albumId}
                    >
                      {footerTrack.album}
                    </button>
                  </p>
                ) : null}
              </>
            ) : null}
          </div>
        </div>

        <div className="player-center">
          <div className={`transport ${isRadioPlaying ? "radio-transport" : ""}`}>
            {isRadioPlaying ? (
              <>
                <button
                  className={rightPanelOpen && playbackPanes !== "lyrics" && rightPanelTab === "schedule" ? "active" : ""}
                  type="button"
                  aria-label="Show radio schedule"
                  aria-expanded={rightPanelOpen && playbackPanes !== "lyrics" && rightPanelTab === "schedule"}
                  aria-controls="playback-sidebar"
                  onClick={() => selectRightPanelTab("schedule")}
                  title="Schedule"
                >
                  <CalendarDays size={15} />
                </button>
                <button
                  className={rightPanelOpen && playbackPanes !== "lyrics" && rightPanelTab === "request" ? "active" : ""}
                  type="button"
                  aria-label="Request a song"
                  aria-expanded={rightPanelOpen && playbackPanes !== "lyrics" && rightPanelTab === "request"}
                  aria-controls="playback-sidebar"
                  onClick={() => selectRightPanelTab("request")}
                  title="Request"
                >
                  <Send size={15} />
                </button>
                <button className="play-button" type="button" aria-label="Stop radio" onClick={() => tuneOutRadio()} title="Stop radio">
                  <Square size={17} fill="currentColor" />
                </button>
                <button
                  className={radioIsLiked ? "active" : ""}
                  type="button"
                  aria-label={radioIsLiked ? "Already liked this Subwave track" : "Like this Subwave track"}
                  aria-pressed={radioIsLiked}
                  onClick={likeCurrentRadioTrack}
                  disabled={!radioCanLike || radioIsLiked || radioLikeBusy}
                  title={radioIsLiked ? "Liked" : "Like this track"}
                >
                  {radioLikeBusy ? <Loader2 size={15} className="spin" /> : <Heart size={15} fill={radioIsLiked ? "currentColor" : "none"} />}
                </button>
                <button
                  className={rightPanelOpen && playbackPanes !== "lyrics" && rightPanelTab === "booth" ? "active" : ""}
                  type="button"
                  aria-label="Show booth feed"
                  aria-expanded={rightPanelOpen && playbackPanes !== "lyrics" && rightPanelTab === "booth"}
                  aria-controls="playback-sidebar"
                  onClick={() => selectRightPanelTab("booth")}
                  title="Booth feed"
                >
                  <Mic2 size={15} />
                </button>
              </>
            ) : (
              <>
                <button
                  className={`playback-mode-button ${shuffleEnabled ? "active" : ""}`}
                  type="button"
                  aria-label={shuffleEnabled ? "Disable shuffle" : "Enable shuffle"}
                  aria-pressed={shuffleEnabled}
                  onClick={toggleShuffle}
                  disabled={queue.length < 2}
                  title="Shuffle"
                >
                  <Shuffle size={15} />
                </button>
                <button type="button" aria-label="Previous" onClick={playPrevious} disabled={!queue.length || currentIndex === 0}>
                  <SkipBack size={16} />
                </button>
                <button className="play-button" type="button" aria-label={isPlaying ? "Pause" : "Play"} onClick={togglePlayback} disabled={!queue.length}>
                  {isPlaying ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
                </button>
                <button
                  type="button"
                  aria-label="Next"
                  onClick={() => playNext(false)}
                  disabled={!queue.length || (repeatMode !== "all" && currentIndex >= queue.length - 1)}
                >
                  <SkipForward size={16} />
                </button>
                <button
                  className={`playback-mode-button repeat-button ${repeatMode !== "off" ? "active" : ""} ${repeatMode === "one" ? "repeat-one" : ""}`}
                  type="button"
                  aria-label={repeatMode === "off" ? "Enable repeat all" : repeatMode === "all" ? "Enable repeat one" : "Turn repeat off"}
                  aria-pressed={repeatMode !== "off"}
                  onClick={cycleRepeatMode}
                  disabled={!queue.length}
                  title={repeatMode === "off" ? "Repeat off" : repeatMode === "all" ? "Repeat all" : "Repeat one"}
                >
                  <Repeat size={15} />
                  {repeatMode === "one" ? <span className="repeat-one-indicator" aria-hidden="true">1</span> : null}
                </button>
              </>
            )}
          </div>
          <div className="seek-row">
            <span>{formatDuration(isRadioPlaying ? radioElapsed : position)}</span>
            <input
              className="seek-slider"
              type="range"
              min="0"
              max={Math.max(seekDuration, 1)}
              step="any"
              value={Math.min(seekPosition, Math.max(seekDuration, 1))}
              onChange={(event) => seekTo(Number(event.target.value))}
              disabled={isRadioPlaying || !currentTrack || preparingFlac}
              aria-label="Seek"
            />
            <span>{isRadioPlaying ? (radioHasTimedTrack ? formatDuration(radioDuration) : "") : formatDuration(Math.ceil(seekDuration))}</span>
          </div>
          {radioStatus === "error" ? <p className="player-error">{radioMessage}</p> : playerError ? <p className="player-error">{playerError}</p> : null}
        </div>

        <div className="player-actions">
          <div className={`volume-control ${isMuted ? "muted" : ""}`}>
            <button className="volume-mute-button" type="button" onClick={toggleMuted} aria-label={isMuted ? "Unmute volume" : "Mute volume"} aria-pressed={isMuted}>
              {isMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
            </button>
            <input
              className="volume-slider"
              type="range"
              min="0"
              max="1"
              step="0.01"
              value={isRadioPlaying ? radioVolume : volume}
              onChange={(event) => (isRadioPlaying ? setRadioPlaybackVolume(Number(event.target.value)) : setPlayerVolume(Number(event.target.value)))}
              disabled={isMuted}
              aria-label={isMuted ? "Volume muted" : "Volume"}
            />
          </div>
          <div className="player-panel-buttons" role="group" aria-label="Player panels">
            <button
              className={`player-panel-toggle ${rightPanelOpen ? "active" : ""}`}
              ref={rightPanelToggleRef}
              type="button"
              aria-label={`${rightPanelOpen ? "Close" : "Open"} playback sidebar`}
              aria-expanded={rightPanelOpen}
              aria-controls="playback-sidebar"
              onClick={() => setRightPanelState(!rightPanelOpen)}
            >
              {rightPanelOpen ? <PanelRightClose size={16} /> : <PanelRightOpen size={16} />}
            </button>
          </div>
        </div>
      </footer>

      {rightPanelOpen ? (
        <RightSidebar
          panes={playbackPanes}
          onTogglePane={togglePlaybackPane}
          tab={rightPanelTab}
          radioContent={isRadioPlaying ? (
            <>
              {rightPanelTab === "schedule" ? (
                radioScheduleMenuItems.length ? (
                  <div className="radio-popover-list radio-schedule-popover-list">
                    {radioScheduleMenuItems.map((item) => (
                      <div className={`radio-schedule-popover-row ${item.isCurrent ? "current" : ""}`} key={item.key}>
                        <span>{item.time}</span>
                        <div>
                          <strong>{item.showName}</strong>
                          {item.djName ? <small>with {item.djName}</small> : null}
                          {item.detail ? <p>{item.detail}</p> : null}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="radio-popover-empty">Schedule unavailable.</p>
                )
              ) : rightPanelTab === "request" ? (
                <RadioRequestPopover
                  stationUrl={radioStationUrl}
                  onClose={() => setRightPanelTab("queue")}
                  onResolved={() => {
                    if (!radioStationUrl) return;
                    const requestGeneration = radioGenerationRef.current;
                    void fetchRadioState(radioStationUrl)
                      .then((nextState) => applyRadioStationState(nextState, requestGeneration))
                      .catch(() => undefined);
                  }}
                />
              ) : radioBoothLines.length ? (
                <div className="radio-popover-list">
                  {radioBoothLines.map((line, index) => (
                    <div className="radio-booth-popover-row" key={`${line.t ?? "line"}-${index}`}>
                      <span>{relativeRadioTurnTime(line)}</span>
                      <p>{line.text}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="radio-popover-empty">Quiet in the booth.</p>
              )}
            </>
          ) : null}
          queue={queue}
          displayedQueue={displayedQueue}
          currentIndex={currentIndex}
          currentTrack={currentTrack}
          radioNowPlaying={radioNowPlaying}
          radioUpcoming={radioUpcoming}
          radioHistory={radioHistory}
          radioStatus={radioStatus}
          isRadioPlaying={isRadioPlaying}
          position={isRadioPlaying ? radioElapsed + radioLyricsOffsetMs / 1000 : position}
          lyricsStatus={lyricsStatus}
          lyricsLines={lyricsLines}
          lyricsMessage={lyricsMessage}
          draggedQueueIndex={draggedQueueIndex}
          dragOverQueueIndex={dragOverQueueIndex}
          setDraggedQueueIndex={setDraggedQueueIndex}
          setDragOverQueueIndex={setDragOverQueueIndex}
          rightSidebarWidth={rightSidebarWidth}
          onResizeRightSidebar={beginRightSidebarResize}
          onSetRightSidebarWidth={setRightSidebarWidthState}
          onDropQueueItem={dropQueueItem}
          onSelectQueueTrack={selectQueueTrack}
          onRemoveQueueItem={removeQueueItem}
          onClearQueue={clearQueue}
          onClose={() => setRightPanelState(false)}
          onShowQueue={() => selectRightPanelTab("queue")}
        />
      ) : null}

      {setupOpen ? (
        <FirstRunWizard
          form={form}
          setForm={setForm}
          status={status}
          statusMessage={statusMessage}
          catalogStatus={catalogStatus}
          catalogProgress={catalogProgress}
          onSave={saveConnection}
          onClose={() => setSetupOpen(false)}
        />
      ) : null}
      {whatsNewOpen && !setupOpen && whatsNewReleases.length ? (
        <WhatsNewDialog releases={whatsNewReleases} onClose={dismissWhatsNew} />
      ) : null}
      {playlistCreatorOpen ? (
        <PrismDialog open={playlistCreatorOpen} onOpenChange={(open) => !open && closePlaylistCreator()}>
          <section className="playlist-modal" aria-labelledby="playlist-create-title">
            <div className="modal-heading">
              <div>
                <p className="eyebrow">Playlist</p>
                <Dialog.Title asChild><h3 id="playlist-create-title">New Playlist</h3></Dialog.Title>
              </div>
              <button className="icon-button" type="button" onClick={closePlaylistCreator} aria-label="Close new playlist">
                <X size={16} />
              </button>
            </div>
            <PlaylistCreateForm
              selectedTrackCount={playlistSeedSongs?.length}
              queueLength={queue.length}
              name={playlistName}
              setName={setPlaylistName}
              description={playlistDescription}
              setDescription={setPlaylistDescription}
              isPublic={playlistPublic}
              setIsPublic={setPlaylistPublic}
              fromQueue={playlistFromQueue}
              setFromQueue={setPlaylistFromQueue}
              status={playlistCreateStatus}
              message={playlistCreateMessage}
              onSubmit={savePlaylist}
              onCancel={closePlaylistCreator}
            />
          </section>
        </PrismDialog>
      ) : null}
      {songContextMenu ? (
        <SongPlaylistMenu
          menu={songContextMenu}
          playlists={libraryData.playlists}
          status={playlistAddStatus}
          message={playlistAddMessage}
          onAdd={(playlist) => void addSongsToSelectedPlaylist(playlist, songContextMenu.songs)}
          onPlayNow={(song) => {
            playSong(song);
            setSongContextMenu(null);
          }}
          onPlayNext={(song) => {
            insertNextInQueue(song);
            setSongContextMenu(null);
          }}
          onQueueSong={(song) => {
            appendToQueue(song);
            setSongContextMenu(null);
          }}
          onOpenAlbum={(song) => {
            if (song.albumId) void openAlbumById(song.albumId, song.album ?? song.title);
            setSongContextMenu(null);
          }}
          onOpenArtist={(song) => {
            if (song.artistId) void openArtistById(song.artistId, song.artist ?? "artist");
            setSongContextMenu(null);
          }}
          isFavorite={favoriteIds.songs.has(songContextMenu.song.id)}
          favoriteBusy={favoriteBusyKey === `song:${songContextMenu.song.id}`}
          onToggleFavorite={(favorite) => void toggleFavorite("song", songContextMenu.song.id, favorite)}
          onCreatePlaylist={() => createPlaylistFromSongs(songContextMenu.song.title, songContextMenu.songs)}
        />
      ) : null}
      {libraryContextMenu ? (
        <LibraryContextMenu
          menu={libraryContextMenu}
          favoriteIds={favoriteIds}
          favoriteBusyKey={favoriteBusyKey}
          onOpenAlbum={(album) => {
            void openAlbum(album);
            setLibraryContextMenu(null);
          }}
          onPlayAlbum={(album) => {
            void playAlbum(album);
            setLibraryContextMenu(null);
          }}
          onOpenArtist={(artist) => {
            void openArtist(artist);
            setLibraryContextMenu(null);
          }}
          onPlayArtist={(artist) => {
            void playArtist(artist);
            setLibraryContextMenu(null);
          }}
          onOpenPlaylist={(playlist) => {
            void openPlaylist(playlist);
            setLibraryContextMenu(null);
          }}
          onPlayPlaylist={(playlist) => {
            void playPlaylist(playlist);
            setLibraryContextMenu(null);
          }}
          onEditPlaylist={(playlist) => {
            void openPlaylistForEdit(playlist);
            setLibraryContextMenu(null);
          }}
          onDeletePlaylist={(playlist) => {
            setPlaylistDeleteTarget(playlist);
            setPlaylistDeleteStatus("idle");
            setPlaylistDeleteMessage("");
            setLibraryContextMenu(null);
          }}
          onToggleFavorite={(kind, id, favorite) => {
            void toggleFavorite(kind, id, favorite);
            setLibraryContextMenu(null);
          }}
          playlists={libraryData.playlists}
          status={playlistAddStatus}
          onAddAlbum={(playlist, album) => void addAlbumToPlaylist(playlist, album)}
          onAddArtist={(playlist, artist) => void addArtistToPlaylist(playlist, artist)}
          onCreateAlbumPlaylist={(album) => {
            if (!config) return;
            void loadAlbumDetail(config, album.id).then((detail) => createPlaylistFromSongs(album.name, sortAlbumSongs(detail.song ?? [])));
          }}
          onCreateArtistPlaylist={(artist) => {
            if (!config) return;
            void loadArtistDetail(config, artist.id)
              .then((detail) => Promise.all((detail.album ?? []).slice(0, 50).map((album) => loadAlbumDetail(config, album.id))))
              .then((albums) => createPlaylistFromSongs(artist.name, albums.flatMap((album) => album.song ?? [])));
          }}
        />
      ) : null}
      {playlistDeleteTarget ? (
        <PrismAlertDialog open={Boolean(playlistDeleteTarget)} onOpenChange={(open) => !open && setPlaylistDeleteTarget(null)} className="confirm-backdrop">
          <section className="playlist-modal confirm-modal" aria-labelledby="context-playlist-delete-title">
            <div className="confirm-icon" aria-hidden="true">
              <Trash2 size={22} />
            </div>
            <div className="confirm-copy">
              <p className="eyebrow">Delete Playlist</p>
              <AlertDialog.Title asChild><h3 id="context-playlist-delete-title">{playlistDeleteTarget.name}</h3></AlertDialog.Title>
              <AlertDialog.Description asChild><p>This removes the playlist from Navidrome. The songs stay in your library.</p></AlertDialog.Description>
            </div>
            <div className="confirm-actions">
              <button
                className="secondary-button"
                type="button"
                disabled={playlistDeleteStatus === "saving"}
                onClick={() => setPlaylistDeleteTarget(null)}
              >
                Cancel
              </button>
              <button
                className="connect-button confirm-delete-button"
                type="button"
                disabled={playlistDeleteStatus === "saving"}
                onClick={() => void confirmContextPlaylistDelete()}
              >
                {playlistDeleteStatus === "saving" ? <Loader2 size={15} className="spin" /> : <Trash2 size={15} />}
                Delete Playlist
              </button>
            </div>
            {playlistDeleteMessage ? (
              <p className={`confirm-status ${playlistDeleteStatus === "error" ? "bad" : ""}`}>{playlistDeleteMessage}</p>
            ) : null}
          </section>
        </PrismAlertDialog>
      ) : null}
    </main>
      </ContextMenu.Trigger>
    </ContextMenu.Root>
    </AlbumArtworkContext.Provider>
  );
}

function RightSidebar({
  panes,
  onTogglePane,
  tab,
  radioContent,
  queue,
  displayedQueue,
  currentIndex,
  currentTrack,
  radioNowPlaying,
  radioUpcoming,
  radioHistory,
  radioStatus,
  isRadioPlaying,
  position,
  lyricsStatus,
  lyricsLines,
  lyricsMessage,
  draggedQueueIndex,
  dragOverQueueIndex,
  setDraggedQueueIndex,
  setDragOverQueueIndex,
  rightSidebarWidth,
  onResizeRightSidebar,
  onSetRightSidebarWidth,
  onDropQueueItem,
  onSelectQueueTrack,
  onRemoveQueueItem,
  onClearQueue,
  onClose,
  onShowQueue,
}: {
  panes: PlaybackPanes;
  onTogglePane: (pane: "queue" | "lyrics") => void;
  tab: RightPanelTab;
  radioContent: ReactNode;
  queue: Song[];
  displayedQueue: Array<{ song: Song; index: number }>;
  currentIndex: number;
  currentTrack: Song | null;
  radioNowPlaying: RadioTrack | null;
  radioUpcoming: RadioTrack[];
  radioHistory: RadioTrack[];
  radioStatus: RadioStatus;
  isRadioPlaying: boolean;
  position: number;
  lyricsStatus: LyricsStatus;
  lyricsLines: LyricLine[];
  lyricsMessage: string;
  draggedQueueIndex: number | null;
  dragOverQueueIndex: number | null;
  setDraggedQueueIndex: (index: number | null) => void;
  setDragOverQueueIndex: (index: number | null) => void;
  rightSidebarWidth: number;
  onResizeRightSidebar: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onSetRightSidebarWidth: (width: number) => void;
  onDropQueueItem: (toIndex: number, fromIndex?: number) => void;
  onSelectQueueTrack: (index: number) => void;
  onRemoveQueueItem: (index: number) => void;
  onClearQueue: () => void;
  onClose: () => void;
  onShowQueue: () => void;
}) {
  const isRadioSession = isRadioPlaying || radioStatus === "checking";
  const queueVisible = panes !== "lyrics";
  const lyricsVisible = panes !== "queue";
  const [radioTimelineView, setRadioTimelineView] = useState<"recent" | "upcoming">("recent");
  const panesRef = useRef<HTMLDivElement | null>(null);
  const splitDragRef = useRef<{ pointerId: number; y: number; share: number; targetShare: number; height: number } | null>(null);
  const [dragShare, setDragShare] = useState<number | null>(null);
  const [paneHeight, setPaneHeight] = useState(0);
  const [splitShare, setSplitShare] = useState(() => {
    try {
      const stored = preferenceStorage.getItem(PLAYBACK_SPLIT_KEY);
      const value = stored == null ? 0.375 : Number(stored);
      return Number.isFinite(value) ? clampNumber(value, 0, 1) : 0.375;
    } catch { return 0.375; }
  });
  // Keep usable queue and lyric space; the 12px row between them is the drag target.
  const availablePaneHeight = Math.max(0, paneHeight - 12);
  const minimumUpperHeight = isRadioSession && tab === "queue" && radioNowPlaying ? 160 : 96;
  const minimumScale = Math.min(1, availablePaneHeight / (minimumUpperHeight + 112));
  const minimumShare = availablePaneHeight ? minimumUpperHeight * minimumScale / availablePaneHeight : 0;
  const maximumShare = availablePaneHeight ? 1 - 112 * minimumScale / availablePaneHeight : 1;
  const effectiveShare = clampNumber(splitShare, minimumShare, maximumShare);
  const renderedShare = dragShare ?? effectiveShare;
  const compactLyrics = panes === "both" && availablePaneHeight * (1 - renderedShare) < 160;
  const collapseTarget = dragShare == null ? null : dragShare * availablePaneHeight <= 48 ? "queue"
    : (1 - dragShare) * availablePaneHeight <= 48 ? "lyrics" : null;

  function updateSplit(nextShare: number) {
    // Keyboard resizing can precede ResizeObserver delivery after a window resize.
    const height = Math.max(0, (panesRef.current?.clientHeight ?? 0) - 12);
    const scale = Math.min(1, height / (minimumUpperHeight + 112));
    const minimum = height ? minimumUpperHeight * scale / height : 0;
    const maximum = height ? 1 - 112 * scale / height : 1;
    const bounded = clampNumber(nextShare, minimum, maximum);
    setSplitShare(bounded);
    try { preferenceStorage.setItem(PLAYBACK_SPLIT_KEY, String(bounded)); } catch { /* Resizing still works without preference storage. */ }
  }

  useEffect(() => {
    const panes = panesRef.current;
    if (!panes) return;
    const observer = new ResizeObserver(() => setPaneHeight(panes.clientHeight));
    setPaneHeight(panes.clientHeight);
    observer.observe(panes);
    return () => observer.disconnect();
  }, []);

  const queueDuration = queue.reduce((total, song) => total + (song.duration ?? 0), 0);
  const visibleQueueDuration = displayedQueue.reduce((total, item) => total + (item.song.duration ?? 0), 0);
  const upcomingCount = Math.max(displayedQueue.length - 1, 0);
  const timelineTracks = radioTimelineView === "recent" ? radioHistory.slice(0, 5) : radioUpcoming.slice(0, 8);
  const lyricsScrollRef = useRef<HTMLDivElement | null>(null);
  const activeLyricRef = useRef<HTMLParagraphElement | null>(null);
  const latestDragOverQueueIndexRef = useRef<number | null>(dragOverQueueIndex);
  const [queueDragGhost, setQueueDragGhost] = useState<{
    song: Song;
    width: number;
    height: number;
    left: number;
    top: number;
    offsetX: number;
    offsetY: number;
  } | null>(null);
  const activeLyricIndex = useMemo(() => {
    const elapsedMs = position * 1000;
    let active = -1;

    for (let index = 0; index < lyricsLines.length; index += 1) {
      const startMs = lyricsLines[index]?.startMs;
      if (startMs == null) continue;
      if (startMs > elapsedMs) break;
      active = index;
    }

    return active;
  }, [lyricsLines, position]);
  const lyricFocusIndex = activeLyricIndex >= 0 ? activeLyricIndex : lyricsLines.findIndex(line => line.startMs != null);

  useEffect(() => {
    const container = lyricsScrollRef.current;
    if (lyricsStatus === "loading" || !container || !lyricsLines.some(line => line.startMs != null)) return;
    const first = container.querySelector("p");
    const last = container.querySelector("p:last-child");
    if (!first || !last) return;

    // Scrollable edge space lets the first and final verses reach the same center.
    // Measure the actual rows because the active font and wrapping change their heights.
    const centerActiveLyric = () => {
      const gap = parseFloat(getComputedStyle(container).rowGap) || 0;
      container.style.setProperty("--lyrics-start-space", `${Math.max(0, (container.clientHeight - first.getBoundingClientRect().height) / 2 - gap)}px`);
      container.style.setProperty("--lyrics-end-space", `${Math.max(0, (container.clientHeight - last.getBoundingClientRect().height) / 2 - gap)}px`);
      if (activeLyricRef.current) scrollElementWithin(container, activeLyricRef.current, "center");
    };
    centerActiveLyric();
    let frame = 0;
    const observer = new ResizeObserver(() => {
      // Defer layout writes out of observer delivery (especially for one-line WebKit panes).
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(centerActiveLyric);
    });
    [container, ...container.querySelectorAll("p")].forEach(element => observer.observe(element));
    return () => { observer.disconnect(); window.cancelAnimationFrame(frame); };
  }, [activeLyricIndex, lyricsLines, lyricsStatus]);

  useEffect(() => {
    latestDragOverQueueIndexRef.current = dragOverQueueIndex;
  }, [dragOverQueueIndex]);

  const headingLabel = tab === "queue" ? (isRadioSession ? "Timeline" : "Queue")
    : { schedule: "Schedule", request: "Request", booth: "Booth Feed" }[tab];
    const queueIndexFromPointer = (event: PointerEvent) => {
      const rows = Array.from(document.querySelectorAll<HTMLElement>(".right-sidebar [data-queue-index]"))
        .map((row) => ({ row, index: Number(row.dataset.queueIndex) }))
        .filter((entry) => Number.isInteger(entry.index));

      if (!rows.length) return null;

      for (const { row, index } of rows) {
        const rect = row.getBoundingClientRect();
        if (event.clientY < rect.top + rect.height / 2) return index;
      }
      return rows[rows.length - 1]?.index + 1;
  };
    const setQueueDropTarget = (index: number | null) => {
    latestDragOverQueueIndexRef.current = index;
    setDragOverQueueIndex(index);
  };

  function startQueuePointerReorder(event: ReactPointerEvent<HTMLButtonElement>, index: number) {
    if (!queue[index]) return;
    event.preventDefault();
    event.stopPropagation();
    const row = event.currentTarget.closest<HTMLElement>("[data-queue-index]");
    const rowRect = row?.getBoundingClientRect();
    if (rowRect) {
      setQueueDragGhost({
        song: queue[index],
        width: rowRect.width,
        height: rowRect.height,
        left: rowRect.left,
        top: rowRect.top,
        offsetX: event.clientX - rowRect.left,
        offsetY: event.clientY - rowRect.top,
      });
      }
      setDraggedQueueIndex(index);
      setQueueDropTarget(null);

    const handleMove = (moveEvent: PointerEvent) => {
      moveEvent.preventDefault();
      setQueueDragGhost((ghost) => ghost ? { ...ghost, left: moveEvent.clientX - ghost.offsetX, top: moveEvent.clientY - ghost.offsetY } : ghost);
        const nextIndex = queueIndexFromPointer(moveEvent);
      if (nextIndex != null) setQueueDropTarget(nextIndex);
    };
    const handleEnd = (upEvent: PointerEvent) => {
      document.removeEventListener("pointermove", handleMove);
      document.removeEventListener("pointerup", handleEnd);
      document.removeEventListener("pointercancel", handleCancel);
      setQueueDragGhost(null);
        onDropQueueItem(latestDragOverQueueIndexRef.current ?? queueIndexFromPointer(upEvent) ?? index, index);
    };
    const handleCancel = () => {
      document.removeEventListener("pointermove", handleMove);
      document.removeEventListener("pointerup", handleEnd);
      document.removeEventListener("pointercancel", handleCancel);
      setQueueDragGhost(null);
      setDraggedQueueIndex(null);
      setDragOverQueueIndex(null);
    };

    document.addEventListener("pointermove", handleMove);
    document.addEventListener("pointerup", handleEnd, { once: true });
    document.addEventListener("pointercancel", handleCancel, { once: true });
  }

  return (
    <aside
      id="playback-sidebar"
      className="right-sidebar"
      style={{ gridTemplateRows: panes === "queue" ? "28px minmax(0, 1fr) 24px" : "28px minmax(0, 1fr)" }}
      aria-label="Playback sidebar"
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
    >
      <div className="right-sidebar-heading">
        <div>
          <h3 title={queueVisible ? headingLabel : "Lyrics"}>{queueVisible ? headingLabel : "Lyrics"}</h3>
        </div>
        <div className="right-sidebar-heading-actions">
          {!queueVisible ? (
            <button
              className="playback-pane-restore"
              type="button"
              aria-label={`Show ${isRadioSession ? "timeline" : "queue"} pane`}
              title={`Show ${isRadioSession ? "timeline" : "queue"} pane`}
              onClick={() => onTogglePane("queue")}
            >
              <Plus size={14} /> {isRadioSession ? "Timeline" : "Queue"}
            </button>
          ) : null}
          {panes === "both" ? (
            <button
              className="icon-button playback-pane-close"
              type="button"
              aria-label={`Close ${isRadioSession ? "timeline" : "queue"} pane`}
              title={`Close ${isRadioSession ? "timeline" : "queue"} pane`}
              onClick={() => onTogglePane("queue")}
            >
              <ChevronUp size={14} />
            </button>
          ) : null}
          {isRadioSession && tab !== "queue" ? (
            <button className="icon-button" type="button" aria-label="Show timeline" onClick={onShowQueue}><ListMusic size={16} /></button>
          ) : null}
          <button className="icon-button right-sidebar-close" type="button" aria-label="Close playback sidebar" title="Close playback sidebar" onClick={onClose}>
            <PanelRightClose size={16} />
          </button>
        </div>
      </div>

      <div
        className="playback-sidebar-panes"
        ref={panesRef}
        style={{ gridTemplateRows: panes === "both" ? `minmax(0, ${renderedShare}fr) 12px minmax(0, ${1 - renderedShare}fr)` : "minmax(0, 1fr)" }}
      >
        {tab === "queue" ? (
          <div hidden={!queueVisible} className={`right-panel-section queue-panel-section ${isRadioSession ? "radio-timeline-panel" : ""}${isRadioSession && radioNowPlaying ? " has-current-track" : ""}`}>
            {!isRadioSession ? (
              <div className="queue-heading">
                <p className="eyebrow">Now + Next</p>
                <div className="queue-heading-actions">
                  <span>{displayedQueue.length ? `${displayedQueue.length} tracks` : "Empty"}</span>
                  <button type="button" onClick={onClearQueue} disabled={!queue.length}>
                    Clear
                  </button>
                </div>
              </div>
            ) : null}
            {isRadioSession && radioNowPlaying ? (
              <div className="radio-queue-section radio-timeline-current" role="group" aria-label="On air">
                <p className="radio-on-air-label">On air</p>
                <RadioQueueRow track={radioNowPlaying} tone="current" />
              </div>
            ) : null}
            {isRadioSession ? (
              <div className="view-toggle radio-timeline-switch" role="group" aria-label="Radio timeline view">
                <button type="button" className={radioTimelineView === "recent" ? "active" : ""} aria-pressed={radioTimelineView === "recent"} onClick={() => setRadioTimelineView("recent")}>Recently played</button>
                <button type="button" className={radioTimelineView === "upcoming" ? "active" : ""} aria-pressed={radioTimelineView === "upcoming"} onClick={() => setRadioTimelineView("upcoming")}>Up next</button>
              </div>
            ) : null}
            <div
              key={isRadioSession ? radioTimelineView : "local"}
              className="queue-list right-queue-list"
              role={isRadioSession ? "region" : undefined}
              aria-label={isRadioSession ? radioTimelineView === "recent" ? "Recently played radio tracks" : "Upcoming radio tracks" : undefined}
              tabIndex={isRadioSession ? 0 : undefined}
              onKeyDown={(event) => {
                if (!isRadioSession || (event.key !== "Home" && event.key !== "End")) return;
                event.preventDefault();
                event.stopPropagation();
                event.currentTarget.scrollTop = event.key === "Home" ? 0 : event.currentTarget.scrollHeight;
              }}
            >
              {isRadioSession ? (
                timelineTracks.length ? (
                  <div className="radio-queue-section">
                    {timelineTracks.map((track, index) => (
                      <RadioQueueRow track={track} tone={radioTimelineView === "recent" ? "previous" : undefined} key={`${radioTimelineView}-${track.title ?? "track"}-${track.artist ?? "artist"}-${index}`} />
                    ))}
                  </div>
                ) : (
                  <p className="queue-empty">{radioTimelineView === "recent" ? "No recently played tracks yet." : "No upcoming tracks in the station payload yet."}</p>
                )
              ) : queue.length ? (
                displayedQueue.map(({ song, index }) => (
                  <div
                      className={`queue-row ${index === currentIndex ? "active" : ""} ${index === draggedQueueIndex ? "dragging" : ""} ${dragOverQueueIndex === index ? "drop-before" : ""} ${dragOverQueueIndex === index + 1 ? "drop-after" : ""}`}
                    key={`${song.id}-${index}`}
                    data-queue-index={index}
                    onDragOver={(event) => {
                      event.preventDefault();
                        setQueueDropTarget(index);
                    }}
                      onPointerMove={(event) => {
                        if (draggedQueueIndex != null) {
                          const rect = event.currentTarget.getBoundingClientRect();
                          setQueueDropTarget(event.clientY < rect.top + rect.height / 2 ? index : index + 1);
                        }
                      }}
                    onDrop={() => onDropQueueItem(dragOverQueueIndex ?? index, draggedQueueIndex ?? undefined)}
                  >
                    <button
                      className="queue-drag-handle"
                      type="button"
                      aria-label={`Move ${song.title}`}
                      onPointerDown={(event) => startQueuePointerReorder(event, index)}
                    >
                      <Menu size={14} />
                    </button>
                    <button className="queue-track" type="button" onClick={() => onSelectQueueTrack(index)}>
                      <strong>{song.title}</strong>
                      <small>{song.artist ?? "Unknown artist"}</small>
                    </button>
                    <small>{formatDuration(song.duration)}</small>
                    <div className="queue-row-actions">
                      <button type="button" aria-label={`Remove ${song.title}`} onClick={() => onRemoveQueueItem(index)}>
                        <X size={13} />
                      </button>
                    </div>
                  </div>
                ))
              ) : (
                <p className="queue-empty">Play an album or song to build a queue.</p>
              )}
            </div>
            {!isRadioSession && queue.length ? (
              <p className="right-panel-footnote">
                {formatDuration(visibleQueueDuration)} showing
                {displayedQueue.length < queue.length ? ` · ${formatDuration(queueDuration)} total` : ""}
                {upcomingCount ? ` · ${upcomingCount} up next` : ""}
              </p>
            ) : null}
          </div>
        ) : (
          <div hidden={!queueVisible} className="right-panel-section radio-sidebar-content">{radioContent}</div>
        )}
        <div
          className="playback-pane-divider"
          hidden={panes !== "both"}
          role="separator"
          aria-label="Resize playback panes"
          aria-orientation="horizontal"
          aria-valuemin={dragShare == null ? Math.round(minimumShare * 100) : 0}
          aria-valuemax={dragShare == null ? Math.round(maximumShare * 100) : 100}
          aria-valuenow={Math.round(renderedShare * 100)}
          aria-valuetext={`${Math.round(renderedShare * 100)}% ${headingLabel.toLowerCase()}, ${Math.round((1 - renderedShare) * 100)}% lyrics`}
          tabIndex={0}
          onPointerDown={(event) => {
            if (event.button !== 0 || !availablePaneHeight) return;
            event.preventDefault();
            event.currentTarget.focus();
            event.currentTarget.setPointerCapture(event.pointerId);
            splitDragRef.current = { pointerId: event.pointerId, y: event.clientY, share: effectiveShare, targetShare: effectiveShare, height: availablePaneHeight };
            setDragShare(effectiveShare);
          }}
          onPointerMove={(event) => {
            const drag = splitDragRef.current;
            if (drag?.pointerId !== event.pointerId) return;
            drag.targetShare = clampNumber(drag.share + (event.clientY - drag.y) / drag.height, 0, 1);
            setDragShare(drag.targetShare);
          }}
          onPointerUp={(event) => {
            const drag = splitDragRef.current;
            if (drag?.pointerId !== event.pointerId) return;
            if (drag.targetShare * drag.height <= 48) onTogglePane("queue");
            else if ((1 - drag.targetShare) * drag.height <= 48) onTogglePane("lyrics");
            else updateSplit(drag.targetShare);
            setDragShare(null);
            splitDragRef.current = null;
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
          }}
          onPointerCancel={() => { splitDragRef.current = null; setDragShare(null); }}
          onLostPointerCapture={() => { splitDragRef.current = null; setDragShare(null); }}
          onKeyDown={(event) => {
            if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
            event.preventDefault();
            updateSplit(event.key === "Home" ? 0 : event.key === "End" ? 1 : effectiveShare + (event.key === "ArrowDown" ? 0.05 : -0.05));
          }}
        >
          {collapseTarget ? <span className="playback-pane-collapse-hint" role="status">Release to hide {collapseTarget === "queue" ? isRadioSession ? "Timeline" : "Queue" : "Lyrics"}</span> : null}
        </div>
        <section hidden={!lyricsVisible} className={`playback-lyrics-section${queueVisible ? "" : " single-pane"}${compactLyrics ? " compact" : ""}`} aria-labelledby="playback-lyrics-heading">
          <div className="playback-lyrics-heading">
            <h3 id="playback-lyrics-heading">Lyrics</h3>
            <button className="icon-button playback-pane-close" type="button" aria-label="Close lyrics pane" title="Close lyrics pane" onClick={() => onTogglePane("lyrics")}>
              <ChevronDown size={14} />
            </button>
          </div>
          <div className="right-panel-section lyrics-panel">
            {isRadioSession || currentTrack ? (
              <>
                <div className="lyrics-track">
                  <p className="eyebrow">{isRadioSession ? radioNowPlaying?.artist ?? "Radio" : currentTrack?.artist ?? "Unknown artist"}</p>
                  <h3>{isRadioSession ? radioNowPlaying?.title ?? "Radio lyrics" : currentTrack?.title}</h3>
                </div>
                {lyricsStatus === "loading" ? (
                  <EmptyPanel icon={<Loader2 size={20} className="spin" />} text="Loading lyrics..." />
                ) : lyricsLines.length ? (
                  <div className={`lyrics-lines${lyricsLines.some(line => line.startMs != null) ? " synced" : ""}`} ref={lyricsScrollRef}>
                    {lyricsLines.map((line, index) => (
                      <p
                        className={line.startMs != null && index === activeLyricIndex ? "active" : line.startMs == null ? "plain" : ""}
                        data-distance={line.startMs != null ? Math.min(3, Math.abs(index - lyricFocusIndex)) : undefined}
                        aria-current={line.text && index === activeLyricIndex ? "true" : undefined}
                        key={`${line.text}-${line.startMs ?? "plain"}-${index}`}
                        ref={index === activeLyricIndex ? activeLyricRef : undefined}
                      >
                        {line.text}
                      </p>
                    ))}
                  </div>
                ) : (
                  <EmptyPanel icon={<Music2 size={20} />} text={lyricsMessage || "No lyrics loaded yet."} />
                )}
              </>
            ) : (
              <EmptyPanel icon={<Music2 size={20} />} text="No active playback." />
            )}
          </div>
        </section>
      </div>
      {!lyricsVisible ? (
        <button className="playback-pane-restore playback-pane-restore-bottom" type="button" aria-label="Show lyrics pane" title="Show lyrics pane" onClick={() => onTogglePane("lyrics")}>
          <Plus size={14} /> Lyrics
        </button>
      ) : null}
      {queueDragGhost ? (
        <div
          className="queue-drag-ghost"
          style={{
            width: queueDragGhost.width,
            height: queueDragGhost.height,
            transform: `translate3d(${queueDragGhost.left}px, ${queueDragGhost.top}px, 0)`,
          }}
          aria-hidden="true"
        >
          <Menu size={14} />
          <div>
            <strong>{queueDragGhost.song.title}</strong>
            <small>{queueDragGhost.song.artist ?? "Unknown artist"}</small>
          </div>
          <small>{formatDuration(queueDragGhost.song.duration)}</small>
        </div>
      ) : null}
      <div
        className="right-sidebar-resize-handle"
        role="separator"
        aria-label="Resize right sidebar"
        aria-orientation="vertical"
        aria-valuemin={RIGHT_SIDEBAR_MIN_WIDTH}
        aria-valuemax={RIGHT_SIDEBAR_MAX_WIDTH}
        aria-valuenow={rightSidebarWidth}
        tabIndex={0}
        onPointerDown={onResizeRightSidebar}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") {
            event.preventDefault();
            onSetRightSidebarWidth(rightSidebarWidth + 16);
          }
          if (event.key === "ArrowRight") {
            event.preventDefault();
            onSetRightSidebarWidth(rightSidebarWidth - 16);
          }
          if (event.key === "Home") {
            event.preventDefault();
            onSetRightSidebarWidth(RIGHT_SIDEBAR_MIN_WIDTH);
          }
          if (event.key === "End") {
            event.preventDefault();
            onSetRightSidebarWidth(RIGHT_SIDEBAR_MAX_WIDTH);
          }
        }}
      />
    </aside>
  );
}

function RadioQueueRow({ track, tone = "next" }: { track: RadioTrack; tone?: "previous" | "current" | "next" }) {
  const metaArtist = track.artist ?? track.album ?? "Subwave";
  const metaStatus = track.requestedBy ? "Request" : track.duration ? formatDuration(track.duration) : "";

  return (
    <div className={`queue-row radio-queue-row ${tone}`}>
      <div className="queue-track">
        <strong>
          <span>{track.title ?? "Unknown track"}</span>
        </strong>
        <div className="radio-queue-meta">
          <small>{metaArtist}</small>
          {metaStatus ? <small>{metaStatus}</small> : null}
        </div>
      </div>
    </div>
  );
}

function PrismMark({ className = "" }: { className?: string }) {
  return (
    <img className={`prism-mark ${className}`} src={facetMark} alt="" aria-hidden="true" />
  );
}

function SearchBox({
  query,
  setQuery,
  status,
  results,
  hasConfig,
  isFocused,
  setFocused,
  onSubmit,
  onOpenAlbum,
  onOpenArtist,
  onOpenPlaylist,
  onPlaySong,
}: {
  query: string;
  setQuery: (query: string) => void;
  status: "idle" | "searching" | "error";
  results: SearchResults;
  hasConfig: boolean;
  isFocused: boolean;
  setFocused: (focused: boolean) => void;
  onSubmit: () => void;
  onOpenAlbum: (album: Album) => void;
  onOpenArtist: (artist: Artist) => void;
  onOpenPlaylist: (playlist: Playlist) => void;
  onPlaySong: (song: Song) => void;
}) {
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  function closeSuggestions() {
    setFocused(false);
    searchInputRef.current?.blur();
  }

  const trimmedQuery = query.trim();
  const totalResults = results.artists.length + results.albums.length + results.songs.length + results.playlists.length;
  const showSuggestions = isFocused && trimmedQuery.length >= 2 && (status !== "idle" || totalResults > 0);

  return (
    <form
      className="global-search"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (trimmedQuery.length >= 2) { closeSuggestions(); onSubmit(); }
      }}
    >
      <Search size={16} />
      <input
        type="search"
        ref={searchInputRef}
        value={query}
        placeholder="Search"
        disabled={!hasConfig}
        onChange={(event) => setQuery(event.target.value)}
        onFocus={() => setFocused(true)}
      />
      {status === "searching" ? <Loader2 size={14} className="spin search-spinner" /> : null}

      {showSuggestions ? (
        // WebKit buttons may blur Search on press; retain focus until their completed click.
        <div className="search-suggestions" onMouseDown={(event) => { if (event.button === 0) event.preventDefault(); }}>
          {status === "error" ? <p className="suggestion-note">Search unavailable</p> : null}
          {status === "searching" && !totalResults ? <p className="suggestion-note">Searching</p> : null}
          {results.artists.length ? (
            <div className="suggestion-section">
              <p>Artists</p>
              {results.artists.slice(0, 2).map((artist) => (
                <button className="suggestion-row" type="button" key={`artist-${artist.id}`} onClick={() => { closeSuggestions(); onOpenArtist(artist); }}>
                  <UserRound size={15} />
                  <span>{artist.name}</span>
                  <small>{artist.albumCount ? `${artist.albumCount} albums` : "Artist"}</small>
                </button>
              ))}
            </div>
          ) : null}
          {results.albums.length ? (
            <div className="suggestion-section">
              <p>Albums</p>
              {results.albums.slice(0, 3).map((album) => (
                <button className="suggestion-row" type="button" key={`album-${album.id}`} onClick={() => { closeSuggestions(); onOpenAlbum(album); }}>
                  <Disc3 size={15} />
                  <span>{album.name}</span>
                  <small>{album.artist || "Album"}</small>
                </button>
              ))}
            </div>
          ) : null}
          {results.playlists.length ? (
            <div className="suggestion-section">
              <p>Playlists</p>
              {results.playlists.slice(0, 3).map((playlist) => (
                <button
                  className="suggestion-row"
                  type="button"
                  key={`playlist-${playlist.id}`}
                  onClick={() => { closeSuggestions(); onOpenPlaylist(playlist); }}
                >
                  <ListMusic size={15} />
                  <span>{playlist.name}</span>
                  <small>{playlist.songCount ? `${playlist.songCount} songs` : "Playlist"}</small>
                </button>
              ))}
            </div>
          ) : null}
          {results.songs.length ? (
            <div className="suggestion-section">
              <p>Songs</p>
              {results.songs.slice(0, 5).map((song) => (
                <button className="suggestion-row" type="button" key={`song-${song.id}`} onClick={() => { closeSuggestions(); onPlaySong(song); }}>
                  <Music2 size={15} />
                  <span>{song.title}</span>
                  <small>{song.artist ?? song.album ?? "Song"}</small>
                </button>
              ))}
            </div>
          ) : null}
          {totalResults > 4 ? (
            <button className="suggestion-row view-all" type="button" onClick={() => { closeSuggestions(); onSubmit(); }}>
              <Search size={15} />
              <span>View all results</span>
              <small>{totalResults}</small>
            </button>
          ) : null}
        </div>
      ) : null}
    </form>
  );
}

function AnalyticsBanner({
  onEnable,
  onDismiss,
}: {
  onEnable: () => void;
  onDismiss: () => void;
}) {
  return (
    <section className="analytics-banner" aria-label="Anonymous analytics">
      <div className="analytics-banner-icon" aria-hidden="true">
        <CheckCircle2 size={18} />
      </div>
      <div>
        <strong>Help improve Prism</strong>
        <p>Share anonymous install analytics through Beacon, including aggregate library counts. No account or playback data is sent.</p>
      </div>
      <div className="analytics-banner-actions">
        <button className="secondary-button compact-button" type="button" onClick={onDismiss}>
          Not Now
        </button>
        <button className="connect-button compact-button" type="button" onClick={onEnable}>
          Enable
        </button>
      </div>
    </section>
  );
}

function UpdateBanner({ update, onDismiss }: { update: AvailableUpdate; onDismiss: () => void }) {
  return (
    <section className="analytics-banner update-banner" aria-label="Prism update available">
      <div className="analytics-banner-icon" aria-hidden="true">
        <Download size={18} />
      </div>
      <div>
        <strong>Prism {update.version} is available</strong>
        <p>You’re using {packageJson.version}. Visit the release page to download the latest build.</p>
      </div>
      <div className="analytics-banner-actions">
        <button className="secondary-button compact-button" type="button" onClick={onDismiss}>
          Not Now
        </button>
        <a className="connect-button compact-button" href={update.releaseUrl} target="_blank" rel="noreferrer">
          View Release
        </a>
      </div>
    </section>
  );
}

function ReleaseHighlights({ release }: { release: WhatsNewRelease }) {
  return (
    <>
      {release.additionalChanges?.length ? <p className="release-notes-heading">The highlights</p> : null}
      <ul>
        {release.highlights.map((highlight) => <li key={highlight}>{highlight}</li>)}
      </ul>
      {release.additionalChanges?.length ? (
        <>
          <p className="release-notes-heading">Also in this update</p>
          <ul className="release-notes-additional">
            {release.additionalChanges.map((change) => <li key={change}>{change}</li>)}
          </ul>
        </>
      ) : null}
    </>
  );
}

function WhatsNewDialog({ releases, onClose }: { releases: WhatsNewRelease[]; onClose: () => void }) {
  const latestRelease = releases[0];

  return (
    <PrismDialog open onOpenChange={(open) => !open && onClose()}>
      <section className="whats-new-modal" aria-labelledby="whats-new-title">
        <button className="icon-button close-button" type="button" aria-label="Close what’s new" onClick={onClose}>
          <X size={18} />
        </button>
        <div className="whats-new-art" aria-hidden="true">
          <Star size={30} />
        </div>
        <p className="eyebrow">What’s new</p>
        <Dialog.Title asChild><h2 id="whats-new-title">Prism {latestRelease.displayVersion ?? latestRelease.version}</h2></Dialog.Title>
        <Dialog.Description asChild><p className="whats-new-copy">
          {releases.length === 1 ? latestRelease.introduction : `Here’s what changed since Prism ${releases[releases.length - 1]?.version}.`}
        </p></Dialog.Description>
        <div className="whats-new-release-list">
          {releases.map((release) => (
            <section className="whats-new-release" key={release.version}>
              {releases.length > 1 ? <h3>Prism {release.version}</h3> : null}
              <ReleaseHighlights release={release} />
            </section>
          ))}
        </div>
        <div className="whats-new-actions">
          <button className="connect-button" type="button" onClick={onClose}>Got it</button>
        </div>
      </section>
    </PrismDialog>
  );
}

function SettingsView({
  form,
  setForm,
  status,
  statusMessage,
  appSettings,
  discordPresenceStatus,
  playbackCompatibilityPanel,
  updateAppSettings,
  onSelectRadioStation,
  onRemoveRadioStation,
  setAnalyticsConsent,
  resetAppSettings,
  setAlbumViewMode,
  setArtistViewMode,
  availableUpdate,
  updateCheckStatus,
  onCheckForUpdates,
  onSave,
  onReset,
}: {
  form: NavidromeConfig;
  setForm: (config: NavidromeConfig) => void;
  status: ConnectionStatus;
  statusMessage: string;
  appSettings: AppSettings;
  discordPresenceStatus: DiscordPresenceStatus;
  playbackCompatibilityPanel: ReactNode;
  updateAppSettings: (settings: AppSettings) => void;
  onSelectRadioStation: (stationUrl: string) => void;
  onRemoveRadioStation: (stationUrl: string) => void;
  setAnalyticsConsent: (enabled: boolean) => void;
  resetAppSettings: () => void;
  setAlbumViewMode: (mode: AlbumViewMode) => void;
  setArtistViewMode: (mode: ArtistViewMode) => void;
  availableUpdate: AvailableUpdate | null;
  updateCheckStatus: "idle" | "checking" | "up-to-date" | "available" | "error";
  onCheckForUpdates: () => void;
  onSave: (event?: FormEvent<HTMLFormElement>) => Promise<void>;
  onReset: () => void;
}) {
  const [newRadioStationUrl, setNewRadioStationUrl] = useState("");
  const [installIdCopied, setInstallIdCopied] = useState(false);
  const [confirmingSettingsReset, setConfirmingSettingsReset] = useState(false);
  const [installId, setInstallId] = useState<string | null>(() => {
    try {
      return preferenceStorage.getItem(INSTALL_ID_KEY);
    } catch {
      return null;
    }
  });

  useEffect(() => {
    try {
      setInstallId(preferenceStorage.getItem(INSTALL_ID_KEY));
    } catch {
      setInstallId(null);
    }
  }, [appSettings.analyticsEnabled]);

  async function copyInstallId() {
    if (!installId) return;

    try {
      await navigator.clipboard.writeText(installId);
      setInstallIdCopied(true);
      window.setTimeout(() => setInstallIdCopied(false), 2_000);
    } catch {
      setInstallIdCopied(false);
    }
  }

  function setDefaultAlbumView(mode: AlbumViewMode) {
    updateAppSettings({ ...appSettings, defaultAlbumView: mode });
    setAlbumViewMode(mode);
  }

  function setDefaultArtistView(mode: ArtistViewMode) {
    updateAppSettings({ ...appSettings, defaultArtistView: mode });
    setArtistViewMode(mode);
  }

  function addRadioStation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const origin = normalizeStationUrl(newRadioStationUrl);
    if (!origin) return;

    onSelectRadioStation(origin);
    setNewRadioStationUrl("");
  }

  return (
    <section className="settings-layout">
      <section className="settings-about about-panel" aria-labelledby="settings-about-title">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Prism Player</p>
            <h3 id="settings-about-title">About</h3>
          </div>
          <Info size={18} />
        </div>
        <div className="about-version-row">
          <div className="about-version-details">
            <span className="settings-label">Installed version</span>
            <strong>v{APP_VERSION}</strong>
            <span className="about-commit-sha" title={`Commit ${APP_COMMIT_SHA}`}>SHA {APP_COMMIT_SHA}</span>
            <div className="about-install-id">
              <span className="settings-label">Beacon install ID</span>
              {installId ? <div className="about-install-id-value">
                <code title={installId}>{installId}</code>
                <button className="secondary-button compact-button" type="button" onClick={copyInstallId}>
                  {installIdCopied ? <Check size={14} /> : <Copy size={14} />}
                  {installIdCopied ? "Copied" : "Copy ID"}
                </button>
              </div> : <span className="settings-note">Created when analytics is enabled.</span>}
            </div>
          </div>
          <div className="about-update-action">
            {availableUpdate ? <a className="connect-button compact-button" href={availableUpdate.releaseUrl} target="_blank" rel="noreferrer">
              <Download size={15} />
              Update available
            </a> : <button className="secondary-button compact-button" type="button" onClick={onCheckForUpdates} disabled={updateCheckStatus === "checking"}>
              {updateCheckStatus === "checking" ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
              Check for updates
            </button>}
            <p className={`settings-note update-check-status ${updateCheckStatus === "error" ? "bad" : ""}`}>
              {updateCheckStatus === "checking" ? "Checking GitHub releases…" : null}
              {updateCheckStatus === "up-to-date" ? "You’re up to date." : null}
              {updateCheckStatus === "available" && availableUpdate ? `Prism v${availableUpdate.version} is ready to download.` : null}
              {updateCheckStatus === "error" ? "Couldn’t check for updates right now. Try again shortly." : null}
              {updateCheckStatus === "idle" ? "Check GitHub Releases for the latest Prism build." : null}
            </p>
          </div>
          <details className="about-changelog">
            <summary><History size={15} /> Changelog</summary>
            <div className="about-changelog-list">
            {[...WHATS_NEW_RELEASES]
              .filter((release) => !release.previewForVersion && compareVersions(release.version, APP_VERSION) <= 0)
              .sort((left, right) => compareVersions(right.version, left.version))
              .map((release) => (
                <article key={release.version}>
                  <h4>Prism {release.displayVersion ?? release.version}</h4>
                  <ReleaseHighlights release={release} />
                </article>
              ))}
            </div>
          </details>
        </div>
        <details className="about-changelog about-font-license">
          <summary>Typography &amp; licenses</summary>
          <p>Instrument Sans · SIL Open Font License 1.1</p>
          <pre>{instrumentSansLicense}</pre>
        </details>
        <div className="about-links" aria-label="Prism links">
          <a href={PRISM_REPOSITORY_URL} target="_blank" rel="noreferrer"><Code2 size={16} /> GitHub <ExternalLink size={13} /></a>
          <a href={PRISM_RELEASES_URL} target="_blank" rel="noreferrer"><Download size={16} /> Releases <ExternalLink size={13} /></a>
          <a href={PRISM_DISCORD_URL} target="_blank" rel="noreferrer"><MessageCircle size={16} /> Discord <ExternalLink size={13} /></a>
        </div>
      </section>


      <form className="settings-form settings-section" id="settings-panel-connection" aria-labelledby="settings-server-title" onSubmit={onSave}>
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Navidrome</p>
            <h3 id="settings-server-title">Server connection</h3>
          </div>
          <ConnectionStatusBadge status={status} />
        </div>

        <div className={`connection-status-row ${status === "error" ? "bad" : ""}`}>
          <div className="status-icon" aria-hidden="true">
            {status === "connected" ? <CheckCircle2 size={22} /> : <AlertCircle size={22} />}
          </div>
          <div>
            <p className="eyebrow">Connection state</p>
            <h3>{status === "connected" ? "Server verified" : "Waiting for a valid server"}</h3>
            <p>{statusMessage}</p>
          </div>
        </div>

        <label>
          Server URL
          <input
            value={form.serverUrl}
            onChange={(event) => setForm({ ...form, serverUrl: event.target.value })}
            placeholder="https://music.example.com"
            autoComplete="url"
          />
        </label>

        <label>
          Username
          <input
            value={form.username}
            onChange={(event) => setForm({ ...form, username: event.target.value })}
            placeholder="kyle"
            autoComplete="username"
          />
        </label>

        <label>
          Password
          <input
            value={form.password}
            onChange={(event) => setForm({ ...form, password: event.target.value })}
            type="password"
            placeholder="Navidrome password"
            autoComplete="current-password"
          />
        </label>
        <p className="settings-note">
          {isTauriDesktopApp()
            ? "Your password is stored in this device’s secure credential store."
            : "Browser previews use your password for this session only. Use the installed desktop app for native secure storage."}
        </p>

        <div className="form-actions">
          <button className="connect-button" type="submit" disabled={status === "checking"}>
            {status === "checking" ? <Loader2 size={16} className="spin" /> : <CheckCircle2 size={16} />}
            Save and Test
          </button>
          <button className="secondary-button" type="button" onClick={onReset}>
            Reset Connection
          </button>
        </div>
      </form>

      <section className="settings-panel settings-section" id="settings-panel-library" aria-labelledby="settings-library-title">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Library</p>
            <h3 id="settings-library-title">Browsing defaults</h3>
          </div>
          <Library size={18} />
        </div>
        <label>
          Albums
          <select value={appSettings.defaultAlbumView} onChange={(event) => setDefaultAlbumView(event.target.value as AlbumViewMode)}>
            <option value="art">Art</option>
            <option value="list">List</option>
          </select>
        </label>
        <label>
          Artists
          <select value={appSettings.defaultArtistView} onChange={(event) => setDefaultArtistView(event.target.value as ArtistViewMode)}>
            <option value="list">List</option>
            <option value="art">Art</option>
          </select>
        </label>
        <label>
          Home shelves
          <select
            value={appSettings.homeShelfView}
            onChange={(event) => updateAppSettings({ ...appSettings, homeShelfView: event.target.value as HomeShelfViewMode })}
          >
            <option value="list">List</option>
            <option value="art">Art</option>
          </select>
        </label>
        <p className="settings-note">Choose how album art and details appear in the three Home shelves.</p>
        <label className="settings-checkbox">
          <input
            type="checkbox"
            checked={appSettings.showSharedPlaylists}
            onChange={(event) => updateAppSettings({ ...appSettings, showSharedPlaylists: event.target.checked })}
          />
          <span>Show shared playlists in the Playlists menu</span>
        </label>
        <p className="settings-note">Download timings and error codes from this session for troubleshooting.</p>
        <DiagnosticsExportButton />
      </section>

      <section className="settings-panel settings-section" id="settings-panel-playback" aria-labelledby="settings-playback-title">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Playback</p>
            <h3 id="settings-playback-title">Track transitions</h3>
          </div>
          <Play size={18} />
        </div>
        <label className="settings-checkbox">
          <input
            type="checkbox"
            checked={appSettings.trackTransitionSeconds > 0}
            onChange={(event) => updateAppSettings({ ...appSettings, trackTransitionSeconds: event.target.checked ? 5 : 0 })}
          />
          <span>Enable crossfade</span>
        </label>
        {appSettings.trackTransitionSeconds > 0 ? <label>
          Crossfade duration: {appSettings.trackTransitionSeconds} second{appSettings.trackTransitionSeconds === 1 ? "" : "s"}
          <input
            type="range"
            min="1"
            max="12"
            step="1"
            value={appSettings.trackTransitionSeconds}
            onChange={(event) => updateAppSettings({ ...appSettings, trackTransitionSeconds: Number(event.target.value) })}
          />
        </label> : null}
        <p className="settings-note">
          Gapless playback is on by default. Prism preloads the next queued local track; crossfade is optional. Radio is unchanged.
        </p>
      </section>

      {playbackCompatibilityPanel}

      <section className="settings-panel settings-section" id="settings-panel-appearance" aria-labelledby="settings-appearance-title">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Appearance</p>
            <h3 id="settings-appearance-title">Color and cover wash</h3>
          </div>
          <Waves size={18} />
        </div>
        <div className="theme-picker" role="group" aria-label="Color theme">
          <p className="settings-label">Color theme</p>
          <div className="theme-options">
            {colorThemes.map((theme) => (
              <button
                className={`theme-option ${appSettings.colorTheme === theme.id ? "active" : ""}`}
                type="button"
                key={theme.id}
                aria-pressed={appSettings.colorTheme === theme.id}
                onClick={() => updateAppSettings({ ...appSettings, colorTheme: theme.id })}
              >
                <span className="theme-swatches" aria-hidden="true">
                  {theme.swatches.map((color) => <span style={{ backgroundColor: color }} key={color} />)}
                </span>
                <span className="theme-option-copy">
                  <strong>{theme.label}</strong>
                  <small>{theme.description}</small>
                </span>
              </button>
            ))}
          </div>
        </div>
        <label className="settings-checkbox">
          <input
            type="checkbox"
            checked={appSettings.coverWashEnabled}
            disabled={appSettings.lowPerformanceMode}
            onChange={(event) => updateAppSettings({ ...appSettings, coverWashEnabled: event.target.checked })}
          />
          <span>Use current album art as the background wash</span>
        </label>
        <label className="settings-checkbox">
          <input
            type="checkbox"
            checked={appSettings.lowPerformanceMode}
            onChange={(event) => updateAppSettings({ ...appSettings, lowPerformanceMode: event.target.checked })}
          />
          <span>Low performance mode hides the art wash and live radio waveform</span>
        </label>
      </section>

      <section className="settings-panel settings-section" id="settings-panel-radio" aria-labelledby="settings-radio-title">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Radio</p>
            <h3 id="settings-radio-title">Subwave channels</h3>
          </div>
          <RadioTower size={18} />
        </div>
        {appSettings.radioStationUrls.length ? (
          <div className="settings-station-list">
            {appSettings.radioStationUrls.map((stationUrl) => (
              <div className={`settings-station-row ${stationUrl === appSettings.radioStationUrl ? "active" : ""}`} key={stationUrl}>
                <div className="settings-station-details">
                  <button className="settings-station-main" type="button" onClick={() => onSelectRadioStation(stationUrl)}>
                    <RadioTower size={15} />
                    <span>{appSettings.radioStationNames[stationUrl] || stationUrl.replace(/^https?:\/\//, "")}</span>
                  </button>
                  <input
                    className="settings-station-name"
                    aria-label={`Display name for ${stationUrl}`}
                    value={appSettings.radioStationNames[stationUrl] ?? ""}
                    onChange={(event) => {
                      const name = event.target.value.trim();
                      const radioStationNames = { ...appSettings.radioStationNames };
                      if (name) radioStationNames[stationUrl] = name;
                      else delete radioStationNames[stationUrl];
                      updateAppSettings({ ...appSettings, radioStationNames });
                    }}
                    placeholder="Display name (optional)"
                  />
                </div>
                <button
                  className="icon-button"
                  type="button"
                  aria-label={`Remove ${stationUrl}`}
                  onClick={() => onRemoveRadioStation(stationUrl)}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <p className="settings-note">No Subwave channels saved yet.</p>
        )}
        <form className="settings-station-form" onSubmit={addRadioStation}>
          <input
            value={newRadioStationUrl}
            onChange={(event) => setNewRadioStationUrl(event.target.value)}
            placeholder="https://radio.example.com"
            autoComplete="url"
            inputMode="url"
          />
          <button className="secondary-button compact-button" type="submit" disabled={!normalizeStationUrl(newRadioStationUrl)}>
            <Plus size={15} />
            Add
          </button>
        </form>
        <p className="settings-note">Prism remembers the station name reported by `/api/state`; use Display name to override it. Streams play from `/stream.mp3`.</p>
      </section>

      <section className="settings-panel settings-section" id="settings-panel-privacy" aria-labelledby="settings-privacy-title">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Privacy</p>
            <h3 id="settings-privacy-title">Privacy &amp; integrations</h3>
          </div>
          <MessageCircle size={18} />
        </div>
        <p className="settings-label">Discord Rich Presence</p>
        <label className="settings-checkbox">
          <input
            type="checkbox"
            checked={appSettings.discordPresenceEnabled}
            onChange={(event) => updateAppSettings({ ...appSettings, discordPresenceEnabled: event.target.checked })}
          />
          <span>Show what I’m playing on Discord</span>
        </label>
        <p className="settings-note">
          Desktop only. Prism sends the current track, artist, album, and playback state directly to the Discord app running on this device. Nothing is sent to Prism or a Discord bot.
        </p>
        {appSettings.discordPresenceEnabled ? <p className={`settings-note ${discordPresenceStatus === "unavailable" ? "bad" : ""}`}>
          {discordPresenceStatus === "connecting" ? "Connecting to Discord…" : null}
          {discordPresenceStatus === "connected" ? "Connected to Discord." : null}
          {discordPresenceStatus === "unavailable" ? "Discord is unavailable. Keep the desktop app open and try again." : null}
          {discordPresenceStatus === "idle" ? "Start local playback to update Discord." : null}
        </p> : null}
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Analytics</p>
            <h3>Anonymous install stats</h3>
          </div>
          <CheckCircle2 size={18} />
        </div>
        <label className="settings-checkbox">
          <input
            type="checkbox"
            checked={appSettings.analyticsEnabled}
            onChange={(event) => setAnalyticsConsent(event.target.checked)}
          />
          <span>Share anonymous install analytics</span>
        </label>
        <p className="settings-note">
          Sends a periodic Beacon ping with app version, install id, platform, channel, dev/release flag, and aggregate artist, album, and song counts. No account or playback data is sent.
        </p>
      </section>

      <section className="settings-reset-area">
        <div>
          <p className="eyebrow">Reset</p>
          <h3>Restore app defaults</h3>
          <p className="settings-note">Resets appearance, playback, library, radio, privacy, and integration preferences. Your server connection is kept.</p>
        </div>
        <button className="secondary-button danger-button" type="button" onClick={() => setConfirmingSettingsReset(true)}>
          <RefreshCw size={15} />
          Reset App Settings
        </button>
      </section>

      {confirmingSettingsReset ? (
        <PrismAlertDialog open onOpenChange={setConfirmingSettingsReset} className="confirm-backdrop">
          <section className="playlist-modal confirm-modal" aria-labelledby="settings-reset-title">
            <div className="confirm-icon" aria-hidden="true">
              <RefreshCw size={22} />
            </div>
            <div className="confirm-copy">
              <p className="eyebrow">Reset App Settings</p>
              <AlertDialog.Title asChild><h3 id="settings-reset-title">Restore all app defaults?</h3></AlertDialog.Title>
              <AlertDialog.Description asChild><p>Your server connection stays saved, but all other app preferences will return to their defaults.</p></AlertDialog.Description>
            </div>
            <div className="confirm-actions">
              <AlertDialog.Cancel asChild>
                <button className="secondary-button" type="button">Cancel</button>
              </AlertDialog.Cancel>
              <AlertDialog.Action asChild>
                <button
                  className="connect-button confirm-delete-button"
                  type="button"
                  onClick={() => {
                    resetAppSettings();
                    setConfirmingSettingsReset(false);
                  }}
                >
                  <RefreshCw size={15} />
                  Reset Settings
                </button>
              </AlertDialog.Action>
            </div>
          </section>
        </PrismAlertDialog>
      ) : null}
    </section>
  );
}

function DiagnosticsExportButton() {
  return (
    <button
      className="secondary-button compact-button"
      type="button"
      onClick={() => downloadDiagnostics({ version: APP_VERSION, build: APP_COMMIT_SHA, platform: getRuntimePlatform() })}
    >
      <Download size={16} /> Export diagnostics
    </button>
  );
}

function FirstRunWizard({
  form,
  setForm,
  status,
  statusMessage,
  catalogStatus,
  catalogProgress,
  onSave,
  onClose,
}: {
  form: NavidromeConfig;
  setForm: (config: NavidromeConfig) => void;
  status: ConnectionStatus;
  statusMessage: string;
  catalogStatus: CatalogStatus;
  catalogProgress: { completed: number; total: number } | null;
  onSave: (event?: FormEvent<HTMLFormElement>) => Promise<void>;
  onClose: () => void;
}) {
  return (
    <PrismDialog open onOpenChange={(open) => !open && onClose()}>
      <section className="setup-modal" aria-labelledby="setup-title">
        <button className="icon-button close-button" type="button" aria-label="Close setup" onClick={onClose}>
          <X size={18} />
        </button>
        <div className="setup-art" aria-hidden="true">
          <Music2 size={42} />
        </div>
        <p className="eyebrow">First run</p>
        <Dialog.Title asChild><h2 id="setup-title">Connect Prism to Navidrome</h2></Dialog.Title>
        <Dialog.Description asChild><p className="setup-copy">
          Add your server once and Prism will build a local, metadata-only library cache. Your music will open much faster after this first sync.
        </p></Dialog.Description>

        <form className="wizard-form" onSubmit={onSave}>
          <input
            value={form.serverUrl}
            onChange={(event) => setForm({ ...form, serverUrl: event.target.value })}
            placeholder="https://music.example.com"
            autoComplete="url"
          />
          <div className="split-inputs">
            <input
              value={form.username}
              onChange={(event) => setForm({ ...form, username: event.target.value })}
              placeholder="Username"
              autoComplete="username"
            />
            <input
              value={form.password}
              onChange={(event) => setForm({ ...form, password: event.target.value })}
              type="password"
              placeholder="Password"
              autoComplete="current-password"
            />
          </div>
          <button className="connect-button" type="submit" disabled={status === "checking"}>
            {status === "checking" ? <Loader2 size={16} className="spin" /> : <CheckCircle2 size={16} />}
            Connect Library
          </button>
        </form>

        <p className={`wizard-status ${status === "error" ? "bad" : ""}`}>{statusMessage}</p>
        {status === "error" ? <DiagnosticsExportButton /> : null}
        {catalogStatus === "syncing" && catalogProgress ? (
          <p className="wizard-status">Building local catalog: {catalogProgress.completed} of {catalogProgress.total} albums.</p>
        ) : null}
      </section>
    </PrismDialog>
  );
}

function radioRequestAck(result: RadioRequestResult, fallback: string) {
  if (result.ack) return result.ack;
  const track = result.track;
  const queuePosition = typeof result.queuePosition === "number" && result.queuePosition > 0 ? ` - #${result.queuePosition} in the queue` : "";
  if (track?.title) return `Lining up ${track.title}${track.artist ? ` by ${track.artist}` : ""}${queuePosition}.`;
  return result.message ?? fallback;
}

function RadioRequestPopover({
  stationUrl,
  onClose,
  onResolved,
}: {
  stationUrl: string;
  onClose: () => void;
  onResolved: () => void;
}) {
  const [requestText, setRequestText] = useState("");
  const [requesterName, setRequesterName] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [message, setMessage] = useState("");
  const pollTimerRef = useRef<number | null>(null);
  const pollStopRef = useRef(false);

  function stopPolling() {
    pollStopRef.current = true;
    if (pollTimerRef.current != null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }

  useEffect(() => stopPolling, []);

  function startPolling(requestId: string) {
    pollStopRef.current = false;
    const deadline = Date.now() + RADIO_REQUEST_POLL_DEADLINE_MS;

    async function tick() {
      if (pollStopRef.current || Date.now() > deadline) return;
      const result = await fetchRadioRequestStatus(stationUrl, requestId);
      if (pollStopRef.current) return;

      if (result?.status === "resolved") {
        setStatus("sent");
        setMessage(radioRequestAck(result, "Request received - the DJ has it."));
        onResolved();
        return;
      }

      if (result?.status === "failed") {
        setStatus("error");
        setMessage(result.message ?? "The booth waved this one off.");
        return;
      }

      if (result?.status === "unknown") return;
      pollTimerRef.current = window.setTimeout(tick, RADIO_REQUEST_POLL_INTERVAL_MS);
    }

    pollTimerRef.current = window.setTimeout(tick, RADIO_REQUEST_POLL_INTERVAL_MS);
  }

  async function submitRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedText = requestText.trim();
    if (!trimmedText || status === "sending") return;

    stopPolling();
    setStatus("sending");
    setMessage("");

    try {
      const result = await submitRadioRequest(stationUrl, trimmedText, requesterName.trim());
      if (!result.success) {
        setStatus("error");
        setMessage(result.message ?? "The booth could not take that request.");
        return;
      }

      setRequestText("");
      setStatus("sent");
      setMessage(radioRequestAck(result, "Request received - the DJ has it."));
      if (result.requestId) startPolling(result.requestId);
      onResolved();
    } catch {
      setStatus("error");
      setMessage("The booth line is down - try again in a moment.");
    }
  }

  function newRequest() {
    stopPolling();
    setStatus("idle");
    setMessage("");
  }

  const hasReceipt = status === "sent" || (status === "error" && message);

  return (
    <div className="radio-request-popover">
      {hasReceipt ? (
        <div className="radio-request-receipt">
          <p className={status === "error" ? "bad" : ""}>{message}</p>
          <button className="secondary-button compact-button" type="button" onClick={newRequest}>
            <Send size={15} />
            New Request
          </button>
        </div>
      ) : (
        <form className="radio-request-form" onSubmit={submitRequest}>
          <label>
            <span>Request</span>
            <textarea
              value={requestText}
              onChange={(event) => setRequestText(event.target.value)}
              placeholder="Song, artist, or vibe..."
              maxLength={200}
              autoFocus
            />
          </label>
          <label>
            <span>Name</span>
            <input
              value={requesterName}
              onChange={(event) => setRequesterName(event.target.value)}
              placeholder="Optional"
              maxLength={40}
            />
          </label>
          <div className="radio-request-actions">
            <button className="secondary-button compact-button" type="button" disabled={status === "sending"} onClick={onClose}>
              <X size={15} />
              Cancel
            </button>
            <button className="connect-button compact-button" type="submit" disabled={status === "sending" || !requestText.trim()}>
              {status === "sending" ? <Loader2 size={15} className="spin" /> : <Send size={15} />}
              Send
            </button>
          </div>
          {message ? <p className={`radio-request-status ${status === "error" ? "bad" : ""}`}>{message}</p> : null}
        </form>
      )}
    </div>
  );
}

function RadioView({
  appSettings,
  onSelectStation,
  onOpenSettings,
  stationState,
  session,
  schedule,
  status,
  message,
  tuneIn,
  onAddFirstStation,
}: {
  appSettings: AppSettings;
  onSelectStation: (stationUrl: string) => void;
  onOpenSettings: () => void;
  stationState: RadioStationState | null;
  session: RadioSessionPayload | null;
  schedule: RadioSchedulePayload | null;
  status: RadioStatus;
  message: string;
  tuneIn: () => Promise<void>;
  onAddFirstStation: (stationUrl: string) => Promise<void>;
}) {
  const stationUrl = normalizeStationUrl(appSettings.radioStationUrl);
  const savedStations = appSettings.radioStationUrls;
  const [firstStationUrl, setFirstStationUrl] = useState("");
  const isPlaying = status === "playing";
  const isTuning = status === "checking";
  const stationLabel = (url: string) => radioStationName(stationState, url, appSettings.radioStationNames[normalizeStationUrl(url)]);
  const selectedStationLabel = stationUrl ? stationLabel(stationUrl) : "No station selected";

  if (!isPlaying) {
    return (
      <section className="radio-view radio-tune-view">
        <div className="radio-tune-gate">
          <div className="radio-tune-mark" aria-hidden="true">
            <RadioTower size={34} />
          </div>
          <div className="radio-tune-copy">
            <p className="eyebrow">Radio</p>
            <h3>{savedStations.length ? "Tune into Subwave" : "Add your Subwave station"}</h3>
            <span>{savedStations.length ? selectedStationLabel : "Paste your station URL to connect and start listening."}</span>
          </div>

          <div className="radio-tune-controls">
            {savedStations.length ? (
              <label className="radio-channel-select radio-tune-select">
                <span>Channel</span>
                <select value={stationUrl} onChange={(event) => onSelectStation(event.target.value)} disabled={isTuning}>
                  {savedStations.map((savedStationUrl) => (
                    <option value={savedStationUrl} key={savedStationUrl}>
                      {stationLabel(savedStationUrl)}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <label className="radio-channel-select radio-tune-select">
                <span>Station URL</span>
                <input
                  type="url"
                  value={firstStationUrl}
                  onChange={(event) => setFirstStationUrl(event.target.value)}
                  placeholder="https://radio.example.com"
                  autoComplete="url"
                  disabled={isTuning}
                />
              </label>
            )}
            <button
              className="connect-button radio-tune-button"
              type="button"
              onClick={() => void (savedStations.length ? tuneIn() : onAddFirstStation(firstStationUrl))}
              disabled={isTuning || (!savedStations.length && !firstStationUrl.trim())}
            >
              {isTuning ? <Loader2 size={18} /> : <Play size={18} fill="currentColor" />}
              {isTuning ? "Tuning In" : savedStations.length ? "Tune In" : "Add & Tune In"}
            </button>
            <button className="secondary-button compact-button" type="button" onClick={onOpenSettings}>
              <Settings size={15} />
              Stations
            </button>
          </div>
          {status === "error" ? <p className="radio-status bad">{message}</p> : null}
        </div>
      </section>
    );
  }

  const nowPlaying = firstRadioTrack(stationState);
  const listenerCount = radioListenerCount(stationState);
  const stationName = stationLabel(stationUrl);
  const showTiming = radioShowTiming(schedule, Date.now());
  const showName = stationState?.activeShow?.name ?? showTiming?.currentShow?.name;
  const personaId = showTiming?.currentShow?.personaId;
  const scheduleDjName = personaId ? schedule?.personas?.find((persona) => persona.id === personaId)?.name : null;
  const djName = stationState?.activeShow?.persona?.name ?? stationState?.dj?.name ?? scheduleDjName;
  const nextPersonaId = showTiming?.nextShow?.personaId;
  const nextDjName = nextPersonaId ? schedule?.personas?.find((persona) => persona.id === nextPersonaId)?.name : null;
  const boothLine = `${showName ?? "Autonomous"}${djName ? ` with ${djName}` : ""}`;
  const nextShowLine = showTiming?.nextShowAt
    ? `${showTiming.nextShow?.name ?? "Autonomous"}${nextDjName ? ` with ${nextDjName}` : ""}`
    : "No later show";
  const coverUrl = buildRadioCoverUrl(stationUrl, nowPlaying);
  const radioTitle = nowPlaying?.title ?? "Tune into Subwave";
  const radioTitleParts = splitFeaturedTitle(radioTitle);
  const latestVoice = latestRadioVoiceLine(session, nowPlaying);
  const latestVoiceAge = latestVoice ? relativeRadioTurnTime(latestVoice) : null;
  const streamLabel = formatRadioStreamLabel(stationState?.stream?.bitrate, stationState?.stream?.format);
  const nowPlayingDetails = [
    nowPlaying?.album,
    nowPlaying?.year ? String(nowPlaying.year) : "",
    stationName,
  ].filter(Boolean);

  return (
    <section className="radio-view radio-hero">
      <div className="radio-cover-card">
        {coverUrl ? (
          <img src={coverUrl} alt={`${nowPlaying?.title ?? stationName} cover`} />
        ) : (
          <div className="radio-cover-fallback">
            <RadioTower size={42} />
          </div>
        )}
      </div>

      <div className="radio-copy">
        <p className="eyebrow">Now Playing{listenerCount == null ? "" : ` / ${listenerCount} listener${listenerCount === 1 ? "" : "s"}`}</p>
        <h3 aria-label={radioTitle}>
          <span>{radioTitleParts.main}</span>
          {radioTitleParts.feature ? <em>{radioTitleParts.feature}</em> : null}
        </h3>
        <p className="radio-artist">{nowPlaying?.artist ?? stationName}</p>
        {nowPlayingDetails.length ? <p className="radio-album">{nowPlayingDetails.join(" / ")}</p> : null}

        {savedStations.length > 1 ? (
          <label className="radio-channel-select">
            <span>Channel</span>
            <select value={stationUrl} onChange={(event) => onSelectStation(event.target.value)}>
              {savedStations.map((savedStationUrl) => (
                <option value={savedStationUrl} key={savedStationUrl}>
                  {stationLabel(savedStationUrl)}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        <div className="radio-dj-callout">
          <div>
            <span>From the Booth</span>
            {latestVoiceAge ? <small>{latestVoiceAge}</small> : null}
          </div>
          <p>{latestVoice?.text ?? "Quiet in the booth..."}</p>
        </div>
      </div>

      <div className="radio-broadcast-details" aria-label="Station details">
        <div>
          <span>In the Booth</span>
          <strong>{boothLine}</strong>
          <small>{showTiming?.until ?? "Schedule unavailable"}</small>
        </div>
        <div>
          <span>Up Next</span>
          <strong>{nextShowLine}</strong>
          {showTiming?.nextShowAt ? <small>at {showTiming.nextShowAt}</small> : null}
        </div>
        <div>
          <span>Stream</span>
          <strong>{stationName}</strong>
          <small>{listenerCount ?? "0"} listener{listenerCount === 1 ? "" : "s"} / {streamLabel}</small>
        </div>
      </div>
    </section>
  );
}

function LibraryView({
  artistAlbumOrder,
  onArtistAlbumOrderChange,
  artistPlaybackNotice,
  activeView,
  config,
  listenerName,
  libraryStatus,
  statusMessage,
  appSettings,
  onSelectRadioStation,
  onOpenRadioSettings,
  radioStationState,
  radioSession,
  radioSchedule,
  radioStatus,
  radioMessage,
  tuneInRadio,
  onStartRadio,
  onAddFirstRadioStation,
  albums,
  recentAlbums,
  recentlyPlayedAlbums,
  frequentAlbums,
  listeningHistory,
  onSelectView,
  onClearListeningHistory,
  songs,
  songLibraryStatus,
  onRetrySongs,
  favorites,
  playlists,
  albumViewMode,
  setAlbumViewMode,
  artistViewMode,
  setArtistViewMode,
  artists,
  artistsLoading,
  artistError,
  onRetryArtists,
  artistImageCache,
  onArtistImageResolved,
  searchQuery,
  searchResults,
  searchStatus,
  setPlaylistCreatorOpen,
  onSongContextMenu,
  detailSelection,
  detailStatus,
  detailMessage,
  currentTrack,
  currentTrackCoverUrl,
  isPlaying,
  duration,
  favoriteIds,
  favoriteBusyKey,
  onToggleFavorite,
  onOpenAlbum,
  onOpenArtist,
  onOpenPlaylist,
  onPlayAlbum,
  onPlayArtist,
  onPlayPlaylist,
  onSavePlaylistDetails,
  onDeletePlaylist,
  playlistEditRequestKey,
  onRemovePlaylistSong,
  onReorderPlaylist,
  onReplaceQueue,
  onPlaySong,
  onQueueSong,
  onRetryLibrary,
}: {
  artistAlbumOrder: ArtistAlbumOrder;
  onArtistAlbumOrderChange: (order: ArtistAlbumOrder) => void;
  artistPlaybackNotice: ReactNode;
  activeView: View;
  config: NavidromeConfig | null;
  listenerName: string;
  libraryStatus: LibraryStatus;
  statusMessage: string;
  appSettings: AppSettings;
  onSelectRadioStation: (stationUrl: string) => void;
  onOpenRadioSettings: () => void;
  radioStationState: RadioStationState | null;
  radioSession: RadioSessionPayload | null;
  radioSchedule: RadioSchedulePayload | null;
  radioStatus: RadioStatus;
  radioMessage: string;
  tuneInRadio: () => Promise<void>;
  onStartRadio: () => void;
  onAddFirstRadioStation: (stationUrl: string) => Promise<void>;
  albums: Album[];
  recentAlbums: Album[];
  recentlyPlayedAlbums: Album[];
  frequentAlbums: Album[];
  listeningHistory: ListeningHistoryEntry[];
  onSelectView: (view: View) => void;
  onClearListeningHistory: () => void;
  songs: Song[];
  songLibraryStatus: "idle" | "loading" | "ready" | "error";
  onRetrySongs: () => void;
  favorites: LibraryData["favorites"];
  playlists: Playlist[];
  albumViewMode: AlbumViewMode;
  setAlbumViewMode: (mode: AlbumViewMode) => void;
  artistViewMode: ArtistViewMode;
  setArtistViewMode: (mode: ArtistViewMode) => void;
  artists: Artist[];
  artistsLoading: boolean;
  artistError: string | null;
  onRetryArtists: () => void;
  artistImageCache: ArtistImageCache;
  onArtistImageResolved: (artistId: string, entry: ArtistImageEntry) => void;
  searchQuery: string;
  searchResults: SearchResults;
  searchStatus: "idle" | "searching" | "error";
  setPlaylistCreatorOpen: (open: boolean) => void;
  onSongContextMenu: (event: MouseEvent<HTMLElement>, song: Song, selectedSongs?: Song[]) => void;
  detailSelection: DetailSelection;
  detailStatus: "idle" | "loading" | "error";
  detailMessage: string;
  currentTrack: Song | null;
  currentTrackCoverUrl: string | null;
  isPlaying: boolean;
  duration: number;
  favoriteIds: FavoriteIds;
  favoriteBusyKey: string;
  onToggleFavorite: (kind: FavoriteKind, id: string, favorite: boolean) => void;
  onOpenAlbum: (album: Album) => void;
  onOpenArtist: (artist: Artist) => void;
  onOpenPlaylist: (playlist: Playlist) => void;
  onPlayAlbum: (album: Album) => void;
  onPlayArtist: (artist: Artist | ArtistDetail, shuffleTracks?: boolean, start?: DiscographyStart, scope?: ArtistPlaybackScope) => void;
  onPlayPlaylist: (playlist: Playlist) => void;
  onSavePlaylistDetails: (playlist: Playlist, details: PlaylistDetailsUpdate) => Promise<void>;
  onDeletePlaylist: (playlist: Playlist) => Promise<void>;
  playlistEditRequestKey: number;
  onRemovePlaylistSong: (playlist: PlaylistDetail, index: number) => Promise<void>;
  onReorderPlaylist: (playlist: PlaylistDetail, songs: Song[]) => Promise<void>;
  onReplaceQueue: (songs: Song[], startIndex?: number) => void;
  onPlaySong: (song: Song) => void;
  onQueueSong: (song: Song) => void;
  onRetryLibrary: () => void;
}) {
  const [isHomeScrollbarVisible, setIsHomeScrollbarVisible] = useState(false);
  const browserPanelRef = useRef<HTMLElement | null>(null);
  const homeScrollbarTimeoutRef = useRef<number | null>(null);
  const libraryViews: Array<{ id: LibraryViewMode; label: string }> = [
    { id: "artists", label: "Artists" },
    { id: "albums", label: "Albums" },
    { id: "songs", label: "Songs" },
    { id: "playlists", label: "Playlists" },
  ];
  const isCollectionView = libraryViews.some(({ id }) => id === activeView);

  useEffect(() => {
    const panel = browserPanelRef.current;
    if (panel) {
      panel.scrollTop = 0;
      const content = panel.querySelector(".library-browser-content");
      if (content) content.scrollTop = 0;
    }
  }, [activeView, detailSelection]);

  useEffect(() => () => {
    if (homeScrollbarTimeoutRef.current !== null) window.clearTimeout(homeScrollbarTimeoutRef.current);
  }, []);

  function revealHomeScrollbar() {
    setIsHomeScrollbarVisible(true);
    if (homeScrollbarTimeoutRef.current !== null) window.clearTimeout(homeScrollbarTimeoutRef.current);
    homeScrollbarTimeoutRef.current = window.setTimeout(() => setIsHomeScrollbarVisible(false), 700);
  }

  if (activeView === "radio") {
    return (
      <RadioView
        appSettings={appSettings}
        onSelectStation={onSelectRadioStation}
        onOpenSettings={onOpenRadioSettings}
        stationState={radioStationState}
        session={radioSession}
        schedule={radioSchedule}
        status={radioStatus}
        message={radioMessage}
        tuneIn={tuneInRadio}
        onAddFirstStation={onAddFirstRadioStation}
      />
    );
  }

  const panelTitle = getViewLabel(activeView);
  const loadedItemCount =
    albums.length +
    recentAlbums.length +
    recentlyPlayedAlbums.length +
    artists.length +
    playlists.length +
    favorites.artists.length +
    favorites.albums.length +
    favorites.songs.length;
  const showInitialLoader = libraryStatus === "loading" && loadedItemCount === 0 && activeView !== "search";
  const showLibraryError = libraryStatus === "error" && activeView !== "search";

  return (
    <section
      ref={browserPanelRef}
      className={`browser-panel ${isCollectionView && !detailSelection ? "library-collection-panel" : ""} view-${activeView} ${activeView === "overview" || activeView === "nowPlaying" ? `home-panel ${isHomeScrollbarVisible ? "is-scrolling" : ""}` : ""}`}
      onScroll={activeView === "overview" || activeView === "nowPlaying" ? revealHomeScrollbar : undefined}
    >
      {artistPlaybackNotice}
      {detailStatus !== "idle" || detailSelection ? (
        <DetailPanel
          artistAlbumOrder={artistAlbumOrder}
          onArtistAlbumOrderChange={onArtistAlbumOrderChange}
          config={config}
          albums={albums}
          songs={songs}
          listeningHistory={listeningHistory}
          detailSelection={detailSelection}
          detailStatus={detailStatus}
          detailMessage={detailMessage}
          currentTrack={currentTrack}
          favoriteIds={favoriteIds}
          favoriteBusyKey={favoriteBusyKey}
          onToggleFavorite={onToggleFavorite}
          albumViewMode={albumViewMode}
          setAlbumViewMode={setAlbumViewMode}
          onOpenAlbum={onOpenAlbum}
          onOpenArtist={onOpenArtist}
          onPlayAlbum={onPlayAlbum}
          onPlayArtist={onPlayArtist}
          onPlayPlaylist={onPlayPlaylist}
          onSavePlaylistDetails={onSavePlaylistDetails}
          onDeletePlaylist={onDeletePlaylist}
          playlistEditRequestKey={playlistEditRequestKey}
          onRemovePlaylistSong={onRemovePlaylistSong}
          onReorderPlaylist={onReorderPlaylist}
          onReplaceQueue={onReplaceQueue}
          onQueueSong={onQueueSong}
          onSongContextMenu={onSongContextMenu}
        />
      ) : (
        <>
          {activeView !== "overview" && activeView !== "nowPlaying" ? (
            <div className={`panel-heading browser-heading ${isCollectionView ? "library-browser-heading" : ""}`}>
              <div className="browser-heading-copy">
                {!isCollectionView ? <p className="eyebrow">Browse</p> : null}
                <h3>{isCollectionView ? "Library" : panelTitle}</h3>
              </div>
              <div className="heading-actions">
              {isCollectionView ? (
                <div className="library-view-switcher" aria-label="Library view">
                  {libraryViews.map((view) => (
                    <button
                      className={activeView === view.id ? "active" : ""}
                      type="button"
                      key={view.id}
                      aria-current={activeView === view.id ? "page" : undefined}
                      onClick={() => onSelectView(view.id)}
                    >
                      {view.label}
                    </button>
                  ))}
                </div>
              ) : null}
              {activeView === "albums" ? (
                <div className="view-toggle" aria-label="Album view">
                  <button className={albumViewMode === "art" ? "active" : ""} type="button" onClick={() => setAlbumViewMode("art")}>
                    Art
                  </button>
                  <button className={albumViewMode === "list" ? "active" : ""} type="button" onClick={() => setAlbumViewMode("list")}>
                    List
                  </button>
                </div>
              ) : null}
              {activeView === "artists" ? (
                <div className="view-toggle" aria-label="Artist view">
                  <button className={artistViewMode === "art" ? "active" : ""} type="button" onClick={() => setArtistViewMode("art")}>
                    Art
                  </button>
                  <button className={artistViewMode === "list" ? "active" : ""} type="button" onClick={() => setArtistViewMode("list")}>
                    List
                  </button>
                </div>
              ) : null}
              {activeView === "playlists" ? (
                <button className="secondary-button compact-button" type="button" onClick={() => setPlaylistCreatorOpen(true)}>
                  <Plus size={15} />
                  New Playlist
                </button>
              ) : null}
              </div>
            </div>
          ) : null}
          <div className={isCollectionView ? "library-browser-content" : "browser-content"}>
          {showLibraryError ? (
            <StateNotice
              tone="bad"
              icon={<AlertCircle size={16} />}
              title="Library sync failed"
              text={statusMessage}
              actionLabel="Retry"
              onAction={onRetryLibrary}
            />
          ) : null}
          {showInitialLoader ? (
            <LibraryLoadingSkeleton view={activeView} />
          ) : null}
          {!showInitialLoader ? (
            <>
          {activeView === "overview" ? (
            <OverviewHome
              config={config}
              listenerName={listenerName}
              recentAlbums={recentAlbums}
              recentlyPlayedAlbums={recentlyPlayedAlbums}
              frequentAlbums={frequentAlbums}
              listeningHistory={listeningHistory}
              favorites={favorites}
              currentTrack={currentTrack}
              isPlaying={isPlaying}
              radioStationName={radioStationName(radioStationState, appSettings.radioStationUrl, appSettings.radioStationNames[normalizeStationUrl(appSettings.radioStationUrl)])}
              radioStatus={radioStatus}
              shelfView={appSettings.homeShelfView}
              onPlaySong={onPlaySong}
              onPlayAlbum={onPlayAlbum}
              onOpenAlbum={onOpenAlbum}
              onOpenPlaylist={onOpenPlaylist}
              onSelectView={onSelectView}
              onStartRadio={onStartRadio}
            />
          ) : null}
          {activeView === "nowPlaying" ? (
            <NowPlayingView
              config={config}
              albums={albums}
              currentTrack={currentTrack}
              currentTrackCoverUrl={currentTrackCoverUrl}
              duration={duration}
              onOpenAlbum={onOpenAlbum}
              onOpenArtist={onOpenArtist}
            />
          ) : null}
          {activeView === "albums" ? (
            <AlbumBrowser
              viewMode={albumViewMode}
              config={config}
              albums={albums}
              favoriteIds={favoriteIds}
              favoriteBusyKey={favoriteBusyKey}
              onToggleFavorite={onToggleFavorite}
              onOpenAlbum={onOpenAlbum}
              onPlayAlbum={onPlayAlbum}
            />
          ) : null}
          {activeView === "artists" ? (
            <>
              {artistError ? (
                <StateNotice tone="bad" icon={<AlertCircle size={16} />} title="Artists could not load" text={artistError} actionLabel="Retry" onAction={onRetryArtists} />
              ) : null}
              {artistsLoading && !artists.length ? (
                <EmptyPanel icon={<Loader2 size={20} className="spin" />} text="Loading your artists…" />
              ) : artists.length || !artistError ? (
                <ArtistBrowser
                  viewMode={artistViewMode}
                  config={config}
                  artists={artists}
                  artistImageCache={artistImageCache}
                  onArtistImageResolved={onArtistImageResolved}
                  favoriteIds={favoriteIds}
                  favoriteBusyKey={favoriteBusyKey}
                  onToggleFavorite={onToggleFavorite}
                  onOpenArtist={onOpenArtist}
                  onPlayArtist={onPlayArtist}
                />
              ) : null}
            </>
          ) : null}
          {activeView === "songs" ? (
            songLibraryStatus === "loading" ? (
              <EmptyPanel icon={<Loader2 size={20} className="spin" />} text="Loading your songs…" />
            ) : songLibraryStatus === "error" ? (
              <StateNotice tone="bad" icon={<AlertCircle size={16} />} title="Songs could not load" text="Try again to reload your library tracks." actionLabel="Retry" onAction={onRetrySongs} />
            ) : (
              <SearchSongList
                songs={songs}
                currentTrack={currentTrack}
                favoriteIds={favoriteIds}
                favoriteBusyKey={favoriteBusyKey}
                onToggleFavorite={onToggleFavorite}
                onOpenAlbum={onOpenAlbum}
                onOpenArtist={onOpenArtist}
                onPlaySong={onPlaySong}
                onQueueSong={onQueueSong}
                onSongContextMenu={onSongContextMenu}
              />
            )
          ) : null}
          {activeView === "playlists" ? (
            <PlaylistBrowser config={config} playlists={playlists} onOpenPlaylist={onOpenPlaylist} onPlayPlaylist={onPlayPlaylist} />
          ) : null}
          {activeView === "recentlyAdded" ? (
            <AlbumBrowser
              viewMode="list"
              config={config}
              albums={recentAlbums}
              favoriteIds={favoriteIds}
              favoriteBusyKey={favoriteBusyKey}
              onToggleFavorite={onToggleFavorite}
              onOpenAlbum={onOpenAlbum}
              onPlayAlbum={onPlayAlbum}
              withAlphabetRail={false}
              emptyText="No recently added albums yet."
            />
          ) : null}
          {activeView === "recentlyPlayedAlbums" ? (
            <AlbumBrowser
              viewMode="list"
              config={config}
              albums={recentlyPlayedAlbums}
              favoriteIds={favoriteIds}
              favoriteBusyKey={favoriteBusyKey}
              onToggleFavorite={onToggleFavorite}
              onOpenAlbum={onOpenAlbum}
              onPlayAlbum={onPlayAlbum}
              withAlphabetRail={false}
              emptyText="No recently played albums yet."
            />
          ) : null}
          {activeView === "recentlyPlayed" ? (
            <ListeningHistoryView history={listeningHistory} onPlaySong={onPlaySong} onClear={onClearListeningHistory} onOpenAlbum={onOpenAlbum} onOpenArtist={onOpenArtist} />
          ) : null}
          {activeView === "favorites" ? (
            <FavoritesView
              favorites={favorites}
              config={config}
              currentTrack={currentTrack}
              favoriteIds={favoriteIds}
              favoriteBusyKey={favoriteBusyKey}
              onToggleFavorite={onToggleFavorite}
              onOpenAlbum={onOpenAlbum}
              onOpenArtist={onOpenArtist}
              onPlayAlbum={onPlayAlbum}
              onPlayArtist={onPlayArtist}
              onPlaySong={onPlaySong}
              onQueueSong={onQueueSong}
              onSongContextMenu={onSongContextMenu}
            />
          ) : null}
          {activeView === "search" ? (
            <SearchResultsView
              query={searchQuery}
              status={searchStatus}
              results={searchResults}
              config={config}
              currentTrack={currentTrack}
              favoriteIds={favoriteIds}
              favoriteBusyKey={favoriteBusyKey}
              onToggleFavorite={onToggleFavorite}
              onOpenAlbum={onOpenAlbum}
              onOpenArtist={onOpenArtist}
              onOpenPlaylist={onOpenPlaylist}
              onPlayAlbum={onPlayAlbum}
              onPlayArtist={onPlayArtist}
              onPlaySong={onPlaySong}
              onQueueSong={onQueueSong}
              onSongContextMenu={onSongContextMenu}
            />
          ) : null}
            </>
          ) : null}
          </div>
        </>
      )}
    </section>
  );
}

function OverviewHome({
  config,
  listenerName,
  recentAlbums,
  recentlyPlayedAlbums,
  frequentAlbums,
  listeningHistory,
  favorites,
  currentTrack,
  isPlaying,
  radioStationName,
  radioStatus,
  shelfView,
  onPlaySong,
  onPlayAlbum,
  onOpenAlbum,
  onOpenPlaylist,
  onSelectView,
  onStartRadio,
}: {
  config: NavidromeConfig | null;
  listenerName: string;
  recentAlbums: Album[];
  recentlyPlayedAlbums: Album[];
  frequentAlbums: Album[];
  listeningHistory: ListeningHistoryEntry[];
  favorites: LibraryData["favorites"];
  currentTrack: Song | null;
  isPlaying: boolean;
  radioStationName: string;
  radioStatus: RadioStatus;
  shelfView: HomeShelfViewMode;
  onPlaySong: (song: Song) => void;
  onPlayAlbum: (album: Album) => void;
  onOpenAlbum: (album: Album) => void;
  onOpenPlaylist: (playlist: Playlist) => void;
  onSelectView: (view: View) => void;
  onStartRadio: () => void;
}) {
  const latestListen = listeningHistory[0]?.song;
  const resumeTrack = currentTrack ?? latestListen;
  const isContinuing = Boolean(resumeTrack && currentTrack?.id === resumeTrack.id && isPlaying);
  const isRadioStarting = radioStatus === "checking";
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const visibleRecentAlbums = recentlyPlayedAlbums.slice(0, 5);
  const visibleNewAlbums = recentAlbums.slice(0, 5);
  const favoriteAlbumsById = new Map(favorites.albums.map((album) => [album.id, album]));
  const albumListenCounts = new Map<string, { album: Album; count: number; firstIndex: number }>();
  listeningHistory.forEach((entry, index) => {
    const source = entry.source !== "library" && entry.source.type === "album" ? entry.source : null;
    const albumId = entry.song.albumId ?? source?.id;
    const albumName = entry.song.album ?? source?.name;
    if (!albumId || !albumName) return;

    const current = albumListenCounts.get(albumId);
    albumListenCounts.set(albumId, {
      album: favoriteAlbumsById.get(albumId) ?? current?.album ?? {
        id: albumId,
        name: albumName,
        artist: entry.song.artist ?? source?.artist ?? "",
        artistId: entry.song.artistId,
        coverArt: source?.coverArt,
      },
      count: (current?.count ?? 0) + 1,
      firstIndex: current?.firstIndex ?? index,
    });
  });
  const localMostPlayedAlbums = [...albumListenCounts.values()]
    .sort((left, right) => {
      const favoriteDifference = Number(favoriteAlbumsById.has(right.album.id)) - Number(favoriteAlbumsById.has(left.album.id));
      return favoriteDifference || right.count - left.count || left.firstIndex - right.firstIndex;
    })
    .map(({ album }) => album);
  const serverMostPlayedAlbums = frequentAlbums.length
    ? [...new Map([...favorites.albums, ...frequentAlbums].map((album) => [album.id, album])).values()]
    : [];
  const mostPlayedAlbums = (serverMostPlayedAlbums.length ? serverMostPlayedAlbums : localMostPlayedAlbums).slice(0, 5);
  const rotationAlbums = mostPlayedAlbums.length
    ? mostPlayedAlbums
    : [...new Map([...favorites.albums, ...visibleRecentAlbums].map((album) => [album.id, album])).values()].slice(0, 5);
  const rotationTitle = mostPlayedAlbums.length ? "On Repeat" : favorites.albums.length ? "Top Picks" : "In Rotation";
  const rotationView: View = mostPlayedAlbums.length || !favorites.albums.length ? "recentlyPlayedAlbums" : "favorites";
  const resumeAlbum = resumeTrack?.albumId
    ? { id: resumeTrack.albumId, name: resumeTrack.album ?? "Unknown album", artist: resumeTrack.artist ?? "", artistId: resumeTrack.artistId, coverArt: resumeTrack.coverArt }
    : null;

  return (
    <div className="home-dashboard">
      <header className="home-dashboard-heading">
        <p className="eyebrow">Home</p>
        <h2>{greeting}{listenerName ? `, ${listenerName}` : ""}.</h2>
      </header>
      <div className="home-dashboard-lead">
        {resumeTrack ? (
          <section className="home-resume-card" aria-labelledby="home-resume-title">
            <PlayableCover
              albumId={resumeTrack.albumId}
              src={config ? buildCoverArtUrl(config, resumeTrack.coverArt, "320") : null}
              label={resumeTrack.title}
              className="home-resume-cover"
              onOpen={resumeAlbum ? () => onOpenAlbum(resumeAlbum) : undefined}
              onPlay={() => onPlaySong(resumeTrack)}
            />
            <div className="home-resume-copy">
              <p className="eyebrow">{isContinuing ? "Listening now" : "Continue listening"}</p>
              <h3 id="home-resume-title">{resumeTrack.title}</h3>
              <p>{[resumeTrack.artist, resumeTrack.album].filter(Boolean).join(" · ") || "From your library"}</p>
              {isContinuing ? (
                <span className="home-continue-status"><Pause size={15} fill="currentColor" /> Playing</span>
              ) : (
                <button className="connect-button home-continue-button" type="button" onClick={() => onPlaySong(resumeTrack)}>
                  <Play size={15} fill="currentColor" /> Resume
                </button>
              )}
            </div>
          </section>
        ) : (
          <section className="home-resume-card home-start-card" aria-labelledby="home-start-title">
            <div className="home-resume-copy">
              <p className="eyebrow">Start listening</p>
              <h3 id="home-start-title">{config ? "Choose your first album" : "Connect your music"}</h3>
              <p>{config ? "Pick something from your library. Your last listen will appear here." : "Add your Navidrome server to browse and play your library."}</p>
              <button className="connect-button home-continue-button" type="button" onClick={() => onSelectView(config ? "albums" : "settings")}>
                {config ? "Browse albums" : "Connect library"}
              </button>
            </div>
          </section>
        )}
        <section className="home-radio-card" aria-labelledby="home-radio-title">
          <div className="home-radio-mark"><RadioTower size={20} /></div>
          <div>
            <p className="eyebrow">Radio</p>
            <h4 id="home-radio-title">{radioStationName}</h4>
          </div>
          <button className="secondary-button home-radio-button" type="button" onClick={onStartRadio} disabled={isRadioStarting}>
            {isRadioStarting ? <Loader2 className="spin" size={15} /> : <Play size={15} fill="currentColor" />}
            {isRadioStarting ? "Tuning in" : "Listen live"}
          </button>
        </section>
      </div>
      <HomeAlbumShelf title={rotationTitle} subtitle="Favorites and frequent spins worth another play." albums={rotationAlbums} viewMode={shelfView} config={config} onPlayAlbum={onPlayAlbum} onOpenAlbum={onOpenAlbum} onSeeAll={() => onSelectView(rotationView)} />
      <HomeListeningShelf history={listeningHistory} fallbackAlbums={visibleRecentAlbums} viewMode={shelfView} config={config} onPlaySong={onPlaySong} onPlayAlbum={onPlayAlbum} onOpenAlbum={onOpenAlbum} onOpenPlaylist={onOpenPlaylist} onSelectView={onSelectView} />
      <HomeAlbumShelf title="Fresh Finds" subtitle="Recently added albums ready for a first spin." albums={visibleNewAlbums} viewMode={shelfView} config={config} onPlayAlbum={onPlayAlbum} onOpenAlbum={onOpenAlbum} onSeeAll={() => onSelectView("recentlyAdded")} />
    </div>
  );
}

function HomeListeningShelf({ history, fallbackAlbums, viewMode, config, onPlaySong, onPlayAlbum, onOpenAlbum, onOpenPlaylist, onSelectView }: {
  history: ListeningHistoryEntry[];
  fallbackAlbums: Album[];
  viewMode: HomeShelfViewMode;
  config: NavidromeConfig | null;
  onPlaySong: (song: Song) => void;
  onPlayAlbum: (album: Album) => void;
  onOpenAlbum: (album: Album) => void;
  onOpenPlaylist: (playlist: Playlist) => void;
  onSelectView: (view: View) => void;
}) {
  const items = Array.from(new Map(history.map((entry) => {
    const source = entry.source === "library" ? albumListeningSource(entry.song) : entry.source;
    const key = source === "library" ? `track:${entry.song.id}` : `${source.type}:${source.id}`;
    return [key, { source, song: entry.song }];
  })).values()).slice(0, 5);

  if (!items.length && !fallbackAlbums.length) return null;

  return (
    <section className={`home-album-shelf home-album-shelf-${viewMode}`}>
      <div className="home-shelf-heading"><div><h4>Keep It Going</h4><p>Pick up where you left off across albums and playlists.</p></div><button className="home-shelf-action" type="button" onClick={() => onSelectView("recentlyPlayedAlbums")}>See all <ChevronRight size={15} /></button></div>
      <div className="home-album-carousel"><div className={`home-album-row home-album-row-${viewMode}`} tabIndex={0} aria-label="Recently played">
        {(items.length ? items.map(({ source, song }) => {
          const playlist = source !== "library" && source.type === "playlist" ? source : null;
          const album = source !== "library" && source.type === "album" ? source : null;
          const label = playlist?.name ?? album?.name ?? song.album ?? song.title ?? "Unknown release";
          const byline = playlist ? "Playlist" : album?.artist ?? song.artist ?? "Album";
          const coverArt = playlist?.coverArt ?? album?.coverArt ?? song.coverArt;
          const open = playlist ? () => onOpenPlaylist({ id: playlist.id, name: playlist.name }) : album ? () => onOpenAlbum({ id: album.id, name: album.name, artist: album.artist ?? song.artist ?? "" }) : null;
          return <div className="home-album" key={`${label}-${song.id}`} role={open ? "button" : undefined} tabIndex={open ? 0 : undefined} onClick={open ?? undefined} onKeyDown={(event) => { if (open && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); open(); } }}>
            <PlayableCover albumId={playlist?.coverArt ? undefined : song.albumId ?? album?.id} src={config && coverArt ? buildCoverArtUrl(config, coverArt, "320") : null} label={label} className="home-album-cover" onOpen={open ?? undefined} onPlay={() => onPlaySong(song)} />
            <div className="home-album-copy"><strong>{label}</strong><small>{byline}</small></div>
          </div>;
        }) : fallbackAlbums.map((album) => <div className="home-album" key={album.id} role="button" tabIndex={0} onClick={() => onOpenAlbum(album)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onOpenAlbum(album); } }}><PlayableCover albumId={album.id} src={config ? buildCoverArtUrl(config, album.coverArt, "320") : null} label={album.name} className="home-album-cover" onOpen={() => onOpenAlbum(album)} onPlay={() => onPlayAlbum(album)} /><div className="home-album-copy"><strong>{album.name}</strong><small>{album.artist || `${album.songCount ?? 0} tracks`}</small></div></div>))}
      </div></div>
    </section>
  );
}

function HomeAlbumShelf({
  title,
  subtitle,
  albums,
  viewMode,
  config,
  onPlayAlbum,
  onOpenAlbum,
  onSeeAll,
}: {
  title: string;
  subtitle: string;
  albums: Album[];
  viewMode: HomeShelfViewMode;
  config: NavidromeConfig | null;
  onPlayAlbum: (album: Album) => void;
  onOpenAlbum?: (album: Album) => void;
  onSeeAll?: () => void;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const [scrollCue, setScrollCue] = useState({ canScrollLeft: false, canScrollRight: false });

  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;

    const updateScrollCue = () => {
      const maxScrollLeft = Math.max(0, row.scrollWidth - row.clientWidth);
      setScrollCue({
        canScrollLeft: row.scrollLeft > 1,
        canScrollRight: row.scrollLeft < maxScrollLeft - 1,
      });
    };

    updateScrollCue();
    row.addEventListener("scroll", updateScrollCue, { passive: true });
    const resizeObserver = new ResizeObserver(updateScrollCue);
    resizeObserver.observe(row);
    return () => {
      row.removeEventListener("scroll", updateScrollCue);
      resizeObserver.disconnect();
    };
  }, [albums]);

  if (!albums.length) return null;

  return (
    <section className={`home-album-shelf home-album-shelf-${viewMode}`}>
      <div className="home-shelf-heading">
        <div><h4>{title}</h4><p>{subtitle}</p></div>
        {onSeeAll ? <button className="home-shelf-action" type="button" onClick={onSeeAll}>See all <ChevronRight size={15} /></button> : null}
      </div>
      <div className="home-album-carousel">
        <div className={`home-album-row home-album-row-${viewMode}`} ref={rowRef} tabIndex={0} aria-label={`${title} albums`}>
          {albums.map((album) => (
            <div className="home-album" key={album.id} role={onOpenAlbum ? "button" : undefined} tabIndex={onOpenAlbum ? 0 : undefined} onClick={onOpenAlbum ? () => onOpenAlbum(album) : undefined} onKeyDown={(event) => { if (onOpenAlbum && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); onOpenAlbum(album); } }}>
              <PlayableCover
                albumId={album.id} src={config ? buildCoverArtUrl(config, album.coverArt, "320") : null}
                label={album.name}
                className="home-album-cover"
                onOpen={onOpenAlbum ? () => onOpenAlbum(album) : undefined}
                onPlay={() => onPlayAlbum(album)}
              />
              <div className="home-album-copy">
                <strong>{album.name}</strong>
                <small>{album.artist || `${album.songCount ?? 0} tracks`}</small>
              </div>
            </div>
          ))}
        </div>
        {scrollCue.canScrollLeft ? <ChevronLeft className="home-album-scroll-cue home-album-scroll-cue-left" size={18} aria-hidden="true" /> : null}
        {scrollCue.canScrollRight ? <ChevronRight className="home-album-scroll-cue home-album-scroll-cue-right" size={18} aria-hidden="true" /> : null}
      </div>
    </section>
  );
}

function NowPlayingView({
  config,
  albums,
  currentTrack,
  currentTrackCoverUrl,
  duration,
  onOpenAlbum,
  onOpenArtist,
}: {
  config: NavidromeConfig | null;
  albums: Album[];
  currentTrack: Song | null;
  currentTrackCoverUrl: string | null;
  duration: number;
  onOpenAlbum: (album: Album) => void;
  onOpenArtist: (artist: Artist) => void;
}) {
  const hasTrack = Boolean(currentTrack);
  const title = currentTrack?.title ?? "Your next listen starts here";
  const byline = config
      ? "Pick an album, artist, or song from your library."
      : "Connect your Navidrome server to bring your music home.";
  const albumYear = currentTrack?.albumId ? albums.find((album) => album.id === currentTrack.albumId)?.year : undefined;

  const trackDuration = duration || currentTrack?.duration;
  return (
    <div className="home-view">
      <section className={`home-now-playing-hero ${hasTrack ? "has-track" : ""}`}>
        <div className="home-now-playing-art">
          <CoverArt src={currentTrackCoverUrl} label={title} className="home-now-playing-cover" fallbackIcon={<Music2 size={42} />} />
        </div>
        <div className="home-now-playing-copy">
          <h3>{title}</h3>
          {currentTrack ? <p className="home-now-playing-meta">
            {currentTrack.artistId ? <button className="home-now-playing-meta-link" type="button" onClick={() => onOpenArtist({ id: currentTrack.artistId!, name: currentTrack.artist ?? "Unknown artist" })}>{currentTrack.artist ?? "Unknown artist"}</button> : <span>{currentTrack.artist ?? "Unknown artist"}</span>}
            {currentTrack.album ? <><span aria-hidden="true"> · </span>{currentTrack.albumId ? <button className="home-now-playing-meta-link" type="button" onClick={() => onOpenAlbum({ id: currentTrack.albumId!, name: currentTrack.album!, artist: currentTrack.artist ?? "", artistId: currentTrack.artistId, coverArt: currentTrack.coverArt })}>{currentTrack.album}</button> : <span>{currentTrack.album}</span>}</> : null}
            {albumYear ? <><span aria-hidden="true"> · </span><span>{albumYear}</span></> : null}
            {trackDuration ? <><span aria-hidden="true"> · </span><span>{formatDuration(trackDuration)}</span></> : null}
          </p> : <p>{byline}</p>}
        </div>
      </section>
    </div>
  );
}

function FavoritesView({
  favorites,
  config,
  currentTrack,
  favoriteIds,
  favoriteBusyKey,
  onToggleFavorite,
  onOpenAlbum,
  onOpenArtist,
  onPlayAlbum,
  onPlayArtist,
  onPlaySong,
  onQueueSong,
  onSongContextMenu,
}: {
  favorites: LibraryData["favorites"];
  config: NavidromeConfig | null;
  currentTrack: Song | null;
  favoriteIds: FavoriteIds;
  favoriteBusyKey: string;
  onToggleFavorite: (kind: FavoriteKind, id: string, favorite: boolean) => void;
  onOpenAlbum: (album: Album) => void;
  onOpenArtist: (artist: Artist) => void;
  onPlayAlbum: (album: Album) => void;
  onPlayArtist: (artist: Artist | ArtistDetail) => void;
  onPlaySong: (song: Song) => void;
  onQueueSong: (song: Song) => void;
  onSongContextMenu: (event: MouseEvent<HTMLElement>, song: Song, selectedSongs?: Song[]) => void;
}) {
  const totalFavorites = favorites.artists.length + favorites.albums.length + favorites.songs.length;

  if (!totalFavorites) {
    return <EmptyPanel icon={<Star size={20} />} text="No favorites yet." />;
  }

  return (
    <div className="search-results">
      <section className="search-summary">
        <div>
          <p className="eyebrow">Favorites</p>
          <h4>Starred library</h4>
        </div>
        <div className="search-counts" aria-label="Favorite counts">
          <span>{favorites.songs.length} songs</span>
          <span>{favorites.albums.length} albums</span>
          <span>{favorites.artists.length} artists</span>
        </div>
      </section>
      {favorites.artists.length ? (
        <section className="search-section">
          <div className="section-label">
            <h4>Artists</h4>
            <small>{favorites.artists.length}</small>
          </div>
          <ArtistList
            config={config}
            artists={favorites.artists}
            favoriteIds={favoriteIds}
            favoriteBusyKey={favoriteBusyKey}
            onToggleFavorite={onToggleFavorite}
            onOpenArtist={onOpenArtist}
            onPlayArtist={onPlayArtist}
            withAlphabetRail={false}
          />
        </section>
      ) : null}
      {favorites.albums.length ? (
        <section className="search-section">
          <div className="section-label">
            <h4>Albums</h4>
            <small>{favorites.albums.length}</small>
          </div>
          <AlbumList
            config={config}
            albums={favorites.albums}
            favoriteIds={favoriteIds}
            favoriteBusyKey={favoriteBusyKey}
            onToggleFavorite={onToggleFavorite}
            onOpenAlbum={onOpenAlbum}
            onPlayAlbum={onPlayAlbum}
            withAlphabetRail={false}
          />
        </section>
      ) : null}
      {favorites.songs.length ? (
        <section className="search-section">
          <div className="section-label">
            <h4>Songs</h4>
            <small>{favorites.songs.length}</small>
          </div>
          <SearchSongList
            songs={favorites.songs}
            currentTrack={currentTrack}
            favoriteIds={favoriteIds}
            favoriteBusyKey={favoriteBusyKey}
            onToggleFavorite={onToggleFavorite}
            onOpenAlbum={onOpenAlbum}
            onOpenArtist={onOpenArtist}
            onPlaySong={onPlaySong}
            onQueueSong={onQueueSong}
            onSongContextMenu={onSongContextMenu}
          />
        </section>
      ) : null}
    </div>
  );
}

function SearchResultsView({
  query,
  status,
  results,
  config,
  currentTrack,
  favoriteIds,
  favoriteBusyKey,
  onToggleFavorite,
  onOpenAlbum,
  onOpenArtist,
  onOpenPlaylist,
  onPlayAlbum,
  onPlayArtist,
  onPlaySong,
  onQueueSong,
  onSongContextMenu,
}: {
  query: string;
  status: "idle" | "searching" | "error";
  results: SearchResults;
  config: NavidromeConfig | null;
  currentTrack: Song | null;
  favoriteIds: FavoriteIds;
  favoriteBusyKey: string;
  onToggleFavorite: (kind: FavoriteKind, id: string, favorite: boolean) => void;
  onOpenAlbum: (album: Album) => void;
  onOpenArtist: (artist: Artist) => void;
  onOpenPlaylist: (playlist: Playlist) => void;
  onPlayAlbum: (album: Album) => void;
  onPlayArtist: (artist: Artist | ArtistDetail) => void;
  onPlaySong: (song: Song) => void;
  onQueueSong: (song: Song) => void;
  onSongContextMenu: (event: MouseEvent<HTMLElement>, song: Song, selectedSongs?: Song[]) => void;
}) {
  const previewLimit = 8;
  const trimmedQuery = query.trim();
  const totalResults = results.artists.length + results.albums.length + results.songs.length + results.playlists.length;
  const [resultFilter, setResultFilter] = useState<"all" | "songs" | "albums" | "artists" | "playlists">("all");
  const [expandedSections, setExpandedSections] = useState<Set<"songs" | "albums" | "artists" | "playlists">>(() => new Set());
  const normalizedQuery = trimmedQuery.toLocaleLowerCase();
  const filters = [
    ["all", "All", totalResults],
    ["songs", "Songs", results.songs.length],
    ["albums", "Albums", results.albums.length],
    ["artists", "Artists", results.artists.length],
    ["playlists", "Playlists", results.playlists.length],
  ] as const;
  const shows = (type: Exclude<typeof resultFilter, "all">) => resultFilter === "all" || resultFilter === type;
  const visible = <T,>(type: "songs" | "albums" | "artists" | "playlists", items: T[]) => expandedSections.has(type) ? items : items.slice(0, previewLimit);
  const canShowMore = <T,>(type: "songs" | "albums" | "artists" | "playlists", items: T[]) => !expandedSections.has(type) && items.length > previewLimit;
  const showMore = (type: "songs" | "albums" | "artists" | "playlists") => {
    setExpandedSections((sections) => new Set(sections).add(type));
  };
  const primaryMatch = useMemo(() => {
    const candidates = [
      ...(resultFilter === "all" || resultFilter === "artists" ? results.artists.map((item, index) => ({ type: "artist" as const, item, label: item.name, index })) : []),
      ...(resultFilter === "all" || resultFilter === "albums" ? results.albums.map((item, index) => ({ type: "album" as const, item, label: item.name, index })) : []),
      ...(resultFilter === "all" || resultFilter === "songs" ? results.songs.map((item, index) => ({ type: "song" as const, item, label: item.title, index })) : []),
      ...(resultFilter === "all" || resultFilter === "playlists" ? results.playlists.map((item, index) => ({ type: "playlist" as const, item, label: item.name, index })) : []),
    ];
    const matchRank = (label: string) => {
      const normalizedLabel = label.toLocaleLowerCase();
      if (normalizedLabel === normalizedQuery) return 0;
      if (normalizedLabel.startsWith(normalizedQuery)) return 1;
      if (normalizedLabel.includes(normalizedQuery)) return 2;
      return 3;
    };

    return candidates.sort((left, right) => matchRank(left.label) - matchRank(right.label) || left.index - right.index)[0] ?? null;
  }, [normalizedQuery, resultFilter, results]);

  useEffect(() => {
    setResultFilter("all");
    setExpandedSections(new Set());
  }, [trimmedQuery]);

  if (trimmedQuery.length < 2) {
    return <EmptyPanel icon={<Search size={20} />} text="Start typing in the top search." />;
  }

  if (status === "searching" && !totalResults) {
    return <EmptyPanel icon={<Loader2 size={20} className="spin" />} text="Searching your library..." />;
  }

  if (status === "error") {
    return <EmptyPanel icon={<AlertCircle size={20} />} text="Search could not load." />;
  }

  if (!totalResults) {
    return <EmptyPanel icon={<Search size={20} />} text="No matches found." />;
  }

  return (
    <div className="search-results">
      <section className="search-summary">
        <div>
          <p className="eyebrow">Search results</p>
          <h4>{trimmedQuery}</h4>
        </div>
        <div className="search-counts" aria-label="Filter results by type">
          {filters.map(([filter, label, count]) => (
            <button
              className={resultFilter === filter ? "active" : ""}
              type="button"
              key={filter}
              onClick={() => setResultFilter(filter)}
              aria-pressed={resultFilter === filter}
            >
              {label} {count}
            </button>
          ))}
        </div>
      </section>
      {primaryMatch ? (
        <section className="search-primary" aria-labelledby="search-primary-heading">
          <div className="search-section-heading">
            <div>
              <p className="eyebrow">Top result</p>
              <h4 id="search-primary-heading">Best match</h4>
            </div>
          </div>
          <button
            className="search-primary-card"
            type="button"
            onClick={() => {
              if (primaryMatch.type === "artist") onOpenArtist(primaryMatch.item);
              if (primaryMatch.type === "album") onOpenAlbum(primaryMatch.item);
              if (primaryMatch.type === "song") onPlaySong(primaryMatch.item);
              if (primaryMatch.type === "playlist") onOpenPlaylist(primaryMatch.item);
            }}
          >
            <CoverArt
              albumId={primaryMatch.type === "song" ? primaryMatch.item.albumId : undefined}
              src={config && primaryMatch.type !== "artist" ? buildCoverArtUrl(config, primaryMatch.item.coverArt, "160") : null}
              label={primaryMatch.label}
              className="search-primary-art"
              fallbackIcon={primaryMatch.type === "artist" ? <UserRound size={28} /> : primaryMatch.type === "playlist" ? <ListMusic size={28} /> : primaryMatch.type === "album" ? <Disc3 size={28} /> : <Music2 size={28} />}
            />
            <span className="search-primary-copy">
              <strong>{primaryMatch.label}</strong>
              <small>
                {primaryMatch.type === "artist"
                  ? `${primaryMatch.item.albumCount ?? 0} ${primaryMatch.item.albumCount === 1 ? "album" : "albums"}`
                  : primaryMatch.type === "album"
                    ? primaryMatch.item.artist || "Album"
                    : primaryMatch.type === "song"
                      ? [primaryMatch.item.artist, primaryMatch.item.album].filter(Boolean).join(" - ") || "Song"
                      : `${primaryMatch.item.songCount ?? 0} ${primaryMatch.item.songCount === 1 ? "song" : "songs"}`}
              </small>
            </span>
            <span className="search-primary-type">{primaryMatch.type === "song" ? "Play" : primaryMatch.type}</span>
            {primaryMatch.type === "song" ? <Play size={18} fill="currentColor" /> : <ChevronRight size={18} />}
          </button>
        </section>
      ) : null}
      {shows("artists") && results.artists.length ? (
        <section className="search-section">
          <div className="section-label search-section-label">
            <h4>Artists</h4>
            <small>{results.artists.length}</small>
          </div>
          <ArtistList
            config={config}
            artists={visible("artists", results.artists)}
            favoriteIds={favoriteIds}
            favoriteBusyKey={favoriteBusyKey}
            onToggleFavorite={onToggleFavorite}
            onOpenArtist={onOpenArtist}
            onPlayArtist={onPlayArtist}
            withAlphabetRail={false}
          />
          {canShowMore("artists", results.artists) ? <button className="search-see-more" type="button" onClick={() => showMore("artists")}>See more artists ({results.artists.length - previewLimit})</button> : null}
        </section>
      ) : null}
      {shows("albums") && results.albums.length ? (
        <section className="search-section">
          <div className="section-label search-section-label">
            <h4>Albums</h4>
            <small>{results.albums.length}</small>
          </div>
          <AlbumList
            config={config}
            albums={visible("albums", results.albums)}
            favoriteIds={favoriteIds}
            favoriteBusyKey={favoriteBusyKey}
            onToggleFavorite={onToggleFavorite}
            onOpenAlbum={onOpenAlbum}
            onPlayAlbum={onPlayAlbum}
            withAlphabetRail={false}
          />
          {canShowMore("albums", results.albums) ? <button className="search-see-more" type="button" onClick={() => showMore("albums")}>See more albums ({results.albums.length - previewLimit})</button> : null}
        </section>
      ) : null}
      {shows("playlists") && results.playlists.length ? (
        <section className="search-section">
          <div className="section-label search-section-label">
            <h4>Playlists</h4>
            <small>{results.playlists.length}</small>
          </div>
          <SearchPlaylistList config={config} playlists={visible("playlists", results.playlists)} onOpenPlaylist={onOpenPlaylist} />
          {canShowMore("playlists", results.playlists) ? <button className="search-see-more" type="button" onClick={() => showMore("playlists")}>See more playlists ({results.playlists.length - previewLimit})</button> : null}
        </section>
      ) : null}
      {shows("songs") && results.songs.length ? (
        <section className="search-section">
          <div className="section-label search-section-label">
            <h4>Songs</h4>
            <small>{results.songs.length}</small>
          </div>
          <SearchSongList
            songs={visible("songs", results.songs)}
            currentTrack={currentTrack}
            favoriteIds={favoriteIds}
            favoriteBusyKey={favoriteBusyKey}
            onToggleFavorite={onToggleFavorite}
            onOpenAlbum={onOpenAlbum}
            onOpenArtist={onOpenArtist}
            onPlaySong={onPlaySong}
            onQueueSong={onQueueSong}
            onSongContextMenu={onSongContextMenu}
            preserveResultOrder
          />
          {canShowMore("songs", results.songs) ? <button className="search-see-more" type="button" onClick={() => showMore("songs")}>See more songs ({results.songs.length - previewLimit})</button> : null}
        </section>
      ) : null}
    </div>
  );
}

function SearchPlaylistList({
  config,
  playlists,
  onOpenPlaylist,
}: {
  config: NavidromeConfig | null;
  playlists: Playlist[];
  onOpenPlaylist: (playlist: Playlist) => void;
}) {
  return (
    <div className="search-playlist-list">
      {playlists.map((playlist) => (
        <button
          className="search-playlist-row"
          type="button"
          key={playlist.id}
          data-context-kind="playlist"
          data-context-id={playlist.id}
          onClick={() => onOpenPlaylist(playlist)}
        >
          <CoverArt
            src={config ? buildCoverArtUrl(config, playlist.coverArt, "160") : null}
            label={playlist.name}
            className="search-playlist-cover"
            fallbackIcon={<ListMusic size={18} />}
          />
          <span>
            <strong>{playlist.name}</strong>
            <small>
              {[playlist.songCount ? `${playlist.songCount} songs` : "Playlist", playlist.duration ? formatDuration(playlist.duration) : null]
                .filter(Boolean)
                .join(" - ")}
            </small>
          </span>
          <ChevronRight size={15} />
        </button>
      ))}
    </div>
  );
}

function SearchSongList({
  songs,
  currentTrack,
  favoriteIds,
  favoriteBusyKey,
  onToggleFavorite,
  onOpenAlbum,
  onOpenArtist,
  onPlaySong,
  onQueueSong,
  onSongContextMenu,
  preserveResultOrder = false,
}: {
  songs: Song[];
  currentTrack: Song | null;
  favoriteIds: FavoriteIds;
  favoriteBusyKey: string;
  onToggleFavorite: (kind: FavoriteKind, id: string, favorite: boolean) => void;
  onOpenAlbum: (album: Album) => void;
  onOpenArtist: (artist: Artist) => void;
  onPlaySong: (song: Song) => void;
  onQueueSong: (song: Song) => void;
  onSongContextMenu: (event: MouseEvent<HTMLElement>, song: Song, selectedSongs?: Song[]) => void;
  preserveResultOrder?: boolean;
}) {
  const { isSelected, selectTrack, selectedSongs, handleKeyDown, listRef } = useTrackSelection(songs);
  const [sortKey, setSortKey] = useState<SongSortKey | null>(preserveResultOrder ? null : "title");
  const [sortDirection, setSortDirection] = useState<SongSortDirection>("asc");
  const [scrollElement, setScrollElement] = useState<HTMLElement | null>(null);
  const sortedSongs = useMemo(() => sortKey ? sortSongs(songs, sortKey, sortDirection) : songs, [songs, sortKey, sortDirection]);
  const songIndexes = useMemo(() => new Map(songs.map((song, index) => [song.id, index])), [songs]);
  const virtualizer = useVirtualizer({
    count: sortedSongs.length,
    getScrollElement: () => scrollElement,
    estimateSize: () => 35,
    overscan: 12,
    getItemKey: (index) => sortedSongs[index]?.id ?? index,
  });
  const virtualItems = virtualizer.getVirtualItems();
  const setSongListRef = useCallback((element: HTMLDivElement | null) => {
    listRef.current = element;
    setScrollElement(element?.closest<HTMLElement>(".library-browser-content, .browser-panel") ?? null);
  }, [listRef]);

  return (
    <div className="track-list song-browser-list" ref={setSongListRef} tabIndex={0} onKeyDown={handleKeyDown} role="list" aria-label="Songs">
      <SongListHeader showTrackNumber={false} sortKey={sortKey ?? undefined} sortDirection={sortDirection} onSort={(key) => {
        setSortDirection((direction) => key === sortKey ? (direction === "asc" ? "desc" : "asc") : "asc");
        setSortKey(key);
      }} />
      <div className="virtual-song-list" style={{ height: `${virtualizer.getTotalSize()}px` }} aria-setsize={sortedSongs.length}>
        {virtualItems.map((virtualItem) => {
          const song = sortedSongs[virtualItem.index];
          const index = songIndexes.get(song.id);
          if (index == null) return null;

          return (
            <div
              className={`track-row song-browser-row ${virtualItem.index % 2 ? "alternating" : ""} ${currentTrack?.id === song.id ? "active" : ""} ${isSelected(index) ? "selected" : ""}`}
              key={virtualItem.key}
              ref={virtualizer.measureElement}
              style={{ transform: `translateY(${virtualItem.start}px)` }}
              data-index={virtualItem.index}
              role="listitem"
              aria-posinset={virtualItem.index + 1}
              onContextMenu={(event) => onSongContextMenu(event, song, selectedSongs)}
              onClick={(event) => selectTrack(event, index)}
            >
              <button
                className="track-play"
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  onPlaySong(song);
                }}
                aria-label={`Play ${song.title}`}
              >
                <Play size={15} strokeWidth={1.6} />
              </button>
              <button className="track-name" type="button" aria-label={`Select ${song.title}`}>{song.title}</button>
              <ArtistNameLink song={song} onOpenArtist={onOpenArtist} />
              <AlbumNameLink song={song} onOpenAlbum={onOpenAlbum} />
              <span className="track-duration">{formatDuration(song.duration)}</span>
              <FavoriteButton
                active={favoriteIds.songs.has(song.id)}
                busy={favoriteBusyKey === `song:${song.id}`}
                label={song.title}
                onToggle={(favorite) => onToggleFavorite("song", song.id, favorite)}
              />
              <button
                className="track-queue"
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  onQueueSong(song);
                }}
                aria-label={`Queue ${song.title}`}
              >
                <Plus size={14} />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ArtistNameLink({ song, onOpenArtist }: { song: Song; onOpenArtist: (artist: Artist) => void }) {
  const label = song.artist || "Unknown artist";

  if (!song.artistId) {
    return <span className="track-artist">{label}</span>;
  }

  return (
    <button
      className="track-artist artist-name-link"
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onOpenArtist({ id: song.artistId!, name: label });
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      aria-label={`Open ${label}`}
    >
      {label}
    </button>
  );
}

function AlbumNameLink({ song, onOpenAlbum }: { song: Song; onOpenAlbum: (album: Album) => void }) {
  const label = song.album || "Unknown album";

  if (!song.albumId) return <span className="track-album">{label}</span>;

  return (
    <button
      className="track-album artist-name-link"
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onOpenAlbum({ id: song.albumId!, name: label, artist: song.artist ?? "", artistId: song.artistId, coverArt: song.coverArt });
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      aria-label={`Open ${label}`}
    >
      {label}
    </button>
  );
}

function SongListHeader({
  showAlbum = true,
  showPlayColumn = true,
  showTrackNumber = true,
  showQueueColumn = true,
  sortKey,
  sortDirection,
  onSort,
}: {
  showAlbum?: boolean;
  showPlayColumn?: boolean;
  showTrackNumber?: boolean;
  showQueueColumn?: boolean;
  sortKey?: SongSortKey;
  sortDirection?: SongSortDirection;
  onSort?: (key: SongSortKey) => void;
}) {
  const label = (key: SongSortKey, text: string) => `${text}${sortKey === key ? `, sorted ${sortDirection === "asc" ? "ascending" : "descending"}` : ""}`;
  const column = (key: SongSortKey, text: string) => onSort ? (
    <button type="button" onClick={() => onSort(key)} aria-label={label(key, `Sort by ${text.toLocaleLowerCase()}`)}>{text}</button>
  ) : <span>{text}</span>;

  return (
    <div className="song-list-header" aria-label="Sort songs">
      {showPlayColumn ? <span aria-hidden="true" /> : null}
      {showTrackNumber ? <span aria-hidden="true" /> : null}
      {column("title", "Title")}
      {column("artist", "Artist")}
      {showAlbum ? column("album", "Album") : null}
      {column("duration", "Length")}
      <span aria-hidden="true" />
      {showQueueColumn ? <span aria-hidden="true" /> : null}
    </div>
  );
}

function AlphabetRail({ letters, prefix }: { letters: string[]; prefix: string }) {
  const available = new Set(letters);

  function jumpToLetter(letter: string) {
    const target = document.getElementById(alphaSectionId(prefix, letter));
    const browserPanel = target?.closest<HTMLElement>(".library-browser-content, .browser-panel");

    if (target && browserPanel) scrollElementWithin(browserPanel, target);
  }

  return (
    <div className="alphabet-rail" aria-label="Alphabet jump">
      {ALPHABET.map((letter) => (
        <button
          type="button"
          key={letter}
          disabled={!available.has(letter)}
          onClick={() => jumpToLetter(letter)}
          aria-label={`Jump to ${letter}`}
        >
          {letter}
        </button>
      ))}
    </div>
  );
}

function ListeningHistoryView({
  history,
  onPlaySong,
  onClear,
  onOpenAlbum,
  onOpenArtist,
}: {
  history: ListeningHistoryEntry[];
  onPlaySong: (song: Song) => void;
  onClear: () => void;
  onOpenAlbum: (album: Album) => void;
  onOpenArtist: (artist: Artist) => void;
}) {
  const { isSelected, selectTrack, handleKeyDown, listRef } = useTrackSelection(history.map((entry) => entry.song));

  if (!history.length) {
    return <EmptyPanel icon={<History size={20} />} text="Play a song for a little while and it will appear here. Your history stays on this device." />;
  }

  return (
    <div className="listening-history">
      <div className="listening-history-actions">
        <button className="secondary-button compact-button" type="button" onClick={onClear}>
          <Trash2 size={15} />
          Clear history
        </button>
      </div>
      <div className="listening-history-list" ref={listRef} tabIndex={0} onKeyDown={handleKeyDown} aria-label="Recently played songs">
        {history.map((entry, index) => (
          <div
            className={`track-row history-track-row ${isSelected(index) ? "selected" : ""}`}
            key={entry.id}
            onClick={(event) => selectTrack(event, index)}
            onDoubleClick={() => onPlaySong(entry.song)}
          >
            <button
              className="track-play"
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onPlaySong(entry.song);
              }}
              aria-label={`Play ${entry.song.title}`}
            >
              <Play size={15} strokeWidth={1.6} />
            </button>
            <button className="track-name history-track-name" type="button" aria-label={`Select ${entry.song.title}`}>
              <strong>{entry.song.title}</strong>
            </button>
            {entry.song.artistId ? <button className="history-track-artist artist-name-link" type="button" onClick={(event) => { event.stopPropagation(); onOpenArtist({ id: entry.song.artistId!, name: entry.song.artist ?? "Unknown artist" }); }}>{entry.song.artist || "Unknown artist"}</button> : <span className="history-track-artist">{entry.song.artist || "Unknown artist"}</span>}
            {entry.song.albumId ? <button className="history-track-album artist-name-link" type="button" onClick={(event) => { event.stopPropagation(); onOpenAlbum({ id: entry.song.albumId!, name: entry.song.album ?? "Unknown album", artist: entry.song.artist ?? "", artistId: entry.song.artistId, coverArt: entry.song.coverArt }); }}>{entry.song.album || "Unknown album"}</button> : <span className="history-track-album">{entry.song.album || "Unknown album"}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}

function useTrackSelection(songs: Song[]) {
  const [selectedSongIds, setSelectedSongIds] = useState<Set<string>>(() => new Set());
  const [selectionAnchorId, setSelectionAnchorId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const selectAllTracks = () => {
    setSelectedSongIds(new Set(songs.map((song) => song.id)));
    setSelectionAnchorId(songs[0]?.id ?? null);
  };

  useEffect(() => {
    const availableIds = new Set(songs.map((song) => song.id));
    setSelectedSongIds((current) => {
      const next = new Set([...current].filter((id) => availableIds.has(id)));
      return next.size === current.size ? current : next;
    });
    setSelectionAnchorId((current) => current && !availableIds.has(current) ? null : current);
  }, [songs]);

  useEffect(() => {
    function handleSelectAllTracks(event: Event) {
      if ((event as CustomEvent<HTMLElement>).detail === listRef.current) selectAllTracks();
    }

    window.addEventListener("prism:select-all-tracks", handleSelectAllTracks);
    return () => window.removeEventListener("prism:select-all-tracks", handleSelectAllTracks);
  });

  const selectTrack = (event: MouseEvent<HTMLElement>, index: number) => {
    const song = songs[index];
    if (!song) return;

    const selectionAnchor = selectionAnchorId ? songs.findIndex((candidate) => candidate.id === selectionAnchorId) : -1;
    if (event.shiftKey && selectionAnchor >= 0) {
      const rangeStart = Math.min(selectionAnchor, index);
      const rangeEnd = Math.max(selectionAnchor, index);
      setSelectedSongIds(new Set(songs.slice(rangeStart, rangeEnd + 1).map((candidate) => candidate.id)));
      return;
    }

    if (event.metaKey || event.ctrlKey) {
      setSelectedSongIds((current) => {
        const next = new Set(current);
        if (next.has(song.id)) next.delete(song.id);
        else next.add(song.id);
        return next;
      });
      setSelectionAnchorId(song.id);
      return;
    }

    setSelectedSongIds(new Set([song.id]));
    setSelectionAnchorId(song.id);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a") {
      event.preventDefault();
      selectAllTracks();
    }
  };

  return {
    isSelected: (index: number) => Boolean(songs[index] && selectedSongIds.has(songs[index].id)),
    selectedSongs: songs.filter((song) => selectedSongIds.has(song.id)),
    selectTrack,
    handleKeyDown,
    listRef,
  };
}

function AlbumBrowser({
  viewMode,
  config,
  albums,
  favoriteIds,
  favoriteBusyKey,
  onToggleFavorite,
  onOpenAlbum,
  onPlayAlbum,
  withAlphabetRail = true,
  emptyText,
}: {
  viewMode: AlbumViewMode;
  config: NavidromeConfig | null;
  albums: Album[];
  favoriteIds: FavoriteIds;
  favoriteBusyKey: string;
  onToggleFavorite: (kind: FavoriteKind, id: string, favorite: boolean) => void;
  onOpenAlbum: (album: Album) => void;
  onPlayAlbum: (album: Album) => void;
  withAlphabetRail?: boolean;
  emptyText?: string;
}) {
  if (viewMode === "list") {
    return (
      <AlbumList
        config={config}
        albums={albums}
        favoriteIds={favoriteIds}
        favoriteBusyKey={favoriteBusyKey}
        onToggleFavorite={onToggleFavorite}
        onOpenAlbum={onOpenAlbum}
        onPlayAlbum={onPlayAlbum}
        withAlphabetRail={withAlphabetRail}
        emptyText={emptyText}
      />
    );
  }

  return (
    <AlbumGrid
      config={config}
      albums={albums}
      favoriteIds={favoriteIds}
      favoriteBusyKey={favoriteBusyKey}
      onToggleFavorite={onToggleFavorite}
      onOpenAlbum={onOpenAlbum}
      onPlayAlbum={onPlayAlbum}
      withAlphabetRail={withAlphabetRail}
      emptyText={emptyText}
    />
  );
}

function AlbumGrid({
  config,
  albums,
  favoriteIds,
  favoriteBusyKey,
  onToggleFavorite,
  onOpenAlbum,
  onPlayAlbum,
  withAlphabetRail = true,
  emptyText = "No albums loaded yet.",
}: {
  config: NavidromeConfig | null;
  albums: Album[];
  favoriteIds: FavoriteIds;
  favoriteBusyKey: string;
  onToggleFavorite: (kind: FavoriteKind, id: string, favorite: boolean) => void;
  onOpenAlbum: (album: Album) => void;
  onPlayAlbum: (album: Album) => void;
  withAlphabetRail?: boolean;
  emptyText?: string;
}) {
  if (!albums.length) {
    return <EmptyPanel icon={<Disc3 size={20} />} text={emptyText} />;
  }

  const groups = groupByAlpha(albums, (album) => album.name);

  if (!withAlphabetRail) {
    return (
      <div className="album-grid">
        {albums.map((album) => {
          const coverUrl = config ? buildCoverArtUrl(config, album.coverArt, "360") : null;

          return (
            <div className="album-tile" key={album.id} data-context-kind="album" data-context-id={album.id}>
              <PlayableCover
                src={coverUrl}
                label={album.name}
                className="album-cover"
                onOpen={() => onOpenAlbum(album)}
                onPlay={() => onPlayAlbum(album)}
              />
              <button className="album-title-button" type="button" onClick={() => onOpenAlbum(album)}>
                {album.name}
              </button>
              <div className="tile-meta-row">
                <small>{album.artist || `${album.songCount ?? 0} tracks`}</small>
                <FavoriteButton
                  active={favoriteIds.albums.has(album.id)}
                  busy={favoriteBusyKey === `album:${album.id}`}
                  label={album.name}
                  onToggle={(favorite) => onToggleFavorite("album", album.id, favorite)}
                />
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="alpha-layout">
      <div className="alpha-sections">
        {groups.map((group) => (
          <section className="alpha-section" id={alphaSectionId("albums-art", group.letter)} key={group.letter}>
            <p className="alpha-heading">{group.letter}</p>
            <div className="album-grid">
              {group.items.map((album) => {
                const coverUrl = config ? buildCoverArtUrl(config, album.coverArt, "360") : null;

                return (
                  <div className="album-tile" key={album.id} data-context-kind="album" data-context-id={album.id}>
                    <PlayableCover
                      src={coverUrl}
                      label={album.name}
                      className="album-cover"
                      onOpen={() => onOpenAlbum(album)}
                      onPlay={() => onPlayAlbum(album)}
                    />
                    <button className="album-title-button" type="button" onClick={() => onOpenAlbum(album)}>
                      {album.name}
                    </button>
                    <div className="tile-meta-row">
                      <small>{album.artist || `${album.songCount ?? 0} tracks`}</small>
                      <FavoriteButton
                        active={favoriteIds.albums.has(album.id)}
                        busy={favoriteBusyKey === `album:${album.id}`}
                        label={album.name}
                        onToggle={(favorite) => onToggleFavorite("album", album.id, favorite)}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
      <AlphabetRail letters={groups.map((group) => group.letter)} prefix="albums-art" />
    </div>
  );
}

function AlbumList({
  config,
  albums,
  favoriteIds,
  favoriteBusyKey,
  onToggleFavorite,
  onOpenAlbum,
  onPlayAlbum,
  withAlphabetRail = true,
  emptyText = "No albums loaded yet.",
}: {
  config: NavidromeConfig | null;
  albums: Album[];
  favoriteIds: FavoriteIds;
  favoriteBusyKey: string;
  onToggleFavorite: (kind: FavoriteKind, id: string, favorite: boolean) => void;
  onOpenAlbum: (album: Album) => void;
  onPlayAlbum: (album: Album) => void;
  withAlphabetRail?: boolean;
  emptyText?: string;
}) {
  if (!albums.length) {
    return <EmptyPanel icon={<Disc3 size={20} />} text={emptyText} />;
  }

  const groups = groupByAlpha(albums, (album) => album.name);

  if (!withAlphabetRail) {
    return (
      <div className="album-list">
        {albums.map((album) => {
          const coverUrl = config ? buildCoverArtUrl(config, album.coverArt, "160") : null;
          const detailParts = [album.artist, album.year, album.songCount ? `${album.songCount} tracks` : null].filter(Boolean);

          return (
            <div className="album-list-row" key={album.id} data-context-kind="album" data-context-id={album.id}>
              <button className="album-list-main" type="button" onClick={() => onOpenAlbum(album)}>
                <CoverArt src={coverUrl} label={album.name} className="album-list-cover" />
                <span>
                  <strong>{album.name}</strong>
                  <small>{detailParts.join(" - ") || "Album"}</small>
                </span>
              </button>
              <button className="track-play" type="button" onClick={() => onPlayAlbum(album)} aria-label={`Play ${album.name}`}>
                <Play size={15} strokeWidth={1.6} />
              </button>
              <FavoriteButton
                active={favoriteIds.albums.has(album.id)}
                busy={favoriteBusyKey === `album:${album.id}`}
                label={album.name}
                onToggle={(favorite) => onToggleFavorite("album", album.id, favorite)}
              />
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="alpha-layout">
      <div className="alpha-sections">
        {groups.map((group) => (
          <section className="alpha-section" id={alphaSectionId("albums-list", group.letter)} key={group.letter}>
            <p className="alpha-heading">{group.letter}</p>
            <div className="album-list">
              {group.items.map((album) => {
                const coverUrl = config ? buildCoverArtUrl(config, album.coverArt, "160") : null;
                const detailParts = [album.artist, album.year, album.songCount ? `${album.songCount} tracks` : null].filter(Boolean);

                return (
                  <div className="album-list-row" key={album.id} data-context-kind="album" data-context-id={album.id}>
                    <button className="album-list-main" type="button" onClick={() => onOpenAlbum(album)}>
                      <CoverArt src={coverUrl} label={album.name} className="album-list-cover" />
                      <span>
                        <strong>{album.name}</strong>
                        <small>{detailParts.join(" - ") || "Album"}</small>
                      </span>
                    </button>
                    <button className="track-play" type="button" onClick={() => onPlayAlbum(album)} aria-label={`Play ${album.name}`}>
                      <Play size={15} strokeWidth={1.6} />
                    </button>
                    <FavoriteButton
                      active={favoriteIds.albums.has(album.id)}
                      busy={favoriteBusyKey === `album:${album.id}`}
                      label={album.name}
                      onToggle={(favorite) => onToggleFavorite("album", album.id, favorite)}
                    />
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
      <AlphabetRail letters={groups.map((group) => group.letter)} prefix="albums-list" />
    </div>
  );
}

function PlayableCover({
  src,
  albumId,
  fallbackSrc,
  label,
  className,
  rounded = false,
  disabled = false,
  fallbackIcon,
  onSourceError,
  rejectArtistPlaceholder = false,
  onOpen,
  onPlay,
}: {
  src: string | null;
  albumId?: string;
  fallbackSrc?: string | null;
  label: string;
  className: string;
  rounded?: boolean;
  disabled?: boolean;
  fallbackIcon?: ReactNode;
  onSourceError?: (url: string) => void;
  rejectArtistPlaceholder?: boolean;
  onOpen?: () => void;
  onPlay: () => void;
}) {
  const cover = <CoverArt albumId={albumId} src={src} fallbackSrc={fallbackSrc} label={label} className={className} fallbackIcon={fallbackIcon} onSourceError={onSourceError} rejectArtistPlaceholder={rejectArtistPlaceholder} />;

  return (
    <div className={`playable-cover ${rounded ? "round" : ""}`}>
      {onOpen ? (
        <button className="cover-open-button" type="button" onClick={(event) => { event.stopPropagation(); onOpen(); }} aria-label={`Open ${label}`}>
          {cover}
        </button>
      ) : (
        cover
      )}
      <button className="cover-play-button" type="button" onClick={(event) => { event.stopPropagation(); onPlay(); }} disabled={disabled} aria-label={`Play ${label}`}>
        <Play size={18} fill="currentColor" />
      </button>
    </div>
  );
}

function CoverArt({
  src,
  albumId,
  fallbackSrc,
  label,
  className,
  fallbackIcon = <Disc3 size={28} />,
  onSourceError,
  rejectArtistPlaceholder = false,
}: {
  src: string | null;
  albumId?: string;
  fallbackSrc?: string | null;
  label: string;
  className: string;
  fallbackIcon?: ReactNode;
  onSourceError?: (url: string) => void;
  rejectArtistPlaceholder?: boolean;
}) {
  const artwork = useContext(AlbumArtworkContext);
  const albumCover = useAlbumArtwork(artwork.config, albumId, artwork.albums, artwork.ready);
  if (albumId) src = artwork.config ? buildCoverArtUrl(artwork.config, albumCover) : null;
  const [failedSources, setFailedSources] = useState<string[]>([]);
  const imageSrc = [src, fallbackSrc].find((url) => url && !failedSources.includes(url)
    && (!rejectArtistPlaceholder || !isKnownArtistPlaceholderUrl(url)));
  const currentSource = useRef<string | null>(null);
  const errorHandler = useRef(onSourceError);
  currentSource.current = imageSrc ?? null;
  errorHandler.current = onSourceError;
  useEffect(() => () => { currentSource.current = null; }, []);

  function rejectSource(url: string) {
    if (currentSource.current !== url) return;
    setFailedSources((current) => current.includes(url) ? current : [...current, url]);
    errorHandler.current?.(url);
  }

  useEffect(() => {
    setFailedSources([]);
  }, [src, fallbackSrc]);

  if (!imageSrc) {
    return (
      <div className={`${className} cover-fallback`} aria-hidden="true">
        {fallbackIcon}
      </div>
    );
  }

  return <img className={className} src={imageSrc} alt={`${label} cover`} loading="lazy" onError={() => rejectSource(imageSrc)} onLoad={async (event) => {
    const image = event.currentTarget;
    if (rejectArtistPlaceholder && image.naturalWidth === 300 && image.naturalHeight === 300
      && await isNavidromeArtistPlaceholder(imageSrc)) rejectSource(imageSrc);
  }} />;
}

function ArtistInitials({ name }: { name: string }) {
  const { initials, hue } = artistPlaceholder(name);
  return <span className="artist-initials" style={{ "--artist-hue": hue, "--initials-scale": Math.min(1, 2.6 / Array.from(initials).length) } as CSSProperties}>{initials}</span>;
}

const emptyArtistImageCache: ArtistImageCache = {};
const ignoreArtistImage = () => undefined;

function useArtistImageUrls(
  config: NavidromeConfig | null,
  artists: Artist[],
  cachedImages: ArtistImageCache,
  onImageResolved: (artistId: string, entry: ArtistImageEntry) => void,
) {
  const queryClient = useQueryClient();
  const containerRef = useRef<HTMLDivElement>(null);
  const cacheRef = useRef(cachedImages);
  cacheRef.current = cachedImages;
  const resolvedRef = useRef<ArtistImageCache>({});
  const forceRefreshRef = useRef(new Set<string>());
  const visibleIdsRef = useRef(new Set<string>());
  const refreshRef = useRef<() => void>(() => undefined);
  const [imageUrls, setImageUrls] = useState<Record<string, string | null>>({});

  useEffect(() => {
    resolvedRef.current = {};
    forceRefreshRef.current.clear();
    setImageUrls({});
  }, [config?.serverUrl, config?.username]);

  useEffect(() => {
    setImageUrls((current) => ({ ...current, ...Object.fromEntries(
      Object.entries(cachedImages).map(([id, entry]) => [id, entry.url]),
    ) }));
  }, [cachedImages]);

  useEffect(() => {
    const visible = new Set<string>();
    visibleIdsRef.current = visible;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.contextId!;
        if (entry.isIntersecting) visible.add(id);
        else visible.delete(id);
      }
      refreshRef.current();
    }, { rootMargin: "160px" });
    containerRef.current?.querySelectorAll('[data-context-kind="artist"][data-context-id]').forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, [artists]);

  useEffect(() => {
    if (!config) return;
    let cancelled = false;
    let running = false;
    let refreshAgain = false;
    const currentConfig = config;

    async function refreshVisible() {
      if (cancelled || document.visibilityState === "hidden") return;
      if (running) { refreshAgain = true; return; }
      running = true;
      refreshAgain = false;
      const visible = artists.filter((artist) => visibleIdsRef.current.has(artist.id));
      let nextIndex = 0;
      async function loadNext() {
        while (!cancelled && nextIndex < visible.length) {
          const artist = visible[nextIndex++];
          if (!visibleIdsRef.current.has(artist.id)) continue;
          const previous = resolvedRef.current[artist.id] ?? cacheRef.current[artist.id];
          const force = forceRefreshRef.current.delete(artist.id);
          if (!force && !artistImageNeedsRefresh(previous, Date.now())) continue;
          let url = previous?.url ?? null;
          try {
            const info = await queryClient.fetchQuery({
              queryKey: navidromeKeys.artistInfo(currentConfig, artist.id),
              queryFn: () => navidromeClient.artistInfo(currentConfig, artist.id),
              staleTime: force ? 0 : ARTIST_IMAGE_REFRESH_MS,
              retry: false,
            });
            url = getArtistImageUrl(info);
          } catch { /* Retain cached art and cool down failed metadata requests too. */ }
          if (cancelled) return;
          const now = Date.now();
          const lastErrorCheck = resolvedRef.current[artist.id]?.errorCheckedAt ?? previous?.errorCheckedAt;
          // A regular refresh of an already failed URL also satisfies its recheck
          // cooldown, including after navigating away or restarting the app.
          const errorCheckedAt = lastErrorCheck != null && url === previous?.url ? now : lastErrorCheck;
          const entry = { url, checkedAt: now, errorCheckedAt };
          resolvedRef.current[artist.id] = entry;
          setImageUrls((current) => ({ ...current, [artist.id]: url }));
          onImageResolved(artist.id, entry);
        }
      }
      await Promise.all(Array.from({ length: Math.min(4, visible.length) }, loadNext));
      running = false;
      if (refreshAgain && !cancelled) void refreshVisible();
    }
    refreshRef.current = () => void refreshVisible();
    void refreshVisible();
    const interval = window.setInterval(() => void refreshVisible(), 60_000);
    document.addEventListener("visibilitychange", refreshRef.current);
    const refresh = refreshRef.current;
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [artists, config, onImageResolved, queryClient]);

  function onImageError(artistId: string, failedUrl: string) {
    if (!config || failedUrl !== imageUrls[artistId]) return;
    const now = Date.now();
    const previous = resolvedRef.current[artistId] ?? cacheRef.current[artistId];
    if (!canRecheckFailedArtistImage(previous?.errorCheckedAt, now)) return;
    const entry = { url: failedUrl, checkedAt: previous?.checkedAt ?? 0, errorCheckedAt: now };
    resolvedRef.current[artistId] = entry;
    onImageResolved(artistId, entry);
    forceRefreshRef.current.add(artistId);
    refreshRef.current();
  }

  return { imageUrls, containerRef, onImageError };
}

function ArtistBrowser({
  viewMode,
  config,
  artists,
  artistImageCache,
  onArtistImageResolved,
  favoriteIds,
  favoriteBusyKey,
  onToggleFavorite,
  onOpenArtist,
  onPlayArtist,
}: {
  viewMode: ArtistViewMode;
  config: NavidromeConfig | null;
  artists: Artist[];
  artistImageCache: ArtistImageCache;
  onArtistImageResolved: (artistId: string, entry: ArtistImageEntry) => void;
  favoriteIds: FavoriteIds;
  favoriteBusyKey: string;
  onToggleFavorite: (kind: FavoriteKind, id: string, favorite: boolean) => void;
  onOpenArtist: (artist: Artist) => void;
  onPlayArtist: (artist: Artist) => void;
}) {
  if (viewMode === "art") {
    return (
      <ArtistGrid
        config={config}
        artists={artists}
        artistImageCache={artistImageCache}
        onArtistImageResolved={onArtistImageResolved}
        favoriteIds={favoriteIds}
        favoriteBusyKey={favoriteBusyKey}
        onToggleFavorite={onToggleFavorite}
        onOpenArtist={onOpenArtist}
        onPlayArtist={onPlayArtist}
      />
    );
  }

  return (
    <ArtistList
      config={config}
      artists={artists}
      artistImageCache={artistImageCache}
      onArtistImageResolved={onArtistImageResolved}
      favoriteIds={favoriteIds}
      favoriteBusyKey={favoriteBusyKey}
      onToggleFavorite={onToggleFavorite}
      onOpenArtist={onOpenArtist}
      onPlayArtist={onPlayArtist}
    />
  );
}

function ArtistGrid({
  config,
  artists,
  artistImageCache,
  onArtistImageResolved,
  favoriteIds,
  favoriteBusyKey,
  onToggleFavorite,
  onOpenArtist,
  onPlayArtist,
}: {
  config: NavidromeConfig | null;
  artists: Artist[];
  artistImageCache: ArtistImageCache;
  onArtistImageResolved: (artistId: string, entry: ArtistImageEntry) => void;
  favoriteIds: FavoriteIds;
  favoriteBusyKey: string;
  onToggleFavorite: (kind: FavoriteKind, id: string, favorite: boolean) => void;
  onOpenArtist: (artist: Artist) => void;
  onPlayArtist: (artist: Artist) => void;
}) {
  const { imageUrls: artistImageUrls, containerRef, onImageError } = useArtistImageUrls(config, artists, artistImageCache, onArtistImageResolved);

  if (!artists.length) {
    return <EmptyPanel icon={<UserRound size={20} />} text="No artists loaded yet." />;
  }

  const groups = groupByAlpha(artists, (artist) => artist.name);

  return (
    <div className="alpha-layout" ref={containerRef}>
      <div className="alpha-sections">
        {groups.map((group) => (
          <section className="alpha-section" id={alphaSectionId("artists-art", group.letter)} key={group.letter}>
            <p className="alpha-heading">{group.letter}</p>
            <div className="artist-grid">
              {group.items.map((artist) => {
                const coverUrl = artistImageUrls[artist.id] ?? null;
                const albumCount = artist.albumCount ?? 0;

                return (
                  <div className="artist-tile" key={artist.id} data-context-kind="artist" data-context-id={artist.id}>
                    <PlayableCover
                      src={coverUrl}
                      label={artist.name}
                      className="artist-grid-cover"
                      rejectArtistPlaceholder
                      onSourceError={(url) => onImageError(artist.id, url)}
                      fallbackSrc={config ? buildCoverArtUrl(config, artist.coverArt) : null}
                      fallbackIcon={<ArtistInitials name={artist.name} />}
                      onOpen={() => onOpenArtist(artist)}
                      onPlay={() => onPlayArtist(artist)}
                    />
                    <button className="album-title-button" type="button" onClick={() => onOpenArtist(artist)}>
                      {artist.name}
                    </button>
                    <div className="tile-meta-row">
                      <small>{albumCount} {albumCount === 1 ? "album" : "albums"}</small>
                      <FavoriteButton
                        active={favoriteIds.artists.has(artist.id)}
                        busy={favoriteBusyKey === `artist:${artist.id}`}
                        label={artist.name}
                        onToggle={(favorite) => onToggleFavorite("artist", artist.id, favorite)}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
      <AlphabetRail letters={groups.map((group) => group.letter)} prefix="artists-art" />
    </div>
  );
}

function ArtistList({
  config,
  artists,
  artistImageCache,
  onArtistImageResolved,
  favoriteIds,
  favoriteBusyKey,
  onToggleFavorite,
  onOpenArtist,
  onPlayArtist,
  withAlphabetRail = true,
}: {
  config: NavidromeConfig | null;
  artists: Artist[];
  artistImageCache?: ArtistImageCache;
  onArtistImageResolved?: (artistId: string, entry: ArtistImageEntry) => void;
  favoriteIds: FavoriteIds;
  favoriteBusyKey: string;
  onToggleFavorite: (kind: FavoriteKind, id: string, favorite: boolean) => void;
  onOpenArtist: (artist: Artist) => void;
  onPlayArtist: (artist: Artist) => void;
  withAlphabetRail?: boolean;
}) {
  const { imageUrls: artistImageUrls, containerRef, onImageError } = useArtistImageUrls(config, artists, artistImageCache ?? emptyArtistImageCache, onArtistImageResolved ?? ignoreArtistImage);

  if (!artists.length) {
    return <EmptyPanel icon={<UserRound size={20} />} text="No artists loaded yet." />;
  }

  function artistMain(artist: Artist) {
    const coverUrl = artistImageUrls[artist.id] ?? null;
    const albumCount = artist.albumCount ?? 0;

    return (
      <button className="artist-main" type="button" onClick={() => onOpenArtist(artist)}>
        <CoverArt src={coverUrl} fallbackSrc={config ? buildCoverArtUrl(config, artist.coverArt) : null} label={artist.name} className="artist-list-cover" rejectArtistPlaceholder onSourceError={(url) => onImageError(artist.id, url)} fallbackIcon={<ArtistInitials name={artist.name} />} />
        <span>{artist.name}</span>
        <small>{albumCount} {albumCount === 1 ? "album" : "albums"}</small>
      </button>
    );
  }

  if (!withAlphabetRail) {
    return (
      <div className="artist-list" ref={containerRef}>
        {artists.map((artist) => (
          <div className="artist-row" key={artist.id} data-context-kind="artist" data-context-id={artist.id}>
            {artistMain(artist)}
            <button className="track-play" type="button" onClick={() => onPlayArtist(artist)} aria-label={`Play ${artist.name}`}>
              <Play size={15} strokeWidth={1.6} />
            </button>
            <FavoriteButton
              active={favoriteIds.artists.has(artist.id)}
              busy={favoriteBusyKey === `artist:${artist.id}`}
              label={artist.name}
              onToggle={(favorite) => onToggleFavorite("artist", artist.id, favorite)}
            />
          </div>
        ))}
      </div>
    );
  }

  const groups = groupByAlpha(artists, (artist) => artist.name);

  return (
    <div className="alpha-layout" ref={containerRef}>
      <div className="alpha-sections">
        {groups.map((group) => (
          <section className="alpha-section" id={alphaSectionId("artists-list", group.letter)} key={group.letter}>
            <p className="alpha-heading">{group.letter}</p>
            <div className="artist-list">
              {group.items.map((artist) => (
                <div className="artist-row" key={artist.id} data-context-kind="artist" data-context-id={artist.id}>
                  {artistMain(artist)}
                  <button className="track-play" type="button" onClick={() => onPlayArtist(artist)} aria-label={`Play ${artist.name}`}>
                    <Play size={15} strokeWidth={1.6} />
                  </button>
                  <FavoriteButton
                    active={favoriteIds.artists.has(artist.id)}
                    busy={favoriteBusyKey === `artist:${artist.id}`}
                    label={artist.name}
                    onToggle={(favorite) => onToggleFavorite("artist", artist.id, favorite)}
                  />
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
      <AlphabetRail letters={groups.map((group) => group.letter)} prefix="artists-list" />
    </div>
  );
}

function PlaylistCreateForm({
  queueLength,
  selectedTrackCount,
  name,
  setName,
  description,
  setDescription,
  isPublic,
  setIsPublic,
  fromQueue,
  setFromQueue,
  status,
  message,
  onSubmit,
  onCancel,
}: {
  queueLength: number;
  selectedTrackCount?: number;
  name: string;
  setName: (name: string) => void;
  description: string;
  setDescription: (description: string) => void;
  isPublic: boolean;
  setIsPublic: (isPublic: boolean) => void;
  fromQueue: boolean;
  setFromQueue: (fromQueue: boolean) => void;
  status: "idle" | "saving" | "error";
  message: string;
  onSubmit: (event?: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
}) {
  const canUseQueue = queueLength > 0;

  return (
    <form className="playlist-create-form" onSubmit={onSubmit}>
      <div className="playlist-create-fields">
        <label>
          Name
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="New playlist"
            disabled={status === "saving"}
            autoFocus
          />
        </label>
        <label>
          Description
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="Optional playlist description"
            disabled={status === "saving"}
          />
        </label>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={isPublic}
            disabled={status === "saving"}
            onChange={(event) => setIsPublic(event.target.checked)}
          />
          <span>Public playlist</span>
          <small>Visible to other Navidrome users</small>
        </label>
        {selectedTrackCount != null ? <p className="settings-note">{selectedTrackCount} selected track{selectedTrackCount === 1 ? "" : "s"} will be added.</p> : <label className={`checkbox-row ${canUseQueue ? "" : "disabled"}`}>
          <input
            type="checkbox"
            checked={fromQueue && canUseQueue}
            disabled={!canUseQueue || status === "saving"}
            onChange={(event) => setFromQueue(event.target.checked)}
          />
          <span>Start with current queue</span>
          <small>{canUseQueue ? `${queueLength} tracks` : "Queue empty"}</small>
        </label>}
      </div>
      <div className="playlist-create-actions">
        {message ? <p className={status === "error" ? "bad" : ""}>{message}</p> : null}
        <button className="secondary-button" type="button" onClick={onCancel} disabled={status === "saving"}>
          Cancel
        </button>
        <button className="connect-button" type="submit" disabled={status === "saving"}>
          {status === "saving" ? <Loader2 size={15} className="spin" /> : <Plus size={15} />}
          Create
        </button>
      </div>
    </form>
  );
}

function PlaylistBrowser({
  config,
  playlists,
  onOpenPlaylist,
  onPlayPlaylist,
}: {
  config: NavidromeConfig | null;
  playlists: Playlist[];
  onOpenPlaylist: (playlist: Playlist) => void;
  onPlayPlaylist: (playlist: Playlist) => void;
}) {
  if (!playlists.length) {
    return <EmptyPanel icon={<ListMusic size={20} />} text="No playlists yet." />;
  }

  const sortedPlaylists = [...playlists].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div className="playlist-grid">
      {sortedPlaylists.map((playlist) => {
        const coverUrl = config ? buildCoverArtUrl(config, playlist.coverArt, "360") : null;

        return (
          <article className="playlist-card" key={playlist.id} data-context-kind="playlist" data-context-id={playlist.id}>
            <button className="playlist-card-main" type="button" onClick={() => onOpenPlaylist(playlist)}>
              <CoverArt
                src={coverUrl}
                label={playlist.name}
                className="playlist-card-cover"
                fallbackIcon={<ListMusic size={34} />}
              />
              <span className="playlist-card-copy">
                <strong>{playlist.name}</strong>
                <small>{getPlaylistMeta(playlist)}</small>
              </span>
            </button>
            <button className="playlist-card-play" type="button" onClick={() => onPlayPlaylist(playlist)} aria-label={"Play " + playlist.name}>
              <Play size={18} fill="currentColor" />
            </button>
          </article>
        );
      })}
    </div>
  );
}

function getPlaylistMeta(playlist: Playlist) {
  const parts = [
    playlist.songCount != null ? `${playlist.songCount} songs` : null,
    playlist.duration ? formatDuration(playlist.duration) : null,
    playlist.owner ? `by ${playlist.owner}` : null,
  ].filter(Boolean);

  return parts.join(" - ") || "Playlist";
}

function PlaylistDetailPanel({
  config,
  playlist,
  currentTrack,
  favoriteIds,
  favoriteBusyKey,
  onToggleFavorite,
  onOpenAlbum,
  onOpenArtist,
  onPlayPlaylist,
  onSavePlaylistDetails,
  onDeletePlaylist,
  playlistEditRequestKey,
  onRemovePlaylistSong,
  onReorderPlaylist,
  onReplaceQueue,
  onQueueSong,
  onSongContextMenu,
}: {
  config: NavidromeConfig | null;
  playlist: PlaylistDetail;
  currentTrack: Song | null;
  favoriteIds: FavoriteIds;
  favoriteBusyKey: string;
  onToggleFavorite: (kind: FavoriteKind, id: string, favorite: boolean) => void;
  onOpenAlbum: (album: Album) => void;
  onOpenArtist: (artist: Artist) => void;
  onPlayPlaylist: (playlist: Playlist) => void;
  onSavePlaylistDetails: (playlist: Playlist, details: PlaylistDetailsUpdate) => Promise<void>;
  onDeletePlaylist: (playlist: Playlist) => Promise<void>;
  playlistEditRequestKey: number;
  onRemovePlaylistSong: (playlist: PlaylistDetail, index: number) => Promise<void>;
  onReorderPlaylist: (playlist: PlaylistDetail, songs: Song[]) => Promise<void>;
  onReplaceQueue: (songs: Song[], startIndex?: number) => void;
  onQueueSong: (song: Song) => void;
  onSongContextMenu: (event: MouseEvent<HTMLElement>, song: Song, selectedSongs?: Song[]) => void;
}) {
  const songs = playlist.entry ?? [];
  const artwork = useContext(AlbumArtworkContext);
  const fallbackSong = playlist.coverArt ? undefined : songs[0];
  const fallbackAlbumArt = useAlbumArtwork(config, fallbackSong?.albumId, artwork.albums, artwork.ready);
  const playlistCover = config ? buildCoverArtUrl(config, playlist.coverArt ?? (fallbackSong?.albumId ? fallbackAlbumArt : fallbackSong?.coverArt), "460") : null;
  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [name, setName] = useState(playlist.name);
  const [comment, setComment] = useState(playlist.comment ?? "");
  const [isPublic, setIsPublic] = useState(Boolean(playlist.public));
  const [status, setStatus] = useState<"idle" | "saving" | "error">("idle");
  const [message, setMessage] = useState("");
  const [trackStatus, setTrackStatus] = useState<"idle" | "saving" | "error">("idle");
  const [trackMessage, setTrackMessage] = useState("");
  const [draftSongs, setDraftSongs] = useState(songs);
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  useEffect(() => {
    setName(playlist.name);
    setComment(playlist.comment ?? "");
    setIsPublic(Boolean(playlist.public));
    setEditing(false);
    setConfirmingDelete(false);
    setStatus("idle");
    setMessage("");
    setTrackStatus("idle");
    setTrackMessage("");
    setDraftSongs(playlist.entry ?? []);
    setDraggedIndex(null);
    setDragOverIndex(null);
  }, [playlist.id, playlist.name, playlist.comment, playlist.public]);

  useEffect(() => {
    setDraftSongs(songs);
  }, [playlist.id, playlist.entry]);

  useEffect(() => {
    if (playlistEditRequestKey > 0) {
      setEditing(true);
    }
  }, [playlistEditRequestKey]);

  async function saveDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedName = name.trim();

    if (!trimmedName) {
      setStatus("error");
      setMessage("Playlist name is required.");
      return;
    }

    setStatus("saving");
    setMessage("Saving playlist details...");

    try {
      await onSavePlaylistDetails(playlist, {
        name: trimmedName,
        comment: comment.trim(),
        public: isPublic,
      });
      setStatus("idle");
      setMessage("");
      setEditing(false);
    } catch (error) {
      setStatus("error");
      setMessage(getErrorMessage(error));
    }
  }

  async function deleteCurrentPlaylist() {
    setStatus("saving");
    setMessage("Deleting playlist...");

    try {
      await onDeletePlaylist(playlist);
    } catch (error) {
      setStatus("error");
      setMessage(getErrorMessage(error));
    }
  }

  async function removeTrack(index: number) {
    setTrackStatus("saving");
    setTrackMessage("Removing track...");

    try {
      await onRemovePlaylistSong(playlist, index);
      setTrackStatus("idle");
      setTrackMessage("");
    } catch (error) {
      setTrackStatus("error");
      setTrackMessage(getErrorMessage(error));
    }
  }

  async function dropTrack(toIndex: number) {
    if (draggedIndex == null || draggedIndex === toIndex) {
      setDraggedIndex(null);
      setDragOverIndex(null);
      return;
    }

    const nextSongs = [...draftSongs];
    const [movedSong] = nextSongs.splice(draggedIndex, 1);
    nextSongs.splice(toIndex, 0, movedSong);
    setDraftSongs(nextSongs);
    setDraggedIndex(null);
    setDragOverIndex(null);
    setTrackStatus("saving");
    setTrackMessage("Saving playlist order...");

    try {
      await onReorderPlaylist(playlist, nextSongs);
      setTrackStatus("idle");
      setTrackMessage("");
    } catch (error) {
      setDraftSongs(songs);
      setTrackStatus("error");
      setTrackMessage(getErrorMessage(error));
    }
  }

  return (
    <section className="detail-panel detail-page playlist-detail-page">
      <div className="album-hero detail-page-hero playlist-hero">
        <div className="detail-artwork-stage">
          <PlayableCover
            src={playlistCover}
            label={playlist.name}
            className="detail-cover"
            fallbackIcon={<ListMusic size={30} />}
            disabled={!songs.length}
            onPlay={() => onPlayPlaylist(playlist)}
          />
        </div>
        <div className="detail-hero-copy">
          <p className="detail-type-label">Playlist</p>
          <div className="detail-title detail-page-title">
            <h3>{playlist.name}</h3>
          </div>
          <div className="detail-stats">
            <span>{songs.length} tracks</span>
            {playlist.duration ? <span>{formatDuration(playlist.duration)}</span> : null}
            {playlist.owner ? <span>{playlist.owner}</span> : null}
            {playlist.public != null ? <span>{playlist.public ? "Public" : "Private"}</span> : null}
          </div>
          {playlist.comment ? <p className="playlist-comment">{playlist.comment}</p> : null}
          <div className="detail-actions">
            <button className="connect-button" type="button" onClick={() => onReplaceQueue(songs)} disabled={!songs.length}>
              <Play size={16} fill="currentColor" />
              Play
            </button>
            <button className="secondary-button" type="button" onClick={() => songs.forEach(onQueueSong)} disabled={!songs.length}>
              <ListMusic size={16} />
              Queue
            </button>
            <button className="secondary-button" type="button" onClick={() => setEditing((value) => !value)}>
              <Settings size={16} />
              Edit Details
            </button>
          </div>
        </div>
      </div>
      {editing ? (
        <PrismDialog open={editing} onOpenChange={(open) => !open && setEditing(false)}>
          <section className="playlist-modal" aria-labelledby="playlist-edit-title">
            <div className="modal-heading">
              <div>
                <p className="eyebrow">Playlist</p>
                <Dialog.Title asChild><h3 id="playlist-edit-title">Edit Details</h3></Dialog.Title>
              </div>
              <button className="icon-button" type="button" onClick={() => setEditing(false)} aria-label="Close playlist details">
                <X size={16} />
              </button>
            </div>
            <form className="playlist-detail-form" onSubmit={saveDetails}>
              <div className="playlist-detail-fields">
                <label>
                  Name
                  <input value={name} onChange={(event) => setName(event.target.value)} disabled={status === "saving"} autoFocus />
                </label>
                <label>
                  Description
                  <textarea
                    value={comment}
                    onChange={(event) => setComment(event.target.value)}
                    disabled={status === "saving"}
                    placeholder="Add a short playlist description"
                  />
                </label>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={isPublic}
                    disabled={status === "saving"}
                    onChange={(event) => setIsPublic(event.target.checked)}
                  />
                  <span>Public playlist</span>
                  <small>Visible to other Navidrome users</small>
                </label>
              </div>
              <div className="playlist-create-actions">
                {message ? <p className={status === "error" ? "bad" : ""}>{message}</p> : null}
                <button className="secondary-button" type="button" disabled={status === "saving"} onClick={() => setEditing(false)}>
                  Cancel
                </button>
                <button className="secondary-button danger-button" type="button" disabled={status === "saving"} onClick={() => setConfirmingDelete(true)}>
                  <Trash2 size={15} />
                  Delete
                </button>
                <button className="connect-button" type="submit" disabled={status === "saving"}>
                  {status === "saving" ? <Loader2 size={15} className="spin" /> : <CheckCircle2 size={15} />}
                  Save
                </button>
              </div>
            </form>
          </section>
        </PrismDialog>
      ) : null}
      {confirmingDelete ? (
        <PrismAlertDialog open={confirmingDelete} onOpenChange={(open) => !open && setConfirmingDelete(false)} className="confirm-backdrop">
          <section className="playlist-modal confirm-modal" aria-labelledby="playlist-delete-title">
            <div className="confirm-icon" aria-hidden="true">
              <Trash2 size={22} />
            </div>
            <div className="confirm-copy">
              <p className="eyebrow">Delete Playlist</p>
              <AlertDialog.Title asChild><h3 id="playlist-delete-title">{playlist.name}</h3></AlertDialog.Title>
              <AlertDialog.Description asChild><p>This removes the playlist from Navidrome. The songs stay in your library.</p></AlertDialog.Description>
            </div>
            <div className="confirm-actions">
              <button className="secondary-button" type="button" disabled={status === "saving"} onClick={() => setConfirmingDelete(false)}>
                Cancel
              </button>
              <button className="connect-button confirm-delete-button" type="button" disabled={status === "saving"} onClick={deleteCurrentPlaylist}>
                {status === "saving" ? <Loader2 size={15} className="spin" /> : <Trash2 size={15} />}
                Delete Playlist
              </button>
            </div>
            {message ? <p className={`confirm-status ${status === "error" ? "bad" : ""}`}>{message}</p> : null}
          </section>
        </PrismAlertDialog>
      ) : null}
      <div className="detail-tracks-heading">
        <h4>Tracks</h4>
        <span>{playlist.duration ? formatDuration(playlist.duration) : `${songs.length} tracks`}</span>
      </div>
      <EditablePlaylistTrackList
        songs={draftSongs}
        busy={trackStatus === "saving"}
        message={trackMessage}
        draggedIndex={draggedIndex}
        dragOverIndex={dragOverIndex}
        setDraggedIndex={setDraggedIndex}
        setDragOverIndex={setDragOverIndex}
        onDropTrack={dropTrack}
        onRemoveTrack={removeTrack}
        currentTrack={currentTrack}
        favoriteIds={favoriteIds}
        favoriteBusyKey={favoriteBusyKey}
        onToggleFavorite={onToggleFavorite}
        onOpenAlbum={onOpenAlbum}
        onOpenArtist={onOpenArtist}
        onPlaySong={(song) => onReplaceQueue(draftSongs, Math.max(0, draftSongs.findIndex((playlistSong) => playlistSong.id === song.id)))}
        onQueueSong={onQueueSong}
        onSongContextMenu={onSongContextMenu}
      />
    </section>
  );
}

function ArtistOptions({
  artist,
  artistImage,
  artistFallbackImage,
  biography,
  lastFmUrl,
  musicBrainzUrl,
  similarArtists,
  onOpenArtist,
}: {
  artist: Artist;
  artistImage: string | null;
  artistFallbackImage: string | null;
  biography: string;
  lastFmUrl: string | null;
  musicBrainzUrl: string | null;
  similarArtists: Artist[];
  onOpenArtist: (artist: Artist) => void;
}) {
  const [aboutOpen, setAboutOpen] = useState(false);

  function openSimilarArtist(similarArtist: Artist) {
    setAboutOpen(false);
    onOpenArtist(similarArtist);
  }

  return (
    <>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button className="album-options-button" type="button" aria-label={`More options for ${artist.name}`}>
            <MoreHorizontal size={18} aria-hidden="true" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            className="song-context-menu artist-options-menu"
            sideOffset={6}
            collisionPadding={12}
            aria-label={`Options for ${artist.name}`}
          >
            <DropdownMenu.Item className="song-context-action" onSelect={() => setAboutOpen(true)}>
              <Info size={15} aria-hidden="true" />
              About artist
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <PrismDialog open={aboutOpen} onOpenChange={setAboutOpen}>
        <section className="artist-about-modal" aria-labelledby="artist-about-title" aria-describedby="artist-about-biography">
          <div className="modal-heading">
            <div>
              <p className="eyebrow">About artist</p>
              <Dialog.Title asChild><h3 id="artist-about-title">{artist.name}</h3></Dialog.Title>
            </div>
            <Dialog.Close asChild>
              <button className="icon-button" type="button" aria-label={`Close about ${artist.name}`}>
                <X size={16} />
              </button>
            </Dialog.Close>
          </div>
          <div className="artist-about-content">
            <div className="artist-about-photo">
              <CoverArt src={artistImage} fallbackSrc={artistFallbackImage} label={artist.name} className="artist-about-cover" rejectArtistPlaceholder fallbackIcon={<ArtistInitials name={artist.name} />} />
            </div>
            <div className="artist-about-copy">
              <Dialog.Description asChild>
                <p id="artist-about-biography">{biography || `No biography is available for ${artist.name}.`}</p>
              </Dialog.Description>
              {similarArtists.length ? (
                <div className="similar-artists" aria-labelledby="artist-about-similar-heading">
                  <p className="eyebrow" id="artist-about-similar-heading">Similar artists</p>
                  <div className="similar-list">
                    {similarArtists.map((similar) =>
                      similar.id ? (
                        <button className="similar-chip" type="button" key={similar.id} onClick={() => openSimilarArtist(similar)}>
                          {similar.name}
                        </button>
                      ) : (
                        <span className="similar-chip" key={similar.name}>{similar.name}</span>
                      ),
                    )}
                  </div>
                </div>
              ) : null}
              {lastFmUrl || musicBrainzUrl ? (
                <div className="artist-about-links" aria-label={`${artist.name} links`}>
                  {lastFmUrl ? (
                    <a href={lastFmUrl} target="_blank" rel="noreferrer">
                      Last.fm <ExternalLink size={14} aria-hidden="true" />
                    </a>
                  ) : null}
                  {musicBrainzUrl ? (
                    <a href={musicBrainzUrl} target="_blank" rel="noreferrer">
                      MusicBrainz <ExternalLink size={14} aria-hidden="true" />
                    </a>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        </section>
      </PrismDialog>
    </>
  );
}

// Album tracks must not depend on completion of the optional full-library sync.
function ArtistDiscographyAlbum({
  album, artist, config, librarySongs, onOpenAlbum, onPlayAlbum, onReplaceQueue, onPlayTrack, appearancesOnly = false,
  currentTrack, favoriteIds, favoriteBusyKey, onToggleFavorite, onOpenArtist, onSongContextMenu,
}: Pick<ComponentProps<typeof TrackList>, "currentTrack" | "favoriteIds" | "favoriteBusyKey" | "onToggleFavorite" | "onOpenArtist" | "onSongContextMenu"> & {
  appearancesOnly?: boolean;
  album: Album;
  artist: Artist;
  config: NavidromeConfig | null;
  librarySongs: Song[];
  onOpenAlbum: (album: Album) => void;
  onPlayAlbum: (album: Album) => void;
  onPlayTrack: (start: DiscographyStart) => void;
  onReplaceQueue: (songs: Song[], startIndex?: number) => void;
}) {
  const groupRef = useRef<HTMLElement>(null);
  const [nearViewport, setNearViewport] = useState(false);
  useEffect(() => {
    const node = groupRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setNearViewport(true);
        observer.disconnect();
      }
    }, { rootMargin: "200px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const tracks = useQuery({
    queryKey: config ? navidromeKeys.album(config, album.id) : ["disconnected-album", album.id],
    queryFn: () => navidromeClient.album(config!, album.id),
    enabled: Boolean(config) && nearViewport,
  });
  const releaseSongs = tracks.data ? tracks.data.song ?? [] : librarySongs.filter((song) =>
    song.albumId === album.id ||
    (!song.albumId && song.album === album.name && (song.artistId === artist.id || song.artist === artist.name)),
  );
  const albumSongs = sortAlbumSongs(appearancesOnly ? releaseSongs.filter(song => matchesTrackArtist(song, artist)) : releaseSongs);
  const albumCover = config ? buildCoverArtUrl(config, album.coverArt, "160") : null;
  if (appearancesOnly && tracks.isSuccess && !albumSongs.length) return null;
  return (
    <section className={`artist-album-group${appearancesOnly ? " artist-appearance-group" : ""}`} ref={groupRef} data-context-kind="album" data-context-id={album.id}>
      {!appearancesOnly ? <div className="artist-album-heading">
        <button className="artist-album-main" type="button" onClick={() => onOpenAlbum(album)}>
          <CoverArt src={albumCover} label={album.name} className="artist-album-cover" />
          <span>
            <strong>{album.name}</strong>
            <small>{[album.year, albumSongs.length ? albumSongs.length + " tracks" : album.songCount ? album.songCount + " tracks" : null].filter(Boolean).join(" - ")}</small>
          </span>
        </button>
        <button
          className="track-play"
          type="button"
          onClick={() => onPlayAlbum(album)}
          aria-label={`Play ${album.name}`}
        >
          <Play size={15} strokeWidth={1.6} />
        </button>
        <FavoriteButton
          active={favoriteIds.albums.has(album.id)}
          busy={favoriteBusyKey === "album:" + album.id}
          label={album.name}
          onToggle={(favorite) => onToggleFavorite("album", album.id, favorite)}
        />
      </div> : null}
      {tracks.isError ? <p className="artist-album-empty" role="status">Could not load tracks. <button type="button" onClick={() => void tracks.refetch()}>Retry</button></p> : null}
      {albumSongs.length ? (
        <TrackList
          songs={albumSongs}
          albumName={album.name}
          inlineAlbum={appearancesOnly ? { album, coverUrl: albumCover, onOpen: () => onOpenAlbum(album), onPlay: tracks.isSuccess ? () => onReplaceQueue(albumSongs) : undefined } : undefined}
          currentTrack={currentTrack}
          favoriteIds={favoriteIds}
          favoriteBusyKey={favoriteBusyKey}
          onToggleFavorite={onToggleFavorite}
          onOpenArtist={onOpenArtist}
          onPlaySong={(song) => onPlayTrack({ albumId: album.id, songId: song.id, trackIndex: albumSongs.indexOf(song) })}
          onSongContextMenu={onSongContextMenu}
        />
      ) : !tracks.isError ? (
        <p className="artist-album-empty">{tracks.isSuccess ? "No tracks available." : "Loading tracks…"}</p>
      ) : null}
    </section>
  );
}

function DetailPanel({
  artistAlbumOrder,
  onArtistAlbumOrderChange,
  config,
  albums,
  songs: librarySongs,
  listeningHistory,
  detailSelection,
  detailStatus,
  detailMessage,
  currentTrack,
  favoriteIds,
  favoriteBusyKey,
  onToggleFavorite,
  albumViewMode,
  setAlbumViewMode,
  onOpenAlbum,
  onOpenArtist,
  onPlayAlbum,
  onPlayArtist,
  onPlayPlaylist,
  onSavePlaylistDetails,
  onDeletePlaylist,
  playlistEditRequestKey,
  onRemovePlaylistSong,
  onReorderPlaylist,
  onReplaceQueue,
  onQueueSong,
  onSongContextMenu,
}: {
  artistAlbumOrder: ArtistAlbumOrder;
  onArtistAlbumOrderChange: (order: ArtistAlbumOrder) => void;
  config: NavidromeConfig | null;
  albums: Album[];
  songs: Song[];
  listeningHistory: ListeningHistoryEntry[];
  detailSelection: DetailSelection;
  detailStatus: "idle" | "loading" | "error";
  detailMessage: string;
  currentTrack: Song | null;
  favoriteIds: FavoriteIds;
  favoriteBusyKey: string;
  onToggleFavorite: (kind: FavoriteKind, id: string, favorite: boolean) => void;
  albumViewMode: AlbumViewMode;
  setAlbumViewMode: (mode: AlbumViewMode) => void;
  onOpenAlbum: (album: Album) => void;
  onOpenArtist: (artist: Artist) => void;
  onPlayAlbum: (album: Album) => void;
  onPlayArtist: (artist: ArtistDetail, shuffleTracks?: boolean, start?: DiscographyStart, scope?: ArtistPlaybackScope) => void;
  onPlayPlaylist: (playlist: Playlist) => void;
  onSavePlaylistDetails: (playlist: Playlist, details: PlaylistDetailsUpdate) => Promise<void>;
  onDeletePlaylist: (playlist: Playlist) => Promise<void>;
  playlistEditRequestKey: number;
  onRemovePlaylistSong: (playlist: PlaylistDetail, index: number) => Promise<void>;
  onReorderPlaylist: (playlist: PlaylistDetail, songs: Song[]) => Promise<void>;
  onReplaceQueue: (songs: Song[], startIndex?: number) => void;
  onQueueSong: (song: Song) => void;
  onSongContextMenu: (event: MouseEvent<HTMLElement>, song: Song, selectedSongs?: Song[]) => void;
}) {
  if (detailStatus === "loading" || detailStatus === "error") {
    return (
      <section className={`detail-panel ${detailStatus === "error" ? "bad" : ""}`}>
        <div className="panel-heading">
          <h3>{detailStatus === "loading" ? "Loading" : "Could not load"}</h3>
          {detailStatus === "loading" ? <Loader2 size={16} className="spin" /> : <AlertCircle size={16} />}
        </div>
        <div className="detail-empty">
          <p>{detailMessage}</p>
        </div>
      </section>
    );
  }

  if (!detailSelection) return null;

  if (detailSelection.type === "artist") {
    const artist = detailSelection.data;
    const artistAlbums = sortArtistAlbums(getArtistAlbums(artist, albums), artistAlbumOrder);
    const appearances = sortArtistAlbums(getArtistAppearances(artist, albums, librarySongs), artistAlbumOrder);
    const artistInfo = artist.info;
    const artistImage = getArtistImageUrl(artistInfo);
    const serverArtistCover = config ? buildCoverArtUrl(config, artist.coverArt, "420") : null;
    const biography = cleanBiography(artistInfo?.biography);
    const similarArtists = artistInfo?.similarArtist?.slice(0, 8) ?? [];
    const topSongs = getArtistTopSongs(artist, librarySongs, listeningHistory);
    const latestRelease = sortArtistAlbums(artistAlbums)[0];
    const latestReleaseCover = config && latestRelease ? buildCoverArtUrl(config, latestRelease.coverArt, "320") : null;
    const lastFmUrl = getSafeExternalUrl(artistInfo?.lastFmUrl);
    const musicBrainzUrl = getMusicBrainzArtistUrl(artistInfo?.musicBrainzId ?? artist.musicBrainzId);
    const activeYears = artistAlbums.map((album) => album.year).filter(Boolean) as number[];
    const yearRange = activeYears.length
      ? `${Math.min(...activeYears)}${Math.min(...activeYears) === Math.max(...activeYears) ? "" : `-${Math.max(...activeYears)}`}`
      : "Years unavailable";

    return (
      <section className={`detail-panel detail-page artist-detail-page ${albumViewMode === "list" ? "artist-list-mode" : ""}`}>
        <div className="album-hero detail-page-hero artist-hero">
          <div className="detail-artwork-stage">
            <PlayableCover src={artistImage} fallbackSrc={serverArtistCover} label={artist.name} className="detail-cover artist-cover" disabled={!artistAlbums.length} rejectArtistPlaceholder fallbackIcon={<ArtistInitials name={artist.name} />} onPlay={() => onPlayArtist(artist)} />
          </div>
          <div className="detail-hero-copy">
            <p className="detail-type-label">Artist</p>
            <div className="detail-title detail-page-title">
              <h3>{artist.name}</h3>
            </div>
            <div className="detail-stats">
              <span>{artistAlbums.length} albums</span>
              <span>{yearRange}</span>
            </div>
            <div className="detail-actions">
              <button className="connect-button" type="button" onClick={() => onPlayArtist(artist)} disabled={!artistAlbums.length}>
                <Play size={16} fill="currentColor" />
                Play
              </button>
              <button className="secondary-button" type="button" onClick={() => onPlayArtist(artist, true)} disabled={!artistAlbums.length}>
                <Shuffle size={16} />
                Shuffle
              </button>
              <FavoriteButton
                active={favoriteIds.artists.has(artist.id)}
                busy={favoriteBusyKey === `artist:${artist.id}`}
                label={artist.name}
                onToggle={(favorite) => onToggleFavorite("artist", artist.id, favorite)}
              />
              <ArtistOptions
                artist={artist}
                artistImage={artistImage}
                artistFallbackImage={serverArtistCover}
                biography={biography}
                lastFmUrl={lastFmUrl}
                musicBrainzUrl={musicBrainzUrl}
                similarArtists={similarArtists}
                onOpenArtist={onOpenArtist}
              />
            </div>
          </div>
        </div>
        {topSongs.length && albumViewMode === "art" ? (
          <section className="artist-top-songs" aria-labelledby={`artist-top-songs-${artist.id}`}>
            <div className="section-label">
              <div>
                <h4 id={`artist-top-songs-${artist.id}`}>Top Songs</h4>
                <small>Popular and recently listened</small>
              </div>
              <button className="secondary-button compact-button" type="button" onClick={() => onReplaceQueue(topSongs)}>
                <Play size={14} fill="currentColor" /> Play all
              </button>
            </div>
            <ArtistTopSongsList
              songs={topSongs}
              currentTrack={currentTrack}
              favoriteIds={favoriteIds}
              favoriteBusyKey={favoriteBusyKey}
              onToggleFavorite={onToggleFavorite}
              onOpenAlbum={onOpenAlbum}
              onReplaceQueue={onReplaceQueue}
              onSongContextMenu={onSongContextMenu}
            />
          </section>
        ) : null}
        {latestRelease ? (
          <section className="artist-latest-release" aria-labelledby={`artist-latest-release-${artist.id}`} data-context-kind="album" data-context-id={latestRelease.id}>
            <div className="section-label">
              <h4 id={`artist-latest-release-${artist.id}`}>Latest Release</h4>
            </div>
            <div className="latest-release-card">
              <button className="latest-release-main" type="button" onClick={() => onOpenAlbum(latestRelease)}>
                <CoverArt src={latestReleaseCover} label={latestRelease.name} className="latest-release-cover" />
                <span>
                  <strong>{latestRelease.name}</strong>
                  <small>{[latestRelease.year, latestRelease.songCount ? `${latestRelease.songCount} tracks` : null].filter(Boolean).join(" · ") || "Album"}</small>
                </span>
              </button>
              <button
                className="connect-button latest-release-play"
                type="button"
                onClick={() => onPlayAlbum(latestRelease)}
                aria-label={`Play ${latestRelease.name}`}
              >
                <Play size={15} fill="currentColor" /> Play
              </button>
              <FavoriteButton
                active={favoriteIds.albums.has(latestRelease.id)}
                busy={favoriteBusyKey === `album:${latestRelease.id}`}
                label={latestRelease.name}
                onToggle={(favorite) => onToggleFavorite("album", latestRelease.id, favorite)}
              />
            </div>
          </section>
        ) : null}
        <div className="section-label">
          <h4>Albums</h4>
          <div className="artist-discography-controls">
            <select aria-label="Release order" value={artistAlbumOrder} onChange={event => onArtistAlbumOrderChange(event.target.value as ArtistAlbumOrder)}>
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
            </select>
            <div className="view-toggle" aria-label="Artist album view">
              <button className={albumViewMode === "art" ? "active" : ""} type="button" onClick={() => setAlbumViewMode("art")}>
                Art
              </button>
              <button className={albumViewMode === "list" ? "active" : ""} type="button" onClick={() => setAlbumViewMode("list")}>
                List
              </button>
            </div>
          </div>
        </div>
        {albumViewMode === "art" ? (
          <AlbumBrowser
            viewMode="art"
            config={config}
            albums={artistAlbums}
            favoriteIds={favoriteIds}
            favoriteBusyKey={favoriteBusyKey}
            onToggleFavorite={onToggleFavorite}
            onOpenAlbum={onOpenAlbum}
            onPlayAlbum={onPlayAlbum}
            withAlphabetRail={false}
            emptyText="No albums credited to this artist."
          />
        ) : (
          <div className="artist-discography-list">
            {artistAlbums.map((album) => (
              <ArtistDiscographyAlbum
                key={album.id}
                onPlayTrack={start => onPlayArtist(artist, false, start)}
                album={album}
                artist={artist}
                config={config}
                librarySongs={librarySongs}
                currentTrack={currentTrack}
                favoriteIds={favoriteIds}
                favoriteBusyKey={favoriteBusyKey}
                onToggleFavorite={onToggleFavorite}
                onOpenArtist={onOpenArtist}
                onOpenAlbum={onOpenAlbum}
                onPlayAlbum={onPlayAlbum}
                onReplaceQueue={onReplaceQueue}
                onSongContextMenu={onSongContextMenu}
              />
            ))}
          </div>
        )}
        {appearances.length ? (
          <section className="artist-appearances" aria-labelledby="artist-appearances-heading">
            <div className="section-label">
              <div>
                <h4 id="artist-appearances-heading">Appears on</h4>
                <small>Featured tracks on other artists’ releases</small>
              </div>
              <div className="artist-discography-controls">
                <button className="secondary-button compact-button" type="button" onClick={() => onPlayArtist(artist, false, undefined, "appearances")}>
                  <Play size={14} fill="currentColor" /> Play appearances
                </button>
                <button className="secondary-button compact-button" type="button" onClick={() => onPlayArtist(artist, true, undefined, "appearances")}>
                  <Shuffle size={14} /> Shuffle appearances
                </button>
              </div>
            </div>
            <div className="artist-discography-list">
              {appearances.map(album => (
                <ArtistDiscographyAlbum
                  key={album.id}
                  appearancesOnly
                  album={album}
                  artist={artist}
                  config={config}
                  librarySongs={librarySongs}
                  currentTrack={currentTrack}
                  favoriteIds={favoriteIds}
                  favoriteBusyKey={favoriteBusyKey}
                  onToggleFavorite={onToggleFavorite}
                  onOpenArtist={onOpenArtist}
                  onOpenAlbum={onOpenAlbum}
                  onPlayAlbum={onPlayAlbum}
                  onReplaceQueue={onReplaceQueue}
                  onPlayTrack={start => onPlayArtist(artist, false, start, "appearances")}
                  onSongContextMenu={onSongContextMenu}
                />
              ))}
            </div>
          </section>
        ) : null}
      </section>
    );
  }

  if (detailSelection.type === "playlist") {
    return (
      <PlaylistDetailPanel
        config={config}
        playlist={detailSelection.data}
        currentTrack={currentTrack}
        favoriteIds={favoriteIds}
        favoriteBusyKey={favoriteBusyKey}
        onToggleFavorite={onToggleFavorite}
        onOpenAlbum={onOpenAlbum}
        onOpenArtist={onOpenArtist}
        onPlayPlaylist={onPlayPlaylist}
        onSavePlaylistDetails={onSavePlaylistDetails}
        onDeletePlaylist={onDeletePlaylist}
        playlistEditRequestKey={playlistEditRequestKey}
        onRemovePlaylistSong={onRemovePlaylistSong}
        onReorderPlaylist={onReorderPlaylist}
        onReplaceQueue={onReplaceQueue}
        onQueueSong={onQueueSong}
        onSongContextMenu={onSongContextMenu}
      />
    );
  }

  const album = detailSelection.data;
  const songs = sortAlbumSongs(album.song ?? []);
  const albumCover = config ? buildCoverArtUrl(config, album.coverArt, "460") : null;

  return (
    <section className="detail-panel detail-page album-detail-page">
      <div className="album-hero detail-page-hero album-detail-hero">
        <div className="detail-artwork-stage album-artwork-stage">
          <PlayableCover src={albumCover} label={album.name} className="detail-cover" disabled={!songs.length} onPlay={() => onReplaceQueue(songs)} />
        </div>
        <div className="detail-hero-copy album-hero-copy">
          <p className="detail-type-label album-type-label">Album</p>
          <div className="detail-title detail-page-title album-detail-title">
            <div className="album-title-row">
              <h3>{album.name}</h3>
            </div>
            {album.artistId ? (
              <button className="album-artist-link" type="button" onClick={() => onOpenArtist({ id: album.artistId!, name: album.artist })}>
                {album.artist}
              </button>
            ) : <p className="album-artist-label">{album.artist}</p>}
          </div>
          <div className="detail-actions">
            <button className="connect-button" type="button" onClick={() => onReplaceQueue(songs)} disabled={!songs.length}>
              <Play size={16} fill="currentColor" />
              Play
            </button>
            <button className="secondary-button" type="button" onClick={() => onReplaceQueue(shuffled(songs))} disabled={!songs.length}>
              <Shuffle size={16} />
              Shuffle
            </button>
            <FavoriteButton
              active={favoriteIds.albums.has(album.id)}
              busy={favoriteBusyKey === `album:${album.id}`}
              label={album.name}
              onToggle={(favorite) => onToggleFavorite("album", album.id, favorite)}
            />
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <button className="album-options-button" type="button" aria-label={`More options for ${album.name}`}>
                  <MoreHorizontal size={18} />
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content className="song-context-menu album-options-menu" sideOffset={6} collisionPadding={12}>
                  <DropdownMenu.Item asChild>
                    <button type="button" disabled={!songs.length} onClick={() => songs.forEach(onQueueSong)}>
                      <ListMusic size={15} />
                      Add album to queue
                    </button>
                  </DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </div>
        </div>
      </div>
      <div className="detail-tracks-heading album-tracks-heading">
        <h4>Tracks</h4>
        <span>{formatDuration(songs.reduce((total, song) => total + (song.duration ?? 0), 0))}</span>
      </div>
      <TrackList
        songs={songs}
        albumName={album.name}
        currentTrack={currentTrack}
        favoriteIds={favoriteIds}
        favoriteBusyKey={favoriteBusyKey}
        onToggleFavorite={onToggleFavorite}
        onOpenArtist={onOpenArtist}
        onPlaySong={(song) => onReplaceQueue(songs, Math.max(0, songs.findIndex((albumSong) => albumSong.id === song.id)))}
        onSongContextMenu={onSongContextMenu}
      />
    </section>
  );
}

function ArtistTopSongsList({
  songs,
  currentTrack,
  favoriteIds,
  favoriteBusyKey,
  onToggleFavorite,
  onOpenAlbum,
  onReplaceQueue,
  onSongContextMenu,
}: {
  songs: Song[];
  currentTrack: Song | null;
  favoriteIds: FavoriteIds;
  favoriteBusyKey: string;
  onToggleFavorite: (kind: FavoriteKind, id: string, favorite: boolean) => void;
  onOpenAlbum: (album: Album) => void;
  onReplaceQueue: (songs: Song[], startIndex?: number) => void;
  onSongContextMenu: (event: MouseEvent<HTMLElement>, song: Song, selectedSongs?: Song[]) => void;
}) {
  const { isSelected, selectTrack, selectedSongs, handleKeyDown, listRef } = useTrackSelection(songs);

  return (
    <div className="track-list artist-top-songs-list" ref={listRef} tabIndex={0} onKeyDown={handleKeyDown} role="list" aria-label="Top songs">
      {songs.map((song, index) => (
        <div
          className={`track-row artist-top-song-row ${currentTrack?.id === song.id ? "active" : ""} ${isSelected(index) ? "selected" : ""}`}
          key={song.id}
          role="listitem"
          onContextMenu={(event) => onSongContextMenu(event, song, selectedSongs)}
          onClick={(event) => selectTrack(event, index)}
          onDoubleClick={() => onReplaceQueue(songs, index)}
        >
          <span className="track-index">
            <span className="track-number">{index + 1}</span>
            <button
              className="track-play"
              type="button"
              aria-label={`Play ${song.title}`}
              onClick={(event) => {
                event.stopPropagation();
                onReplaceQueue(songs, index);
              }}
              onDoubleClick={(event) => event.stopPropagation()}
            >
              <Play size={15} strokeWidth={1.6} />
            </button>
          </span>
          <button className="track-name" type="button" aria-label={`Select ${song.title}`}>{song.title}</button>
          <AlbumNameLink song={song} onOpenAlbum={onOpenAlbum} />
          <span className="track-duration">{formatDuration(song.duration)}</span>
          <FavoriteButton
            active={favoriteIds.songs.has(song.id)}
            busy={favoriteBusyKey === `song:${song.id}`}
            label={song.title}
            onToggle={(favorite) => onToggleFavorite("song", song.id, favorite)}
            onDoubleClick={(event) => event.stopPropagation()}
          />
          <button
            className="track-options-button"
            type="button"
            aria-label={`More options for ${song.title}`}
            onClick={(event) => {
              event.stopPropagation();
              event.currentTarget.dispatchEvent(new window.MouseEvent("contextmenu", {
                bubbles: true,
                clientX: event.clientX,
                clientY: event.clientY,
              }));
            }}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            <MoreHorizontal size={16} />
          </button>
        </div>
      ))}
    </div>
  );
}

function TrackList({
  songs,
  albumName,
  inlineAlbum,
  currentTrack,
  favoriteIds,
  favoriteBusyKey,
  onToggleFavorite,
  onOpenArtist,
  emptyText = "No tracks available for this album.",
  onPlaySong,
  onSongContextMenu,
}: {
  songs: Song[];
  albumName: string;
  inlineAlbum?: { album: Album; coverUrl: string | null; onOpen: () => void; onPlay?: () => void };
  currentTrack: Song | null;
  favoriteIds: FavoriteIds;
  favoriteBusyKey: string;
  onToggleFavorite: (kind: FavoriteKind, id: string, favorite: boolean) => void;
  onOpenArtist: (artist: Artist) => void;
  emptyText?: string;
  onPlaySong: (song: Song) => void;
  onSongContextMenu: (event: MouseEvent<HTMLElement>, song: Song, selectedSongs?: Song[]) => void;
}) {
  const { isSelected, selectTrack, selectedSongs, handleKeyDown, listRef } = useTrackSelection(songs);

  if (!songs.length) {
    return <EmptyPanel icon={<Music2 size={20} />} text={emptyText} />;
  }

  const discGroups = groupSongsByDisc(songs);
  const showDiscHeaders = !inlineAlbum && discGroups.length > 1;

  return (
    <div className="track-list album-track-list" ref={listRef} tabIndex={0} onKeyDown={handleKeyDown} aria-label="Album tracks">
      {discGroups.map((group) => (
        <div className="disc-group" key={group.discNumber ?? "unknown-disc"}>
          {showDiscHeaders ? (
            <div className="disc-heading">
              <span>{group.discNumber != null ? `Disc ${group.discNumber}` : "Disc"}</span>
              <small>{group.songs.length} tracks</small>
            </div>
          ) : null}
          {group.songs.map((song, index) => {
            const songIndex = songs.findIndex((listSong) => listSong.id === song.id);

            return (
            <div
              className={`track-row album-track-row ${inlineAlbum ? "appearance-track-row" : ""} ${currentTrack?.id === song.id ? "active" : ""} ${isSelected(songIndex) ? "selected" : ""}`}
              key={song.id}
              aria-current={currentTrack?.id === song.id ? "true" : undefined}
              onContextMenu={(event) => onSongContextMenu(event, song, selectedSongs)}
              onClick={(event) => selectTrack(event, songIndex)}
              onDoubleClick={() => onPlaySong(song)}
            >
              <span className="track-index">
                {inlineAlbum ? <CoverArt src={inlineAlbum.coverUrl} label={inlineAlbum.album.name} className="appearance-track-cover" /> : <span className="track-number">{song.track ?? index + 1}</span>}
                <button
                  className="track-play"
                  type="button"
                  aria-label={`Play ${song.title}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    onPlaySong(song);
                  }}
                  onDoubleClick={(event) => event.stopPropagation()}
                >
                  <Play size={15} strokeWidth={1.6} fill={currentTrack?.id === song.id ? "currentColor" : "none"} />
                </button>
              </span>
              <div className="track-title-stack">
                <button
                  className="track-name"
                  type="button"
                  aria-label={`Select ${song.title}`}
                  title={inlineAlbum ? song.title : undefined}
                >
                  {song.title}
                </button>
                <ArtistNameLink song={song} onOpenArtist={onOpenArtist} />
              </div>
              {inlineAlbum ? <span className="album-track-album appearance-album-context">
                <button type="button" className="appearance-album-link" title={[inlineAlbum.album.name, inlineAlbum.album.year].filter(Boolean).join(" · ")} aria-label={`Open ${inlineAlbum.album.name}`} onClick={event => { event.stopPropagation(); inlineAlbum.onOpen(); }} onDoubleClick={event => event.stopPropagation()}>
                  {inlineAlbum.album.name}{inlineAlbum.album.year ? ` · ${inlineAlbum.album.year}` : ""}
                </button>
                <button type="button" className="appearance-release-play" disabled={!inlineAlbum.onPlay} title={`Play appearances from ${inlineAlbum.album.name}`} aria-label={`Play appearances from ${inlineAlbum.album.name}`} onClick={event => { event.stopPropagation(); inlineAlbum.onPlay?.(); }} onDoubleClick={event => event.stopPropagation()}>
                  <Play size={13} />
                </button>
              </span> : <span className="track-album album-track-album">{song.album || albumName}</span>}
              <span className="track-duration">{formatDuration(song.duration)}</span>
              <FavoriteButton
                active={favoriteIds.songs.has(song.id)}
                busy={favoriteBusyKey === `song:${song.id}`}
                label={song.title}
                onToggle={(favorite) => onToggleFavorite("song", song.id, favorite)}
                onDoubleClick={(event) => event.stopPropagation()}
              />
              <button
                className="track-options-button"
                type="button"
                aria-label={`More options for ${song.title}`}
                onClick={(event) => {
                  event.stopPropagation();
                  event.currentTarget.dispatchEvent(new window.MouseEvent("contextmenu", {
                    bubbles: true,
                    clientX: event.clientX,
                    clientY: event.clientY,
                  }));
                }}
                onDoubleClick={(event) => event.stopPropagation()}
              >
                <MoreHorizontal size={16} />
              </button>
            </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function EditablePlaylistTrackList({
  songs,
  busy,
  message,
  draggedIndex,
  dragOverIndex,
  setDraggedIndex,
  setDragOverIndex,
  onDropTrack,
  onRemoveTrack,
  currentTrack,
  favoriteIds,
  favoriteBusyKey,
  onToggleFavorite,
  onOpenAlbum,
  onOpenArtist,
  onPlaySong,
  onQueueSong,
  onSongContextMenu,
}: {
  songs: Song[];
  busy: boolean;
  message: string;
  draggedIndex: number | null;
  dragOverIndex: number | null;
  setDraggedIndex: (index: number | null) => void;
  setDragOverIndex: (index: number | null) => void;
  onDropTrack: (index: number) => void;
  onRemoveTrack: (index: number) => void;
  currentTrack: Song | null;
  favoriteIds: FavoriteIds;
  favoriteBusyKey: string;
  onToggleFavorite: (kind: FavoriteKind, id: string, favorite: boolean) => void;
  onOpenAlbum: (album: Album) => void;
  onOpenArtist: (artist: Artist) => void;
  onPlaySong: (song: Song) => void;
  onQueueSong: (song: Song) => void;
  onSongContextMenu: (event: MouseEvent<HTMLElement>, song: Song, selectedSongs?: Song[]) => void;
}) {
  const { isSelected, selectTrack, selectedSongs, handleKeyDown, listRef } = useTrackSelection(songs);
  const displayedSongs = useMemo(() => {
    if (draggedIndex == null || dragOverIndex == null || draggedIndex === dragOverIndex) {
      return songs.map((song, index) => ({ song, index }));
    }

    const nextSongs = songs.map((song, index) => ({ song, index }));
    const [movedSong] = nextSongs.splice(draggedIndex, 1);
    nextSongs.splice(dragOverIndex, 0, movedSong);
    return nextSongs;
  }, [dragOverIndex, draggedIndex, songs]);

  if (!songs.length) {
    return <EmptyPanel icon={<Music2 size={20} />} text="No tracks in this playlist yet." />;
  }

  return (
    <div className="playlist-track-editor">
      <div className="playlist-track-editor-heading">
        <p className="eyebrow">Tracks</p>
        {message ? <span className={busy ? "" : "bad"}>{message}</span> : null}
      </div>
      <div className="track-list" ref={listRef} tabIndex={0} onKeyDown={handleKeyDown} aria-label="Playlist tracks">
        {displayedSongs.map(({ song, index }, displayIndex) => (
          <div
            className={`track-row playlist-track-row ${currentTrack?.id === song.id ? "active" : ""} ${isSelected(index) ? "selected" : ""} ${index === draggedIndex ? "dragging" : ""}`}
            key={`${song.id}-${index}`}
            onContextMenu={(event) => onSongContextMenu(event, song, selectedSongs)}
            onClick={(event) => selectTrack(event, index)}
            onDoubleClick={() => onPlaySong(song)}
            onDragOver={(event) => {
              event.preventDefault();
              setDragOverIndex(displayIndex);
            }}
            onDrop={() => onDropTrack(dragOverIndex ?? displayIndex)}
          >
            <button
              className="queue-drag-handle"
              type="button"
              aria-label={`Drag ${song.title} to reorder`}
              draggable
              disabled={busy}
              onClick={(event) => event.stopPropagation()}
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/plain", String(index));
                setDraggedIndex(index);
                setDragOverIndex(index);
              }}
              onDragEnd={() => {
                setDraggedIndex(null);
                setDragOverIndex(null);
              }}
            >
              <Menu size={14} />
            </button>
            <span className="track-number">{displayIndex + 1}</span>
            <div className="track-title-stack">
              <button
                className="track-name"
                type="button"
                aria-label={`Select ${song.title}`}
              >
                {song.title}
              </button>
              <ArtistNameLink song={song} onOpenArtist={onOpenArtist} />
            </div>
            <AlbumNameLink song={song} onOpenAlbum={onOpenAlbum} />
            <span className="track-duration">{formatDuration(song.duration)}</span>
            <FavoriteButton
              active={favoriteIds.songs.has(song.id)}
              busy={favoriteBusyKey === `song:${song.id}`}
              label={song.title}
              onToggle={(favorite) => onToggleFavorite("song", song.id, favorite)}
              onDoubleClick={(event) => event.stopPropagation()}
            />
            <button
              className="track-queue"
              type="button"
              aria-label={`Queue ${song.title}`}
              onClick={(event) => {
                event.stopPropagation();
                onQueueSong(song);
              }}
              onDoubleClick={(event) => event.stopPropagation()}
            >
              <Plus size={14} />
            </button>
            <button
              className="track-queue"
              type="button"
              aria-label={`Remove ${song.title} from playlist`}
              disabled={busy}
              onClick={(event) => {
                event.stopPropagation();
                onRemoveTrack(index);
              }}
              onDoubleClick={(event) => event.stopPropagation()}
            >
              <Trash2 size={14} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function FavoriteButton({
  active,
  busy,
  label,
  onToggle,
  onDoubleClick,
}: {
  active: boolean;
  busy: boolean;
  label: string;
  onToggle: (favorite: boolean) => void;
  onDoubleClick?: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      className={`favorite-button ${active ? "active" : ""}`}
      type="button"
      disabled={busy}
      aria-label={`${active ? "Remove favorite" : "Favorite"} ${label}`}
      onClick={(event) => {
        event.stopPropagation();
        onToggle(!active);
      }}
      onDoubleClick={onDoubleClick}
    >
      {busy ? <Loader2 size={14} className="spin" /> : <Star size={14} fill={active ? "currentColor" : "none"} />}
    </button>
  );
}

function LibraryContextMenu({
  menu,
  favoriteIds,
  favoriteBusyKey,
  onOpenAlbum,
  onPlayAlbum,
  onOpenArtist,
  onPlayArtist,
  onOpenPlaylist,
  onPlayPlaylist,
  onEditPlaylist,
  onDeletePlaylist,
  onToggleFavorite,
  playlists,
  status,
  onAddAlbum,
  onAddArtist,
  onCreateAlbumPlaylist,
  onCreateArtistPlaylist,
}: {
  menu: Exclude<LibraryContextMenuState, null>;
  favoriteIds: FavoriteIds;
  favoriteBusyKey: string;
  onOpenAlbum: (album: Album) => void;
  onPlayAlbum: (album: Album) => void;
  onOpenArtist: (artist: Artist) => void;
  onPlayArtist: (artist: Artist) => void;
  onOpenPlaylist: (playlist: Playlist) => void;
  onPlayPlaylist: (playlist: Playlist) => void;
  onEditPlaylist: (playlist: Playlist) => void;
  onDeletePlaylist: (playlist: Playlist) => void;
  onToggleFavorite: (kind: FavoriteKind, id: string, favorite: boolean) => void;
  playlists: Playlist[];
  status: "idle" | "saving" | "error";
  onAddAlbum: (playlist: Playlist, album: Album) => void;
  onAddArtist: (playlist: Playlist, artist: Artist) => void;
  onCreateAlbumPlaylist: (album: Album) => void;
  onCreateArtistPlaylist: (artist: Artist) => void;
}) {
  const title = menu.item.name;
  const menuLabel = menu.type === "album" ? "Album" : menu.type === "artist" ? "Artist" : "Playlist";
  const sortedPlaylists = [...playlists].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <ContextMenu.Portal>
      <ContextMenu.Content className="song-context-menu library-context-menu" collisionPadding={12} aria-label={`${menuLabel} actions for ${title}`}>
      <div className="song-context-heading">
        <div>
          <p className="eyebrow">{menuLabel}</p>
          <strong>{title}</strong>
        </div>
      </div>
      <div className="song-context-section">
        {menu.type === "album" ? (
          <>
            <ContextMenu.Item asChild><button className="song-context-action" type="button" onClick={() => onOpenAlbum(menu.item)}>
              <Disc3 size={15} />
              Open Album
            </button></ContextMenu.Item>
            <ContextMenu.Item asChild><button className="song-context-action" type="button" onClick={() => onPlayAlbum(menu.item)}>
              <Play size={15} fill="currentColor" />
              Play Album
            </button></ContextMenu.Item>
            <ContextMenu.Item asChild><button
              className="song-context-action"
              type="button"
              disabled={favoriteBusyKey === `album:${menu.item.id}`}
              onClick={() => onToggleFavorite("album", menu.item.id, !favoriteIds.albums.has(menu.item.id))}
            >
              {favoriteBusyKey === `album:${menu.item.id}` ? (
                <Loader2 size={15} className="spin" />
              ) : (
                <Star size={15} fill={favoriteIds.albums.has(menu.item.id) ? "currentColor" : "none"} />
              )}
              {favoriteIds.albums.has(menu.item.id) ? "Remove Favorite" : "Add Favorite"}
            </button></ContextMenu.Item>
            <AddToPlaylistSubmenu playlists={sortedPlaylists} status={status} onAdd={(playlist) => onAddAlbum(playlist, menu.item)} onCreateNew={() => onCreateAlbumPlaylist(menu.item)} />
          </>
        ) : null}
        {menu.type === "artist" ? (
          <>
            <ContextMenu.Item asChild><button className="song-context-action" type="button" onClick={() => onOpenArtist(menu.item)}>
              <UserRound size={15} />
              Open Artist
            </button></ContextMenu.Item>
            <ContextMenu.Item asChild><button className="song-context-action" type="button" onClick={() => onPlayArtist(menu.item)}>
              <Play size={15} fill="currentColor" />
              Play Artist
            </button></ContextMenu.Item>
            <ContextMenu.Item asChild><button
              className="song-context-action"
              type="button"
              disabled={favoriteBusyKey === `artist:${menu.item.id}`}
              onClick={() => onToggleFavorite("artist", menu.item.id, !favoriteIds.artists.has(menu.item.id))}
            >
              {favoriteBusyKey === `artist:${menu.item.id}` ? (
                <Loader2 size={15} className="spin" />
              ) : (
                <Star size={15} fill={favoriteIds.artists.has(menu.item.id) ? "currentColor" : "none"} />
              )}
              {favoriteIds.artists.has(menu.item.id) ? "Remove Favorite" : "Add Favorite"}
            </button></ContextMenu.Item>
            <AddToPlaylistSubmenu playlists={sortedPlaylists} status={status} onAdd={(playlist) => onAddArtist(playlist, menu.item)} onCreateNew={() => onCreateArtistPlaylist(menu.item)} />
          </>
        ) : null}
        {menu.type === "playlist" ? (
          <>
            <ContextMenu.Item asChild><button className="song-context-action" type="button" onClick={() => onOpenPlaylist(menu.item)}>
              <ListMusic size={15} />
              Open Playlist
            </button></ContextMenu.Item>
            <ContextMenu.Item asChild><button className="song-context-action" type="button" onClick={() => onPlayPlaylist(menu.item)}>
              <Play size={15} fill="currentColor" />
              Play Playlist
            </button></ContextMenu.Item>
            <ContextMenu.Item asChild><button className="song-context-action" type="button" onClick={() => onEditPlaylist(menu.item)}>
              <Settings size={15} />
              Edit Details
            </button></ContextMenu.Item>
            <ContextMenu.Item asChild><button className="song-context-action danger-context-action" type="button" onClick={() => onDeletePlaylist(menu.item)}>
              <Trash2 size={15} />
              Delete Playlist
            </button></ContextMenu.Item>
          </>
        ) : null}
      </div>
      </ContextMenu.Content>
    </ContextMenu.Portal>
  );
}

function AddToPlaylistSubmenu({
  playlists,
  status,
  onAdd,
  onCreateNew,
}: {
  playlists: Playlist[];
  status: "idle" | "saving" | "error";
  onAdd: (playlist: Playlist) => void;
  onCreateNew: () => void;
}) {
  return (
    <ContextMenu.Sub>
      <ContextMenu.SubTrigger className="song-context-action song-context-submenu-trigger">
        <ListMusic size={15} />
        <span>Add to playlist</span>
        <ChevronRight size={15} />
      </ContextMenu.SubTrigger>
      <ContextMenu.Portal>
        <ContextMenu.SubContent className="song-context-menu song-context-flyout" sideOffset={4} collisionPadding={12} aria-label="Choose playlist">
          {playlists.length ? (
            <div className="song-context-list">
              {playlists.map((playlist) => (
                <ContextMenu.Item key={playlist.id} asChild disabled={status === "saving"} onSelect={event => { event.preventDefault(); onAdd(playlist); }}>
                <button type="button" disabled={status === "saving"}>
                  <ListMusic size={15} />
                  <span>
                    <strong>{playlist.name}</strong>
                    <small>{getPlaylistMeta(playlist)}</small>
                  </span>
                </button>
                </ContextMenu.Item>
              ))}
            </div>
          ) : (
            <p className="song-context-empty">Create a playlist first.</p>
          )}
          <ContextMenu.Item asChild onSelect={event => { event.preventDefault(); onCreateNew(); }}><button className="song-context-action new-playlist-action" type="button">
            <Plus size={15} />
            Add to new playlist
          </button></ContextMenu.Item>
        </ContextMenu.SubContent>
      </ContextMenu.Portal>
    </ContextMenu.Sub>
  );
}

function SongPlaylistMenu({
  menu,
  playlists,
  status,
  message,
  onAdd,
  onPlayNow,
  onPlayNext,
  onQueueSong,
  onOpenAlbum,
  onOpenArtist,
  isFavorite,
  favoriteBusy,
  onToggleFavorite,
  onCreatePlaylist,
}: {
  menu: Exclude<SongContextMenuState, null>;
  playlists: Playlist[];
  status: "idle" | "saving" | "error";
  message: string;
  onAdd: (playlist: Playlist) => void;
  onPlayNow: (song: Song) => void;
  onPlayNext: (song: Song) => void;
  onQueueSong: (song: Song) => void;
  onOpenAlbum: (song: Song) => void;
  onOpenArtist: (song: Song) => void;
  isFavorite: boolean;
  favoriteBusy: boolean;
  onToggleFavorite: (favorite: boolean) => void;
  onCreatePlaylist: () => void;
}) {
  const sortedPlaylists = [...playlists].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <ContextMenu.Portal>
      <ContextMenu.Content className="song-context-menu" collisionPadding={12} aria-label={`${menu.songs.length === 1 ? "Song" : `${menu.songs.length} selected songs`} actions for ${menu.song.title}`}>
      <div className="song-context-heading">
        <div>
          <p className="eyebrow">{menu.songs.length === 1 ? "Song" : `${menu.songs.length} songs selected`}</p>
          <strong>{menu.songs.length === 1 ? menu.song.title : `${menu.song.title} and ${menu.songs.length - 1} more`}</strong>
        </div>
      </div>
      {message ? <p className={`song-context-status ${status === "error" ? "bad" : ""}`}>{message}</p> : null}
      <div className="song-context-section">
        <ContextMenu.Item asChild><button className="song-context-action" type="button" onClick={() => onPlayNow(menu.song)}>
          <Play size={15} fill="currentColor" />
          Play Now
        </button></ContextMenu.Item>
        <ContextMenu.Item asChild><button className="song-context-action" type="button" onClick={() => onPlayNext(menu.song)}>
          <ListMusic size={15} />
          Play Next
        </button></ContextMenu.Item>
        <ContextMenu.Item asChild><button className="song-context-action" type="button" onClick={() => onQueueSong(menu.song)}>
          <Plus size={15} />
          Add to Queue
        </button></ContextMenu.Item>
      </div>
      <div className="song-context-section">
        <ContextMenu.Item asChild><button className="song-context-action" type="button" onClick={() => onOpenAlbum(menu.song)} disabled={!menu.song.albumId}>
          <Disc3 size={15} />
          Go to Album
        </button></ContextMenu.Item>
        <ContextMenu.Item asChild><button className="song-context-action" type="button" onClick={() => onOpenArtist(menu.song)} disabled={!menu.song.artistId}>
          <UserRound size={15} />
          Go to Artist
        </button></ContextMenu.Item>
        <ContextMenu.Item asChild><button className="song-context-action" type="button" onClick={() => onToggleFavorite(!isFavorite)} disabled={favoriteBusy}>
          {favoriteBusy ? <Loader2 size={15} className="spin" /> : <Star size={15} fill={isFavorite ? "currentColor" : "none"} />}
          {isFavorite ? "Remove Favorite" : "Add Favorite"}
        </button></ContextMenu.Item>
      </div>
      <ContextMenu.Sub>
        <ContextMenu.SubTrigger className="song-context-action song-context-submenu-trigger">
          <ListMusic size={15} />
          <span>Add to playlist</span>
          <ChevronRight size={15} />
        </ContextMenu.SubTrigger>
        <ContextMenu.Portal>
          <ContextMenu.SubContent className="song-context-menu song-context-flyout" sideOffset={4} collisionPadding={12} aria-label="Choose playlist">
            {sortedPlaylists.length ? (
              <div className="song-context-list">
                {sortedPlaylists.map((playlist) => (
                  <ContextMenu.Item key={playlist.id} asChild disabled={status === "saving"} onSelect={event => { event.preventDefault(); onAdd(playlist); }}>
                  <button type="button" disabled={status === "saving"}>
                    <ListMusic size={15} />
                    <span>
                      <strong>{playlist.name}</strong>
                      <small>{getPlaylistMeta(playlist)}</small>
                    </span>
                  </button>
                  </ContextMenu.Item>
                ))}
              </div>
            ) : (
              <p className="song-context-empty">Create a playlist first.</p>
            )}
            <ContextMenu.Item asChild onSelect={event => { event.preventDefault(); onCreatePlaylist(); }}><button className="song-context-action new-playlist-action" type="button">
              <Plus size={15} />
              Add to new playlist
            </button></ContextMenu.Item>
          </ContextMenu.SubContent>
        </ContextMenu.Portal>
      </ContextMenu.Sub>
      </ContextMenu.Content>
    </ContextMenu.Portal>
  );
}

function StateNotice({
  tone = "neutral",
  icon,
  title,
  text,
  actionLabel,
  onAction,
}: {
  tone?: "neutral" | "bad";
  icon: ReactNode;
  title: string;
  text: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <section className={`state-notice ${tone}`}>
      <span className="state-notice-icon" aria-hidden="true">
        {icon}
      </span>
      <span>
        <strong>{title}</strong>
        <small>{text}</small>
      </span>
      {actionLabel && onAction ? (
        <button className="secondary-button compact-button" type="button" onClick={onAction}>
          {actionLabel}
        </button>
      ) : null}
    </section>
  );
}

function LibraryLoadingSkeleton({ view }: { view: View }) {
  const rows = view === "overview" ? 6 : view === "albums" ? 12 : 10;

  return (
    <div className="loading-state" aria-label="Loading library">
      {view === "overview" ? (
        <div className="loading-hero">
          <div>
            <span className="skeleton-line short" />
            <span className="skeleton-line title" />
            <span className="skeleton-line medium" />
          </div>
          <span className="skeleton-cover-stack" />
        </div>
      ) : null}
      <div className={view === "albums" || view === "overview" ? "skeleton-grid" : "skeleton-list"}>
        {Array.from({ length: rows }, (_, index) => (
          <span className="skeleton-card" key={index} />
        ))}
      </div>
    </div>
  );
}

function EmptyPanel({ icon, text }: { icon: ReactNode; text: string }) {
  return (
    <div className="empty-panel">
      {icon}
      <p>{text}</p>
    </div>
  );
}

function ConnectionStatusBadge({ status }: { status: ConnectionStatus }) {
  return (
    <span className={`status-badge ${status}`}>
      {status === "checking" ? <Loader2 size={14} className="spin" /> : null}
      {status === "connected" ? <CheckCircle2 size={14} /> : null}
      {status === "error" ? <AlertCircle size={14} /> : null}
      {status === "idle" ? <Settings size={14} /> : null}
      {status}
    </span>
  );
}
