# Music Posters - Poster to Playlist

[![Next.js](https://img.shields.io/badge/Next.js-16-black?style=flat&logo=next.js)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.0-blue?style=flat&logo=typescript)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-CSS-38B2AC?style=flat&logo=tailwind-css)](https://tailwindcss.com/)

Turn a festival poster or a manually entered artist lineup into a Spotify or
Apple Music playlist. Upload a poster for AI extraction or type artists one per
line, then review the lineup and (on Apple Music) see which artists you already
love plus hidden gems picked for your taste.

> **Note:** The Spotify path is currently broken by Spotify's February 2026 Web
> API changes — **Apple Music is the working platform.** See
> [SPOTIFY_MIGRATION.md](SPOTIFY_MIGRATION.md) for details.

## Quick Start

See **[SETUP.md](SETUP.md)** for detailed setup instructions.

1. Install dependencies:

```bash
npm install
```

2. Set up API credentials:
   - Create a Spotify Developer App
   - Enable Google Cloud Vision API
   - Configure `.env` file

3. Run the development server:

```bash
npm run dev
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000) to see the app.

## Features

- Upload festival poster images
- Enter artists manually, one per line, without uploading a poster
- AI-powered artist extraction: Google Cloud Vision (OCR), an LLM (Gemini or
  Claude), or Hybrid (OCR + LLM)
- Artist ranking by visual prominence (LLM and Hybrid modes), with tier badges
- Playlist generation on **Spotify or Apple Music** with each artist's top track
- **User-aware recommendations (Apple Music):** lineup artists already in your
  library are tagged **loved**, and the LLM surfaces likely-taste-match **gems**
- A review screen to see your ranked lineup (and loved/gems) before creating
- Secure OAuth authentication
- Stateless, serverless architecture

## How It Works

1. User authenticates with Spotify or Apple Music
2. Chooses a festival poster image or enters artists one per line
3. Poster input is extracted and ranked by Vision OCR, an LLM, or Hybrid; manual
   input is validated in the browser and skips image analysis
4. On Apple Music, `POST /api/personalize` tags the lineup against your library
   (loved) and asks the LLM for hidden gems seeded from your loved set
5. User reviews the ranked lineup on the review screen
6. The platform API searches for each artist and picks a track (loved → deep
   cuts, gems → popular, everyone else → the default selection mode)
7. Creates a playlist that appears in the user's Spotify or Apple Music account

## Tech Stack

- **Frontend**: Next.js 16 (React 18 + TypeScript)
- **Styling**: Tailwind CSS
- **Image analysis**: Google Cloud Vision API, Gemini 3.6 Flash or Claude Opus 5.6, or Hybrid
- **Recommendations**: Gemini 3.6 Flash or Claude Opus 5.6 (hidden-gems engine)
- **Music**: Spotify Web API and Apple Music Web API
- **Deployment**: Vercel (recommended)

## Documentation

- [Quick Start](QUICKSTART.md) - 5-minute setup
- [Setup Guide](SETUP.md) - Detailed setup (Spotify, Apple Music, Vision, Gemini, Claude)
- [Architecture](ARCHITECTURE.md) - System design and data flow
- [docs/](docs/README.md) - Deep docs (Diátaxis), including the **user-aware
  recommendations** feature:
  [tutorial](docs/tutorial-personalization.md) ·
  [how-to](docs/howto-personalization.md) ·
  [reference](docs/reference-personalization.md) ·
  [explanation](docs/explanation-personalization.md)
- [Testing](TESTING.md) - Testing checklist
- [Changelog](CHANGELOG.md) - Release history
- [Spotify Migration](SPOTIFY_MIGRATION.md) - Current Spotify limitations and
  deferred migration plan
- [Agent Guide](AGENTS.md) - Repository instructions for coding agents

## MVP Philosophy

This started as an MVP built for speed and validation, and has since grown an
Apple Music platform, artist ranking, and user-aware recommendations.

Shipped since V1:

- Artist ranking/weighting by visual prominence (LLM and Hybrid providers)
- Apple Music as a second platform
- A review screen for the lineup before playlist creation
- User-aware recommendations (loved + hidden gems) on Apple Music
- Manual artist entry as an alternative to poster analysis

Still explicitly out of scope:

- No job queue/async processing (all synchronous)
- No database or caching
- No user accounts or saved playlist history
- No advanced features (sharing, genre filtering, etc.)

See the [Architecture doc](ARCHITECTURE.md) for V2 backlog ideas.

## License

MIT
