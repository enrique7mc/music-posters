# Music Posters - Setup Guide

This guide walks you through setting up Music Posters (Playlistd) from scratch.

> **Which platform should I set up?** The **Spotify path is currently broken** by
> Spotify's February 2026 Web API changes (Development Mode now requires the app
> owner's Premium, plus removed endpoints). **Apple Music is the working
> platform.** If you only want a working app, set up **Apple Music + Gemini or Claude** and
> skip the Spotify steps. See [SPOTIFY_MIGRATION.md](SPOTIFY_MIGRATION.md).

## What you need

Pick based on what you want to run:

| Goal                       | Required                                          |
| -------------------------- | ------------------------------------------------- |
| Working app (recommended)  | Node.js 24, Apple Developer account, LLM API key  |
| Spotify (currently broken) | Node.js 24, Spotify account, Google Cloud account |
| Best image analysis        | add Google Cloud Vision (for `hybrid` mode)       |

Image analysis is chosen with `IMAGE_ANALYSIS_PROVIDER`:

- `hybrid` (recommended) — Vision OCR + LLM ranking. Needs Vision credentials **and**
  the key for `LLM_PROVIDER`.
- `gemini` — Gemini vision only. Needs `GEMINI_API_KEY`.
- `claude` — Claude vision only. Needs `ANTHROPIC_API_KEY`.
- `vision` — OCR only, no ranking. Needs Google Cloud Vision.

`LLM_PROVIDER` (`gemini` by default, or `claude`) selects the model for `hybrid`
analysis and for the **hidden gems** in personalization. An LLM key is recommended
regardless of the image-analysis mode.

## 1. Install Dependencies

```bash
npm install
```

## 1b. Run with no credentials at all (fastest path)

If you just want the app running — to work on the UI, or because Spotify is blocked
and you don't have a paid Apple Developer membership — you need **no credentials**:

```env
DEV_MODE=true
```

Then `npm run dev` and open **http://127.0.0.1:3000**. A floating dev panel appears;
toggle **skipAuth** (which auto-enables `dryRunPlaylist` + `mockTrackSearch`, so a
fake token can never reach a real API) and **mockAnalysis**. The full
upload → review-artists → review-tracks → success flow runs against mock data with
no external calls.

Add an LLM key + `IMAGE_ANALYSIS_PROVIDER=gemini` or `claude` (§3) and switch
`mockAnalysis` off to analyze real posters — that still needs no music platform.

> The dev endpoints are loopback-only, and env vars are read at process start:
> restart `npm run dev` after editing `.env`.

## 2. Set Up Apple Music (recommended — the working platform)

Apple Music needs three credentials from the
[Apple Developer Portal](https://developer.apple.com/account/resources/authkeys/list)
(requires a paid Apple Developer membership).

### 2.1 Create a MusicKit key

1. Go to **Certificates, Identifiers & Profiles → Keys**.
2. Create a new key, enable **MusicKit**, and download the `.p8` private key file
   (you can only download it once).
3. Note the **Key ID** (shown next to the key).
4. Note your **Team ID** (top-right of the developer account, or under Membership).

### 2.2 Add the credentials to `.env`

```env
APPLE_MUSIC_TEAM_ID=your_apple_team_id
APPLE_MUSIC_KEY_ID=your_apple_music_key_id
# Paste the full PEM contents of the .p8 file, with literal \n for newlines:
APPLE_MUSIC_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\nMIGT...\n-----END PRIVATE KEY-----"
# Generate with: openssl rand -hex 32
DRAFT_OWNER_SECRET=replace_with_a_random_64_character_hex_value
```

The server signs a short-lived **developer token** (ES256 JWT) from these. The
**Music User Token** is obtained in the browser via MusicKit JS when the user
connects, and stored in an httpOnly cookie. `DRAFT_OWNER_SECRET` creates an
opaque, account-specific fingerprint for client-side playlist drafts because
Apple Music exposes a storefront rather than a unique profile ID. If omitted,
the server safely falls back to the already-required Apple private key; a
dedicated random value is recommended so the two secrets can rotate independently.

> Apple Music authorization requires the browser host to match `NEXTAUTH_URL`.
> Use `127.0.0.1`, not `localhost`, or `store-token` returns `403 Invalid origin`.

## 3. Set Up an LLM: Gemini or Claude (recommended)

The LLM powers image ranking and the hidden-gems recommendations. You need one of
the two. To switch later, set the other API key, change these
variables, then restart (or redeploy):

- `LLM_PROVIDER` — the hidden gems, and posters in `hybrid` mode.
- `IMAGE_ANALYSIS_PROVIDER` — posters, only if it is `gemini` or `claude`. That value
  selects the poster model directly and ignores `LLM_PROVIDER`.

### Gemini

1. Visit https://ai.google.dev and sign in.
2. Create or select a project and generate an **API key**.
3. Add it to `.env`:

   ```env
   LLM_PROVIDER=gemini
   GEMINI_API_KEY=your_gemini_api_key
   IMAGE_ANALYSIS_PROVIDER=hybrid   # or 'gemini'
   ```

### Claude

1. Visit https://platform.claude.com and sign in.
2. Create an **API key**.
3. Add it to `.env`:

   ```env
   LLM_PROVIDER=claude
   ANTHROPIC_API_KEY=your_anthropic_api_key
   IMAGE_ANALYSIS_PROVIDER=hybrid   # or 'claude'
   ```

Without a key for the selected LLM, personalization degrades to loved-only (no
gems), `hybrid` falls back to OCR with no ranking, and `gemini`/`claude` analysis
fails. See [Cost Considerations](#cost-considerations) for prices.

## 4. Set Up Google Cloud Vision API (for `vision` or `hybrid`)

Skip this if you use `IMAGE_ANALYSIS_PROVIDER=gemini` or `claude`.

### 4.1 Create a project and enable billing

1. Go to [Google Cloud Console](https://console.cloud.google.com).
2. Create or select a project and enable billing (required for Vision).

### 4.2 Enable the Vision API

1. **APIs & Services → Library**, search "Cloud Vision API", click **Enable**.

### 4.3 Create a service account key

1. **APIs & Services → Credentials → Create Credentials → Service Account**.
2. Name it (e.g. `music-posters-vision`) and grant **Cloud Vision API User**.
3. Open the service account → **Keys → Add Key → Create New Key → JSON**.
4. Rename the downloaded file to `google-credentials.json` and move it to the
   project root.
5. Point `.env` at it:

   ```env
   GOOGLE_APPLICATION_CREDENTIALS=./google-credentials.json
   ```

   **Or** paste the JSON inline instead of using a file — `src/lib/ocr.ts` prefers
   this when set, and it's the easier option on Vercel (no file to upload):

   ```env
   GOOGLE_CREDENTIALS_JSON={"type":"service_account","project_id":"...",...}
   ```

## 5. Set Up Spotify (optional — currently broken)

> The Spotify path won't create playlists until both the owner reconnects Premium
> and the removed endpoints are migrated. These steps are kept for reference.

1. Go to the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard).
2. Create an app. Set the Redirect URI to
   `http://127.0.0.1:3000/api/auth/spotify/callback`.
3. Copy the **Client ID** and **Client Secret** into `.env`:

   ```env
   SPOTIFY_CLIENT_ID=your_spotify_client_id
   SPOTIFY_CLIENT_SECRET=your_spotify_client_secret
   SPOTIFY_REDIRECT_URI=http://127.0.0.1:3000/api/auth/spotify/callback
   ```

## 6. Configure Environment Variables

```bash
cp .env.example .env
```

A complete `.env` for the recommended (Apple Music + hybrid) setup:

```env
# Apple Music (the working platform)
APPLE_MUSIC_TEAM_ID=your_apple_team_id
APPLE_MUSIC_KEY_ID=your_apple_music_key_id
APPLE_MUSIC_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----"
DRAFT_OWNER_SECRET=replace_with_a_random_64_character_hex_value

# Image analysis: 'vision' | 'gemini' | 'claude' | 'hybrid'
IMAGE_ANALYSIS_PROVIDER=hybrid
LLM_PROVIDER=gemini                                        # or 'claude'
GEMINI_API_KEY=your_gemini_api_key                         # or ANTHROPIC_API_KEY
GOOGLE_APPLICATION_CREDENTIALS=./google-credentials.json   # needed for vision/hybrid

# Tour setlists (optional): the "Prefer tour setlists" toggle
SETLISTFM_API_KEY=your_setlistfm_api_key

# Spotify (optional, currently broken)
SPOTIFY_CLIENT_ID=your_spotify_client_id
SPOTIFY_CLIENT_SECRET=your_spotify_client_secret
SPOTIFY_REDIRECT_URI=http://127.0.0.1:3000/api/auth/spotify/callback

# Next.js
# NEXTAUTH_URL is used only by the Apple Music CSRF origin check
# (src/pages/api/auth/apple-music/store-token.ts). Omit it if you're not using
# Apple Music. Must be 127.0.0.1, not localhost.
NEXTAUTH_URL=http://127.0.0.1:3000

# Dev panel (never set true in production)
DEV_MODE=false
```

> **`SETLISTFM_API_KEY` is optional.** It powers "Prefer tour setlists" on
> Review Artists. Request a key at <https://www.setlist.fm/settings/api>. The free
> key is for **non-commercial use only**, and the app MUST show the setlist.fm
> attribution link wherever it uses the data (the review-tracks chips do this).
> The maintainer's key is shared with the concert-history project (16 req/s,
> 50,000 calls/day); this app limits itself to 4 req/s, 2 in flight. Without the
> key, in-scope artists fall back to the regular selection and the track review
> shows one warning. Check a key and see what the feature would pick with
> `node --env-file=.env scripts/probe-setlists.mjs "Turnstile" "Daft Punk"`.

> **`NEXTAUTH_SECRET` is not needed.** Despite the name, this app doesn't use
> NextAuth (it isn't a dependency) — the only reference to the variable anywhere is
> `src/test/setup.ts`. Nothing in production reads it.

> Environment variables are read when the Node process starts — restart
> `npm run dev` after editing `.env`.

## 7. Verify Setup

For the recommended setup, confirm:

- ✅ MusicKit key created; `APPLE_MUSIC_TEAM_ID` / `KEY_ID` / `PRIVATE_KEY` set
- ✅ `DRAFT_OWNER_SECRET` set to an independent random value (recommended)
- ✅ `LLM_PROVIDER` and its API key set, and `IMAGE_ANALYSIS_PROVIDER` chosen
- ✅ `google-credentials.json` in the project root, **or** `GOOGLE_CREDENTIALS_JSON`
  set inline (if using `vision`/`hybrid`)
- ✅ `NEXTAUTH_URL=http://127.0.0.1:3000` (Apple Music origin check)

## 8. Run the Development Server

```bash
npm run dev
```

Open **http://127.0.0.1:3000** (not `localhost` — the Apple Music origin check and
Spotify OAuth both require `127.0.0.1`).

## 9. Test the Application

1. On the landing page, choose **Apple Music** and connect (authorize in the
   MusicKit prompt).
2. Upload a festival poster (search an image site for "Coachella poster").
3. On **Review Artists**, watch the **"Personalized for you"** header appear with
   the artists you already love and hidden gems (give it ~10s).
4. Click **Search Tracks & Continue**, review the tracks, and create the playlist.
5. Check your Apple Music library for the new playlist.

To exercise the UI without real credentials, set `DEV_MODE=true` and use the dev
panel — see
[docs/howto-personalization.md](docs/howto-personalization.md#test-without-an-apple-account-dev-mode).

## Troubleshooting

### "403 Invalid origin" when connecting Apple Music

- The browser host must match `NEXTAUTH_URL`. Use `http://127.0.0.1:3000` and set
  `NEXTAUTH_URL=http://127.0.0.1:3000`.

### Apple Music developer-token errors

- Verify `APPLE_MUSIC_TEAM_ID`, `APPLE_MUSIC_KEY_ID`, and `APPLE_MUSIC_PRIVATE_KEY`
  are set. The private key must be the full PEM with `\n`-escaped newlines.

### The personalization header never appears

- It runs on **Apple Music only**, and only when the lineup overlaps your library.
  See [docs/howto-personalization.md → Troubleshooting](docs/howto-personalization.md#troubleshooting).

### "Failed to analyze image"

- `gemini`/`claude`: check that provider's API key and credits. `hybrid` with no
  ranking: check the `LLM_PROVIDER` key and credits. `vision`/`hybrid`: check
  `google-credentials.json` exists, Vision API is enabled, and billing is on.

### "Could not find any tracks"

- The analyzer may have extracted non-artist text, or the lineup didn't match the
  catalog. Try a clearer poster; check the server console for per-artist matches.

### Spotify OAuth / "INVALID_CLIENT: Invalid redirect URI"

- Use `127.0.0.1` (not `localhost`) and make the redirect URI match **exactly** in
  both `.env` and the Spotify Dashboard. (Spotify playlist creation is currently
  broken regardless — see the banner above.)

## Production Deployment (Vercel)

1. Push to GitHub (`.env` and `google-credentials.json` stay in `.gitignore`).
2. Import the repo in [Vercel](https://vercel.com).
3. Add every variable from your `.env` in the Vercel dashboard. For
   `GOOGLE_APPLICATION_CREDENTIALS`, paste the JSON contents as the value (or use
   Vercel's file feature).
4. Update `SPOTIFY_REDIRECT_URI` and `NEXTAUTH_URL` to the production URL, and add
   the production redirect URI in the Spotify Dashboard.
5. Turn the Cloudflare proxy **on** for the `playlistd` DNS record before you deploy,
   and keep it on. The app refuses requests that did not pass the Cloudflare Access
   login (see `ARCHITECTURE.md`), so without the proxy every visitor gets a 403.
6. Deploy. Production runs at `https://playlistd.xemc.dev`.
7. Add or remove testers in the "Playlistd" application in Cloudflare Zero Trust.

To run a production build on your computer, turn the login check off:
`npm run build && VERCEL_ENV=development npm start`.

### Viewing production logs

- **Vercel Dashboard** (recommended): vercel.com → playlistd → Logs tab. Supports
  historical logs, filtering by host/route/status, and expanding individual requests
  to see all console output. Filter by host `playlistd.xemc.dev` for production
  traffic.
- **Vercel CLI** (`npx vercel logs <deployment-url>`): streams **new** logs only — it
  does not fetch history. Start the stream before triggering the request. Get the
  deployment URL from `npx vercel ls` (the CLI does not accept the custom domain).

## Cost Considerations

- **Apple Music API / Spotify API:** free (a paid Apple Developer membership is
  required to issue MusicKit keys).
- **Gemini:** ~$0.0001 per poster analysis.
- **Claude (Opus 5.6):** about $0.08 for a 50-artist poster and $0.01 for each
  hidden-gems request, measured in December 2026.
- **Google Vision:** first 1,000 requests/month free, then $1.50 per 1,000.

## Next Steps

- [QUICKSTART.md](QUICKSTART.md) — condensed setup
- [docs/](docs/README.md) — deep docs, including the personalization feature
- [TESTING.md](TESTING.md) — full test checklist
- [ARCHITECTURE.md](ARCHITECTURE.md) — system design
