# PlayAdda frontend

Designed for the authenticated PlayAdda game platform API.

## Run

1. Set `VITE_API_URL` and `VITE_GOOGLE_CLIENT_ID` in `.env` (see `.env.example`).
2. Run `npm ci`.
3. Run `npm run dev`.

In production, Vercel rewrites the app's same-origin `/api` auth and game routes directly to the HTTPS Render API. This avoids cross-origin browser cookies while keeping the session cookie HttpOnly and scoped to the deployed frontend origin. Set `VITE_GOOGLE_CLIENT_ID` to the Google OAuth web client ID; its authorized JavaScript origin must include the deployed Vercel origin. On Render, set the exact deployed frontend origin in `FRONTEND_URL` and use the same client ID for `GOOGLE_CLIENT_ID`.

For local development, Vite proxies `/api` to `VITE_API_URL` (default `http://localhost:8000`). The app-session cookie is HttpOnly and Secure in production. Web requests use the same-origin Vercel proxy; native Android requests use the configured mobile API origin and production cross-site cookies.

For Android, set `VITE_GOOGLE_CLIENT_ID` to the same Web application OAuth client ID configured on the backend and set `VITE_MOBILE_API_URL` to the HTTPS backend origin. Native sign-in uses Google Credential Manager; in the same Google Cloud project, create an Android OAuth client for package `com.playadda.game` and register the SHA-1 certificate of each APK you install (debug and release certificates differ). Add test accounts to the OAuth consent screen when it is in Testing mode. Keep the backend `CAPACITOR_ORIGIN` configured for the Capacitor app. After changing build-time variables, run `npm run mobile:sync` and rebuild the APK.

To offer an APK from the home-screen download menu, set `VITE_ANDROID_APK_URL` to a public HTTPS URL for a signed release APK and redeploy the frontend. The menu shows setup guidance instead of a broken link until this URL is configured.

The Android app checks the latest public GitHub release on launch and offers an optional update prompt when a newer `versionCode` is available. For each Android release, increment `versionCode` in `android/app/build.gradle`, use a release tag ending in `v<versionCode>` (for example `playadda-android-v2`), and attach the signed APK as `PlayAdda.apk`. Keep signing every release with the same private keystore. The already-published v1 APK does not contain the updater, so installing v2 is a one-time manual update; versions that include the updater can then detect later releases.

Includes the responsive table, synthesized menu/game audio, rules, options, authenticated match history, turn timer, pause/resume with in-game options and quit-to-menu, animated multiplayer emotes, Indian-English curated and custom table talk (up to 120 characters), shared move/challenge announcements, profile-photo avatars, and two-player **Close Round** action. Room hosts can choose one, two, or three decks when creating a room; one deck is the default. Reactions are broadcast to joined players through short-lived room-store events. Game action requests never send a player ID; the API binds each request to the authenticated seat.
