// ============================================================================
// Music Platform Types
// ============================================================================

export type MusicPlatform = 'spotify' | 'apple-music';

export interface PlatformUser {
  id: string;
  displayName: string;
  email?: string;
  platform: MusicPlatform;
}

// ============================================================================
// Artist Types
// ============================================================================

/**
 * User-taste relationship to an artist, derived from the authed user's library.
 * - 'loved': the lineup artist is already in the user's library (fuzzy match).
 * - 'gem':   the user doesn't know them, but they're a likely taste match
 *            (surfaced by the LLM, seeded from the loved set).
 * Populated by POST /api/personalize. Prefixed to avoid colliding with the
 * existing `reasoning` field (which explains the visual-prominence weight).
 */
export type Affinity = 'loved' | 'gem';

/**
 * How the artist lineup entered the flow.
 * - 'poster': extracted from an uploaded poster image via /api/analyze
 * - 'text':   typed manually on /upload (one artist per line)
 *
 * Stored alongside the lineup in sessionStorage (`inputSource`). Sessions
 * without the field are treated as poster input. This is deliberately
 * separate from `AnalyzeResponse.provider`, which only describes the
 * image-analysis method and does not apply to text entry.
 */
export type ArtistInputSource = 'poster' | 'text';

export interface Artist {
  name: string;
  weight?: number; // 1-10 prominence score (populated by the LLM, undefined for Vision)
  tier?: 'headliner' | 'sub-headliner' | 'mid-tier' | 'undercard'; // Visual tier
  reasoning?: string; // Why this weight was assigned
  spotifyId?: string;
  affinity?: Affinity; // User-taste tag (loved/gem); undefined = untagged
  affinityConfidence?: number; // 0-1 match/recommendation confidence
  affinityReason?: string; // Why this is a gem (or how the loved match was made)
  affinityLinkedTo?: string[]; // Loved/seed artist names a gem was linked to
}

/**
 * Which analysis method read the poster (IMAGE_ANALYSIS_PROVIDER). `gemini` and
 * `claude` read the image alone; `hybrid` adds Vision OCR to the LLM_PROVIDER model.
 */
export type AnalysisProvider = 'vision' | 'gemini' | 'claude' | 'hybrid';

export interface AnalyzeResponse {
  artists: Artist[]; // Changed from string[] to support Vision (no weights), Gemini/Claude (weighted), and Hybrid (weighted with OCR)
  rawText: string;
  provider: AnalysisProvider;
  posterThumbnail?: string; // Optional: base64 encoded 300x300 JPEG thumbnail for playlist cover
  eventName?: string; // Extracted festival/event name from poster (not with Vision alone)
}

export interface CreatePlaylistResponse {
  playlistUrl: string;
  playlistId: string;
  tracksAdded: number; // Tracks the platform accepted (≤ tracksRequested)
  tracksRequested: number; // Tracks the client sent
  tracksVerified: number | null; // Read back from the platform; null when not checked
  partial: boolean; // True when a batch failed after retries and tracks are missing
}

export interface PersonalizeResponse {
  artists: Artist[]; // Lineup with affinity fields merged in (loved/gem tags)
  lovedCount: number;
  gemCount: number;
  degraded: boolean; // True if a sub-step failed; client should hide the loved/gems UI
}

export interface SpotifyTokens {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}

export interface SpotifyUser {
  id: string;
  display_name: string;
  email: string;
}

export interface Track {
  name: string;
  id: string; // Platform-specific track ID
  uri?: string; // Spotify URI (e.g., spotify:track:xxx) - optional for Apple Music
  artist: string;
  artistId: string;
  album: string;
  albumArtwork: string | null; // URL to album image
  duration: number; // Duration in milliseconds
  previewUrl: string | null; // 30-second preview URL (may be null)
  platformUrl: string; // Direct link to track on the platform
  platform: MusicPlatform; // Which platform this track is from
  source?: 'setlist'; // Set when the track comes from the artist's Typical Set (tour setlist)
}

/**
 * An artist whose tracks came from their Typical Set (Setlist.fm). `url` is the
 * setlist.fm page of the newest show; the UI MUST show it as an attribution
 * link (Setlist.fm API terms).
 */
export interface SetlistArtistInfo {
  artist: string; // Name as requested (from the poster / user list)
  latestDate: string; // ISO yyyy-MM-dd of the newest Qualifying Setlist
  venue: string;
  city: string;
  tour?: string;
  url: string;
  setSize: number; // Songs in the Typical Set
  resolved: number; // Of those, songs found on the platform
}

export interface SearchTracksResponse {
  tracks: Track[];
  artistsSearched: number;
  tracksFound: number;
  warnings?: string[];
  setlistArtists?: SetlistArtistInfo[];
}

export type TrackSelectionMode = 'popular' | 'balanced' | 'deep-cuts';
