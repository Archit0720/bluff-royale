# PlayAdda backend

FastAPI game API with in-memory live rooms, SQL match history, Google Identity Services sign-in, and server-authorized player actions.

## Local setup

1. Room state uses the same in-memory store for Bluff and Teen Patti; no Redis service is required.
2. Create and activate a virtual environment:
   `python -m venv .venv` and `.\.venv\Scripts\Activate.ps1`.
3. Install dependencies: `python -m pip install -e ".[dev]"`.
4. Copy `.env.example` to `.env`. Set `GOOGLE_CLIENT_ID` to the OAuth web client ID used by the frontend.
5. Run `uvicorn bluff_game.api.main:app --reload`.

For local cookie authentication, open the frontend and API using the same hostname (`localhost` or `127.0.0.1`). In production, set `APP_ENV=production`, `GOOGLE_CLIENT_ID`, the exact Vercel origin in `FRONTEND_URL`, and `DATABASE_URL`; serve the API over HTTPS behind a proxy configured to pass the HTTPS scheme. The frontend's same-origin Vercel `/api` proxy forwards requests to Render, so the app cookie is Secure, HttpOnly, and SameSite=Lax rather than relying on third-party cookies. `DATABASE_URL` stores account and match-history data. Active rooms, recent reactions, and presence are in memory and are lost when the backend restarts; run one backend instance for live play.

The home-page feedback form sends messages to `FEEDBACK_TO_EMAIL` using SMTP. Configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, and `SMTP_PASSWORD` in Render's environment to enable delivery. For Gmail, use an App Password and store it only in Render; do not commit it or paste it into chat. Until SMTP is configured, the form reports that delivery is unavailable. The owner-only analytics summary is restricted to the verified account in `ANALYTICS_ADMIN_EMAIL` and returns aggregate page visits and account totals only; it does not expose visitor emails or log IP addresses.

## Authentication and private data

The browser obtains a short-lived sign-in nonce, initializes the Google Identity Services button with it, and posts the returned credential to FastAPI. The API verifies the Google ID token audience/signature and nonce with `google-auth`, then consumes the nonce once and issues a 30-day revocable HttpOnly session cookie. Google email and subject remain server-side.

Rooms bind each seat to an internal user ID. All room reads and game actions require a valid session and room membership; the server derives the acting seat from that session. Rooms created before authenticated seats were introduced cannot be claimed and expire under the configured room TTL. Match history is available only through `GET /auth/me/matches`, using recorded participation by internal user ID. Existing legacy matches are not attributed by display name.

`GET /auth/me/profile` returns the signed-in user's verified email, editable display name/status, and per-game stats. `PATCH /auth/me/profile` only updates display name and status; verified email is not editable. Match history identifies Bluff and Teen Patti records and returns only the signed-in user's Teen Patti coin totals.

`GET /social/me` returns the account's shareable friend code, accepted friends, and pending friend requests without exposing email addresses. Users can request/accept friendships and remove friends. Accepted friends can be sent in-app room invites for Bluff or Teen Patti; invite creation requires the sender to be a room member. `GET /social/invites` lists pending invites for the signed-in account. Shareable room links encode the game type and room code and require sign-in before joining or spectating. PlayAdda does not read or import device contacts.

Signed-in members can join a room as spectators before or after a game starts. Spectators can see public game state and the lobby but never receive private hands or player actions. Signed-in members can also send in-game emote reactions, curated table-talk lines, or a custom table-talk message up to 120 characters. Reactions are room-scoped, briefly retained in memory for cross-device polling, and do not alter game state or turn rules. Rooms support up to eight players. Hosts can remove a player before the game starts; a mid-game removal forfeits that player's seat and hand. Verified Google profile photos are attached to each seat; account email and Google subject remain private. Room polling updates presence, and an explicit leave or 12 seconds without an authenticated poll displays the seat as left without changing turn or scoring rules. Pause, resume, move, challenge, and removal outcomes are recorded as shared table events for every player's screen.

## Round and timer rules

Room hosts can select one, two, or three standard decks when creating a room; one deck is the default. Multiple decks only increase the number of cards dealt and do not change the game rules.

In a two-active-player round, when the non-contributor skips after a play, the latest contributor keeps the pile and claim and may add cards under the same claim or use **Close Round**. Closing discards the pile and lets that player open the next round. The contributor cannot challenge their own play. A provisional final play remains challengeable and is never returned to a player with no cards. Three-or-more-player skip cycles still discard the pile and start a new round as before.

Turns last 25 seconds. An ordinary active-round timeout skips. If a new-round starter times out before playing, or control returns to a contributor in a two-player round, the game pauses rather than choosing cards for that player.

## Teen Patti

Teen Patti uses three cards dealt by the server, 2–8 authenticated players, and virtual coins only. The host chooses a 3-, 5-, or 10-hand match. Each player starts with 20 coins, pays a 1-coin boot per hand, and keeps their balance between hands. Each hand starts with a random player and continues clockwise. Players can privately reveal their own cards at any time. The opening stake is 2; a normal chaal matches it and a double raises it. Blind players pay half the current stake, and may make at most two blind plays per hand before seeing or folding. With 3+ players, a show request targets the next active player; both pay their call amount and the weaker hand folds. Players may decline twice per hand, after which requests are compulsory. At heads-up, show is forced, both cards are revealed to everyone, and the winner takes the pot. Hand ranks are trail, pure sequence, sequence, color, pair, then high card, with the comparison shown to involved players. Each player may use at most three free 20-coin top-ups for the entire match. A player unable to pay the next boot is eliminated and can spectate. A leaderboard is shown for four seconds after each hand, then the next hand starts automatically if the match continues. The host may rematch the same room; a rematch resets balances and top-up counts. Final standings rank total gameplay net, with free top-ups displayed separately. One history entry is saved per finished match and includes its hand results. Signed-in spectators can join by room code but never receive private hands or player actions. The rules and coin ledger are server-authoritative. Like Bluff, live Teen Patti rooms are held in memory and disappear when the backend restarts.

Draw & Guess supports 2–8 authenticated players. Before each 60-second turn, the drawer privately chooses one of four concepts from a locally curated bank of more than 1,600 single words and meaningful compound terms. The drawer has seven seconds to choose; the server randomly selects one of the four if the timer expires. The selected word is visible only to the drawer. Guessers receive two category-based hints at 20 and 40 seconds; correct guesses are scored by the server and marked green in chat, while incorrect guesses are red. The drawer can submit capped vector strokes using the built-in canvas; no external drawing service or asset subscription is needed. Each drawing has a 7-second rating window before the next player automatically draws. Completed standings and per-player scores/ratings are recorded in match history. Room state, drawing strokes, and chat are temporary in-memory data and are removed when the room expires or the backend restarts.
