# Architecture Overview

Music Posters (Playlistd) turns a festival poster image or a manually entered
artist list into a music playlist. It is a stateless Next.js app: no database,
OAuth tokens in httpOnly cookies, all work synchronous. Since V1 it has grown a
second music platform (Apple Music), three image-analysis providers, a review
screen, and user-aware recommendations.

> **Spotify status:** the Spotify path is broken by Spotify's February 2026 Web
> API changes (Premium-gated Development Mode + removed endpoints). **Apple Music
> is the working platform.** See [SPOTIFY_MIGRATION.md](SPOTIFY_MIGRATION.md).

## System Architecture

```
┌──────────────────────────────────────────────────────────────────────┐
│                          Frontend (Next.js Pages)                      │
│  index → upload → review-artists → review-tracks → success            │
│  (platform select) (image/text) (loved/gems, edit) (track edit)       │
└───────────────┬───────────────────────────────────────┬──────────────┘
                │ HTTP (axios)                            │ httpOnly cookie auth
┌───────────────▼───────────────────────────────────────▼──────────────┐
│                      Backend (Next.js API Routes)                      │
│                                                                        │
│  /api/auth/*       /api/analyze     /api/personalize   /api/search-    │
│  spotify + apple   image → ranked   lineup → loved +   tracks          │
│                    Artist[]         gems (Apple only)   Artist[]→Track[]│
│                                                        /api/create-     │
│                                                         playlist        │
└──────┬───────────────┬────────────────┬──────────────────┬───────────┘
       │               │                │                  │
┌──────▼──────┐ ┌──────▼───────┐ ┌──────▼───────┐ ┌────────▼──────────┐
│ Spotify     │ │ Image analysis│ │ LLM: Gemini  │ │ Music platform    │
│ OAuth +     │ │ Vision (OCR)  │ │ or Claude     │ │ Spotify Web API   │
│ Apple Music │ │ LLM (AI)      │ │ (gem engine)  │ │ Apple Music API   │
│ MusicKit JS │ │ Hybrid        │ │               │ │ search/tracks/    │
│             │ │               │ │               │ │ playlists/library │
└─────────────┘ └───────────────┘ └───────────────┘ └───────────────────┘
```

## Data Flow

### 1. Authentication (auth-first)

The user picks a platform on the landing page, then authenticates before
uploading. Two flows:

**Spotify (OAuth 2.0):**

```
Choose Spotify → GET /api/auth/spotify/login (sets state cookie, redirects)
  → Spotify consent → GET /api/auth/spotify/callback (validates state,
    exchanges code for tokens) → httpOnly cookies → /upload
```

**Apple Music (MusicKit JS):**

```
MusicKit init uses GET /api/auth/apple-music/developer-token (ES256 JWT)
  → user authorizes in MusicKit → client posts the Music User Token to
    POST /api/auth/apple-music/store-token (origin-checked) → httpOnly cookie → /upload
```

A `music_platform` cookie records which platform is active. `src/lib/auth.ts`
exposes platform-agnostic helpers (`getAuthenticatedPlatform`,
`getPlatformAccessToken`) plus dev-mode wrappers. `GET /api/auth/login` and
`/api/auth/callback` are thin redirects to the Spotify routes (legacy aliases).

### 2. Lineup input

```
/upload → choose one input path:
  Upload poster → POST /api/analyze (formidable, bodyParser off, 10MB cap)
    → branch on IMAGE_ANALYSIS_PROVIDER:
         vision → Google Vision OCR + heuristic filtering (no ranking)
         gemini | claude → that LLM reads the image, with weight/tier ranking
         hybrid → Vision OCR text + LLM_PROVIDER analysis (ranking + completeness)
    → Artist[] (name, optional weight/tier/reasoning) + rawText + provider

  Enter artists → browser-only newline parsing and validation
    → Artist[] (name only) → review-artists (skips /api/analyze)
```

Provider configuration is documented in [SETUP.md](SETUP.md); implementation
details live in `src/lib/ocr.ts`, `src/lib/llm-image-analyzer.ts`, and
`src/lib/hybrid-analyzer.ts`. Every LLM call goes through `src/lib/llm.ts`, which
holds the Gemini and Claude clients. Manual entry is parsed by
`src/lib/artist-text.ts`; it reuses the existing review and track-search flow
and adds no API endpoint. How the lineup entered the flow is recorded in the
playlist draft (below).

### 2b. Playlist draft (single-tab progress persistence)

In-progress work — the source lineup, artist-review edits, and track-review
state — is persisted client-side so Upload → Review Artists → Review Tracks
survives page remounts, browser Back/Forward, and refreshes in the same tab.
`src/lib/playlist-draft.ts` owns the whole contract:

- **Storage:** one versioned key, `playlistd:playlist-draft:v1`, in
  `sessionStorage` only. No database, no server-side draft, no persistence
  after the tab closes. The legacy per-key flow values (`artists`,
  `analysisProvider`, `posterThumbnail`, `eventName`, `tracks`,
  `trackWarnings`, `inputSource`) are obsolete; they are removed by the
  draft's clear/save paths and read nowhere else.
- **Ownership:** the draft records `owner.userId` + `owner.platform`. For Apple
  Music, `owner.userId` is an opaque server-derived HMAC of the Music User Token,
  never the shared storefront returned by the profile adapter. A draft belonging
  to a different credential/platform is cleared on read, never shown. OAuth
  tokens stay in httpOnly cookies and are never part of the draft.
- **Validation:** parsed JSON, the version, and required nested values are
  validated before use; a malformed or unknown-version draft is cleared and
  treated as absent. Writes are verified by read-back and return typed
  results; a failed navigation-gating write blocks the navigation with the
  browser-storage error.
- **Restoration:** Upload restores the manual text or the analyzed poster
  result (thumbnail or placeholder — never a re-analysis and never the
  original `File`); Review Artists restores the working list, removals,
  affinity annotations, count modes, staged bulk inputs, and selection mode;
  Review Tracks restores tracks, exact selected IDs, warnings, and the
  playlist name. Card/list view is a `localStorage` preference, not draft
  state. All pages wait for auth + hydration before redirecting for missing
  prerequisites.
- **Personalization:** a completed or degraded result is stored on the draft
  and restored without another `/api/personalize` call; an interrupted
  (in-flight/failed) request is not persisted and retries on return.
- **Track-result reuse:** `/api/search-tracks` inputs (ordered artists incl.
  affinity, count mode, selection mode, active count map) are hashed into a
  deterministic fingerprint stored with the results. Continue reuses stored
  results when the fingerprint matches — no new API call — and preserves
  selections, warnings, and the user-edited playlist name. Any material
  change performs one new search, selects all returned tracks, and keeps the
  edited name. Upstream edits never eagerly delete downstream results.
- **Reset lifecycle:** the aggregate draft is cleared only by Start over
  (user-confirmed, `router.replace('/upload')`, clears flow keys but never
  auth cookies, `returnAfterAuth`, theme, or `trackViewMode`), by `/success`
  on mount, by successful logout, and by owner mismatch / malformed payloads.
  Destructive source changes on Upload (new poster, replacing an analyzed
  poster, switching away from a populated input method) use the same
  confirmation. Completed stepper steps link back to their pages; future
  steps stay non-interactive. Back navigation is navigation-only and never
  clears draft state.

### 3. Personalization — loved + hidden gems (Apple Music)

```
review-artists mounts → POST /api/personalize (once, Apple Music only)
  → scan the user's library (getLibraryArtists, paginated/capped/partial-success)
  → match lineup ∩ library (similarity ≥ 0.85) → tag LOVED
  → seed the LLM with the loved set → rank unknown lineup → sanitize → tag GEM
  → return annotated Artist[] + lovedCount + gemCount + degraded
Client merges affinity fields by name (preserving edits) and shows the
"Personalized for you" header. Continue is blocked while this is in flight.
```

This is the headline v0.2.0 feature. Full docs:
[docs/reference-personalization.md](docs/reference-personalization.md) and
[docs/explanation-personalization.md](docs/explanation-personalization.md).

### 4. Track search + playlist creation

```
Continue → POST /api/search-tracks (Artist[] + track-count + selection options)
  → per-artist track count from tier / per-artist overrides
  → per-artist selection mode from affinity:
       loved → deep-cuts, gem → popular, untagged → global mode
  → search each artist + fetch tracks (rate-limited batches) → Track[]
  → "Prefer tour setlists" (optional setlistArtistNames): Setlist.fm lookups
     start with the artist search; an On Tour artist gets its Typical Set
     (see below), every other artist keeps the regular mode
review-tracks (edit, with a setlist.fm attribution chip per live-set artist) → POST /api/create-playlist (trackIds/URIs + name + cover)
  → create playlist → add tracks in chunks of 100 → playlist URL → /success
```

### 4b. Tour setlists ("Prefer tour setlists")

Terms are defined in [GLOSSARY.md](GLOSSARY.md).

- **Setlist Scope** (client, `setlistScopeNames`): the headliners of a Poster
  Lineup, or every artist of a Manual Lineup. The route rejects (400) a name that
  is not one of the request's artists.
- **Lookup** (`src/lib/setlistfm.ts`): `GET /search/setlists?artistName=` (page 2
  once when page 1 has fewer than 3 Qualifying Setlists). Limited to 4 req/s and
  2 in flight; per-instance cache 6 h (Typical Sets) / 1 h (no-setlist
  fallbacks); API errors are not cached and never fail the search.
- **Selection** (`src/lib/setlist-select.ts`, pure): a Qualifying Setlist is a
  past show with ≥ 8 performed (non-tape) songs. The MBID with the most recent
  Qualifying Setlists wins. On Tour = newest one ≤ 180 days old. Sample: up to 5
  newest within 90 days of it. Songs played at ≥ 50% of the sample, in median
  position.
- **Resolution** (`buildSetlistTracks` in `music-platform/index.ts`): match each
  title to the Apple top-song pool first, then `searchArtistSong` one song at a
  time (500 ms apart) inside the artist's batch slot. A cover resolves only to the
  artist's own recording, else it is dropped (not counted). Under 50% resolved →
  fallback. Count = max(resolved songs, the artist's count); a short set is topped
  up from the pool with the artist's regular (affinity-derived) mode.
- **Fallback reasons** (logged as `[setlist] <artist>: fallback (<reason>)`):
  `not-on-tour`, `no-match`, `low-resolution`, `api-error:<status>`, `no-key`,
  `unsupported-platform` (Spotify).
- **Terms:** the free Setlist.fm key is non-commercial only; the review-tracks
  chip links to the newest setlist's `url` (no `nofollow`).

## Technology Stack

### Frontend

- **Framework:** Next.js 16 (Pages Router) + React 18 + TypeScript
- **Styling:** Tailwind CSS; **motion:** framer-motion
- **HTTP:** axios (`src/lib/api-client.ts`)
- **Apple Music:** MusicKit JS (client-side authorization)

### Backend

- **Runtime:** Node.js on Next.js API Routes (serverless)
- **Validation:** Zod (`src/lib/validation.ts`)
- **File uploads:** Formidable; image processing: sharp (poster thumbnails)
- **Auth tokens:** httpOnly cookies (`cookie`); Apple developer token: jsonwebtoken (ES256)
- **Rate limiting:** in-memory LRU (`src/lib/rate-limit.ts`, `lru-cache`)

### External services

- **Google Cloud Vision API** — OCR text extraction (`vision`, `hybrid`)
- **Google Gemini 3.6 Flash or Anthropic Claude Opus 5.6** — image ranking and the gem
  engine; `LLM_PROVIDER` selects one
- **Spotify Web API** — auth, search, playlists (currently broken; see above)
- **Apple Music API** — catalog search, top songs, library scan, playlists
- **Setlist.fm API** — recent setlists for "Prefer tour setlists" (optional)

### Tooling

- **Tests:** Vitest + Testing Library + MSW (`npm run test`)
- **Lint/format:** ESLint + Prettier; Husky + lint-staged pre-commit
- **Deploy:** Vercel (serverless functions)

## API Endpoints

### Authentication

- `GET /api/auth/login` — redirect to Spotify login (legacy alias)
- `GET /api/auth/callback` — redirect to Spotify callback (legacy alias)
- `GET /api/auth/spotify/login` — start Spotify OAuth (sets state cookie)
- `GET /api/auth/spotify/callback` — finish Spotify OAuth, set cookies
- `GET /api/auth/apple-music/developer-token` — ES256 developer JWT for MusicKit
- `POST /api/auth/apple-music/store-token` — store the Music User Token (origin-checked)
- `GET /api/auth/me` — current user (platform-aware) or `401`
- `POST /api/auth/logout` — clear all auth cookies

### Features

- `POST /api/analyze` — image → ranked `Artist[]` (`vision` | `gemini` | `claude` | `hybrid`)
- `POST /api/personalize` — lineup → affinity-tagged `Artist[]` (Apple Music)
- `POST /api/search-tracks` — `Artist[]` → `Track[]` (affinity-driven selection)
- `POST /api/create-playlist` — track IDs/URIs → playlist (Spotify or Apple Music)
- `POST /api/preview-cover` — generate a playlist cover thumbnail from the poster
- `GET /api/health` — health check

### Dev mode (only when `DEV_MODE=true` and `NODE_ENV !== production`)

- `GET/POST /api/dev/config` — read/update runtime dev toggles
- `POST /api/dev/mock-session` — fabricate a mock session

## Environment Variables

| Variable                                      | Description                                  | Used by                  |
| --------------------------------------------- | -------------------------------------------- | ------------------------ |
| `SPOTIFY_CLIENT_ID` / `SPOTIFY_CLIENT_SECRET` | Spotify app credentials                      | Spotify auth             |
| `SPOTIFY_REDIRECT_URI`                        | OAuth callback (use `127.0.0.1`)             | Spotify auth             |
| `APPLE_MUSIC_TEAM_ID`                         | Apple Developer Team ID                      | Apple Music              |
| `APPLE_MUSIC_KEY_ID`                          | MusicKit private key ID                      | Apple Music              |
| `APPLE_MUSIC_PRIVATE_KEY`                     | PEM private key (`\n`-escaped)               | Apple Music              |
| `DRAFT_OWNER_SECRET`                          | playlist-draft HMAC secret                   | Apple Music drafts       |
| `IMAGE_ANALYSIS_PROVIDER`                     | `vision` \| `gemini` \| `claude` \| `hybrid` | image analysis           |
| `LLM_PROVIDER`                                | `gemini` (default) \| `claude`               | `hybrid`, gems           |
| `GOOGLE_APPLICATION_CREDENTIALS`              | path to Vision service-account JSON          | `vision`, `hybrid`       |
| `GEMINI_API_KEY`                              | Google AI Studio key                         | when Gemini is selected  |
| `ANTHROPIC_API_KEY`                           | Claude API key                               | when Claude is selected  |
| `NEXTAUTH_URL` / `NEXTAUTH_SECRET`            | app base URL / session secret                | app                      |
| `SETLISTFM_API_KEY`                           | Setlist.fm key (non-commercial)              | tour setlists (optional) |
| `DEV_MODE`                                    | enable the dev panel (never in prod)         | dev only                 |

Full setup walkthrough: [SETUP.md](SETUP.md).

## File Structure

```
src/
├── pages/
│   ├── api/
│   │   ├── auth/
│   │   │   ├── login.ts, callback.ts, logout.ts, me.ts   # Spotify aliases + session
│   │   │   ├── spotify/{login,callback}.ts               # Spotify OAuth
│   │   │   └── apple-music/{developer-token,store-token}.ts
│   │   ├── analyze.ts            # image → Artist[]
│   │   ├── personalize.ts        # lineup → loved/gems (Apple Music)
│   │   ├── search-tracks.ts      # Artist[] → Track[]
│   │   ├── create-playlist.ts    # tracks → playlist
│   │   ├── preview-cover.ts      # poster → cover thumbnail
│   │   ├── health.ts
│   │   └── dev/{config,mock-session}.ts
│   ├── index.tsx                 # landing + platform selector
│   ├── upload.tsx                # poster upload or manual artist entry
│   ├── review-artists.tsx        # ranked lineup + personalization header
│   ├── review-tracks.tsx         # track review/edit
│   └── success.tsx
├── lib/
│   ├── auth.ts, apple-music-auth.ts        # cookies + Apple developer token
│   ├── llm.ts                              # Gemini + Claude clients, LLM_PROVIDER
│   ├── ocr.ts, llm-image-analyzer.ts, llm-response-parser.ts, hybrid-analyzer.ts  # image analysis
│   ├── artist-text.ts                         # browser-safe manual-lineup parser
│   ├── playlist-draft.ts, track-counts.ts   # session draft + shared count types
│   ├── personalize.ts, artist-match.ts     # loved + gems engine
│   ├── music-platform/                     # platform abstraction
│   │   ├── types.ts, index.ts              # MusicPlatformService + orchestration
│   │   ├── spotify-platform.ts, apple-music-platform.ts
│   ├── validation.ts, rate-limit.ts, error-utils.ts
│   ├── cover-generator.ts, dev-mode.ts, mock-data.ts, constants.ts
├── components/   # ui/, layout/, features/ (incl. ArtistTextInput), dev/
├── contexts/AuthContext.tsx
├── types/index.ts
└── styles/globals.css
```

## Security Considerations

### Site login (Cloudflare Access)

- The production site is private. Cloudflare Access asks for an email code before
  a request reaches Vercel.
- `src/proxy.ts` verifies the `Cf-Access-Jwt-Assertion` token (signature,
  issuer, audience, expiry) on **every** path and answers 403 without a valid one.
  This stops visitors who connect to Vercel directly.
- `next dev` and Vercel previews skip the check. Vercel Authentication protects the
  previews. An unknown environment fails closed.
- The issuer and audience are constants in `src/lib/cf-access.ts`. If you create the
  Access application again, update `ACCESS_AUDIENCE`, or every visitor gets a 403.

### Authentication

- **httpOnly cookies** for all tokens (no `localStorage`); `secure` in production;
  `sameSite=lax` for CSRF; OAuth `state` parameter on Spotify.
- Apple `store-token` enforces an **origin check** (must match `NEXTAUTH_URL`).
- Apple developer token is an ES256 JWT minted server-side and cached.

### Personalization-specific hardening

- `POST /api/personalize` **strips client-supplied affinity** — the server is the
  sole authority on loved/gem.
- LLM gem output is **untrusted**: names are allowlisted to the submitted
  lineup, fields stripped, confidence clamped, results deduped/capped, and the
  reason text is sanitized (control / zero-width / bidi chars) and length-capped
  before reaching the DOM.
- The Apple library scan **refuses any non-Apple pagination `next` URL** so the
  developer + user tokens can't be exfiltrated, and **redacts axios errors** so
  those tokens never reach logs.

### Data privacy

- **No database, no persistence, no analytics.** Uploaded images are deleted after
  processing. The library scan and LLM calls happen per-request and nothing is
  stored server-side. The only client-side state is the single-tab playlist draft
  (`sessionStorage`, `playlistd:playlist-draft:v1`), which holds lineup/review
  data only — never OAuth tokens (those stay in httpOnly cookies) — and dies with
  the tab.

### Input validation

- Zod schemas validate every API body; uploads are checked by magic bytes
  (`file-type`) and capped at 10MB; artist counts and name lengths are bounded.
  Manual input is also bounded and validated in the browser before entering the
  existing server-validated track-search flow.

## Rate Limiting

- **Per-route limiting** via an in-memory LRU (`RateLimitPresets`) applied after
  the auth check, so anonymous traffic can't burn legitimate users' slots.
- **Provider batching** in `searchAndGetTopTracks`: Spotify 3/batch @ 1000ms
  (180 req/min), Apple Music 5/batch @ 500ms. The Apple library scan throttles
  50ms/page and is capped at 50 pages. Setlist song searches run one at a time
  inside an artist's slot, 500ms apart.
- **Setlist.fm** (`src/lib/setlistfm.ts`): 4 request starts/s, 2 in flight, per
  instance. The key's quota is shared with another personal project.

## Scalability & Future Work

Current limits: serverless function budget (`maxDuration: 30` on personalize and
create-playlist), provider rate limits, in-memory rate-limit state (per-instance).

Deferred (see [TODOS.md](TODOS.md)): a 30s cumulative budget across the
scan + Gemini, degraded-state UX polish, Gemini taste-data consent gating,
streaming personalization, Redis caching of search results, and an async job queue
for very large posters.

## Testing

Vitest unit + integration tests live under `src/**/__tests__/`
(MSW mocks external HTTP); API route tests live in `src/test/api/` and
screen-level page tests in `src/test/pages/`, outside `src/pages/` so Next.js never treats
them as routable modules. Coverage includes the matching primitives, the
personalization engine and its hardening, affinity → track-mode selection,
the playlist-draft storage module, validation schemas, auth, the API routes,
and the page flows (upload, review-artists, review-tracks). Run with
`npm run test` (watch) or `npm run test:run` (once). See [TESTING.md](TESTING.md)
for the manual checklist.
