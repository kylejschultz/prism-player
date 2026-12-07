export type WhatsNewRelease = {
  version: string;
  displayVersion?: string;
  previewForVersion?: string;
  introduction: string;
  highlights: string[];
  additionalChanges?: string[];
};

// Add polished, user-facing release highlights here as each version is prepared.
// Keeping this curated means the in-app experience stays concise even when the
// full GitHub changelog includes maintenance and developer-facing changes.
const prismOneHighlights = [
  "Library & Radio: Faster large-library browsing, incremental song loading, a persistent local catalog, automatic refresh after Navidrome scans, and steadier radio playback and metadata.",
  "Customization: Curated color themes, album-art background wash, centered artwork controls, and a mute toggle.",
  "Gapless & Crossfade: Preload the next queued track for smoother album sequencing, or enable a 1–12 second crossfade in Settings.",
  "Navigation & Discovery: Native trackpad back/forward gestures, better click-through navigation across your library, and more meaningful recent listening on Home.",
  "Desktop Polish: Secure credential storage, restored window and playback state, richer Discord activity, plus signed Windows and notarized macOS builds.",
];

export const WHATS_NEW_RELEASES: WhatsNewRelease[] = [
  {
    version: "1.2.2",
    introduction: "Connect to Navidrome even when the artist list takes longer to load.",
    highlights: [
      "Albums and playback are available while artists load in the background. If the artist list times out, retry it from the Artists view.",
      "Export a troubleshooting report from Settings or the setup error screen. The report includes request timings and sync progress from the current session.",
    ],
  },
  {
    version: "1.2.1",
    introduction: "More reliable startup, complete collaborative artist credits, and the current Prism logo in macOS notifications.",
    highlights: [
      "Collaborative albums appear under every co-primary artist, with complete album playback and guest appearances kept separate.",
      "macOS notifications use Apple's current notification system and Prism's current app icon.",
      "Prism stays usable when optional saved preferences cannot be read or written, repairs invalid playback settings, and offers a recovery screen for startup errors. New Windows installs start with reduced visual effects while keeping existing saved choices.",
    ],
  },
  {
    version: "1.2.0",
    introduction: "More control over your queue and lyrics, clearer artist pages, and easier album track selection.",
    highlights: [
      "Make room for your music. Show the queue and lyrics together or individually, resize their split, or drag a pane to the edge to hide it. Prism remembers your layout when you reopen the sidebar.",
      "Listen through an artist’s albums. Choose oldest-first or newest-first release order, then play from the start or a chosen album. Guest appearances have their own compact section and playback controls, separate from the artist’s main albums.",
      "Select songs from an album. Click a row, use Command/Ctrl-click to select individual tracks or Shift-click for a range, then add the selected songs to an existing or new playlist.",
    ],
    additionalChanges: [
      "Album covers stay consistent across Home, album pages, the player and playback backgrounds.",
      "The translucent playback bar shares the app’s artwork tint, with clearer, more compact sidebar controls.",
    ],
  },
  {
    version: "1.1.0",
    introduction: "A new look, lyrics that follow along, and more room for your music. Welcome to Prism 1.1!",
    highlights: [
      "Meet the new Prism. A full visual refresh, with our new Facet logo, fresh colors, updated typography, and cleaner glass surfaces throughout.",
      "Follow every line. Synced lyrics keep the current line centered and easy to read, with distant lines softly blurred. Available for your library and supported Subwave stations when they supply timed lyrics; plain lyrics still work too.",
      "Your music, together. Queue or Radio timeline above, lyrics below—all in one sidebar. Drag the divider to find your preferred balance, and Prism remembers it.",
    ],
    additionalChanges: [
      "Expandable Library navigation, pinned section controls, and Recently added.",
      "Recently played albums on Home, plus a useful starting point before you have listening history.",
      "Collaboration releases under the primary artist, working discography lists, and initials for missing artist portraits.",
      "Radio’s current track stays visible while you browse Recently played or Up next, when the station supplies upcoming tracks.",
      "An integrated macOS title bar with search, giving your library more room.",
      "More reliable queue removal, fewer library-loading delays, and clearer transitions while the next track loads.",
      "Tidier first-time setup, Linux AppImage/DEB downloads, and improved Linux sign-in setup.",
      "Optional macOS FLAC compatibility for seeking issues. It prepares the full track first, using extra startup time and memory.",
    ],
  },
  // The manual dev build still identifies as 0.5.0. Keeping this preview entry
  // lets the final cross-platform smoke test exercise the exact 1.0 copy.
  { version: "0.5.0", displayVersion: "1.0", previewForVersion: "1.0.0", introduction: "What’s New in Prism 1.0", highlights: prismOneHighlights },
  { version: "1.0.0", introduction: "What’s New in Prism 1.0", highlights: prismOneHighlights },
];

function versionParts(version: string) {
  return version.replace(/^v/, "").split(".").map((part) => Number.parseInt(part, 10) || 0);
}

export function compareVersions(left: string, right: string) {
  const leftParts = versionParts(left);
  const rightParts = versionParts(right);
  const length = Math.max(leftParts.length, rightParts.length);

  for (let index = 0; index < length; index += 1) {
    const difference = (leftParts[index] ?? 0) - (rightParts[index] ?? 0);
    if (difference !== 0) return difference;
  }

  return 0;
}

export function getCurrentReleaseNotes(currentVersion: string) {
  return WHATS_NEW_RELEASES.find((release) => compareVersions(release.version, currentVersion) === 0) ?? null;
}

export function getUnreadReleaseNotes(currentVersion: string, lastSeenVersion: string) {
  if (!lastSeenVersion) return getCurrentReleaseNotes(currentVersion) ? [getCurrentReleaseNotes(currentVersion)!] : [];

  const unreadReleases = WHATS_NEW_RELEASES
    .filter((release) => compareVersions(release.version, lastSeenVersion) > 0 && compareVersions(release.version, currentVersion) <= 0)
    .filter((release) => !release.previewForVersion || !WHATS_NEW_RELEASES.some((candidate) => candidate.version === release.previewForVersion && compareVersions(candidate.version, currentVersion) <= 0));

  return unreadReleases.sort((left, right) => compareVersions(right.version, left.version));
}
