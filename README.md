# Baithak — Full-Stack Social Platform (PHP 8 + MongoDB + Spotify API)

A spatial, community-first social web application featuring a floating glass UI, live Baithak audio/chat rooms, direct messaging, Urdu/English RTL support, MongoDB persistence, and live Spotify catalog search & playback.

## Project Structure
```text
baithak-fullstack/
├── .env                    # Pre-configured with your Spotify Client ID & Secret
├── .env.example
├── composer.json           # mongodb/mongodb dependency
├── router.php              # Built-in PHP dev server router
├── config/
│   ├── env.php             # .env loader
│   └── database.php        # MongoDB connection + automatic demo seeding
├── api/
│   ├── bootstrap.php       # Session, CORS & JSON helpers
│   ├── auth.php            # User session, login, registration, profile updates
│   ├── posts.php           # Feed CRUD, likes, bookmarks, comments, mood filters
│   ├── social.php          # Stories, Live Rooms, Direct Messages, Circles, Image Uploads
│   └── spotify/
│       ├── search.php      # Server-side Spotify OAuth token caching & track search
│       └── callback.php    # Spotify OAuth Authorization Code callback
└── public/
    ├── index.html          # Spatial glassmorphism frontend
    ├── uploads/            # User uploaded post images
    └── assets/js/app.js    # Full-stack SPA client
```

## Quick Start Guide

1. **Install MongoDB PHP Driver & Dependencies:**
   Ensure the `mongodb` PHP extension is enabled in `php.ini` (`extension=mongodb`), then run:
   ```bash
   composer install
   ```

2. **Configure MongoDB (Optional):**
   By default, `.env` connects to local MongoDB at `mongodb://127.0.0.1:27017` (`baithak_db`). To use MongoDB Atlas, update `MONGO_URI` in `.env`. On first load, `config/database.php` automatically seeds sample users, circles, live rooms, stories, and posts.

3. **Run the Application:**
   ```bash
   php -S 127.0.0.1:8000 router.php
   ```
   Open `http://127.0.0.1:8000` in your browser!
