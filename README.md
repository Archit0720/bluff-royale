# ♠ PLAYADDA

### *Pick a game. Bring your people.*

**PlayAdda** is a multiplayer game platform featuring Bluff Royale, Teen Patti, and Draw & Guess, with private rooms, profiles, match history, friends, and room invitations.

**Bluff Royale** is PlayAdda's Bluff / Cheat card game, inspired by the variant commonly played in India. It brings the traditional game online with timed turns, bluff challenges, finishing positions, match history, and a casino-inspired interface.

> You don't need the best cards.  
> You need the best story.

---

## 🎮 PlayAdda

**Live Platform:** [PlayAdda](https://bluff-royale-eight.vercel.app)

> The backend currently runs on free-tier infrastructure. If the server has been inactive, the first request may take a little longer while the service wakes up.

---

# ♦ What Makes Bluff Royale Different?

This isn't ordinary turn-based Bluff.

A round does **not** finish after every player gets one turn.

Once a rank is declared, the same round can cycle through the table repeatedly:

```text
Player A → Player B → Player C → Player A → Player B → ...

                    ↓

        until somebody calls BLUFF

                    OR

        all other players consecutively SKIP
```

Suppose the active claim is:

```text
QUEENS
```

The table might develop like this:

```text
A → claims 2 Queens
B → claims 1 Queen
C → skips
D → claims 2 Queens
A → claims 3 Queens

Pile = 8 cards
```

There are only four Queens in the deck.

Everyone knows somebody lied.

The problem is...

**Who?**

If B now calls Bluff on A, only A's latest contribution is revealed.

If A lied:

```text
A takes the entire 8-card pile.
```

If A told the truth:

```text
B takes the entire 8-card pile.
```

Earlier lies remain hidden.

That makes memory, card counting, probability, and player behaviour part of the game.

---

# ♣ Core Rules

## Starting the Game

Cards are shuffled and distributed among all players.

The player holding:

**A♠ — Ace of Spades**

opens the first round.

The opening player chooses any rank:

```text
A  2  3  4  5  6  7  8  9  10  J  Q  K
```

and places one or more cards face-down.

The cards don't actually have to match the declared rank.

That's the point.

---

## During a Round

Once a rank has been declared, it remains fixed until that round ends.

Every active player has three possible actions:

### PLAY

Add one or more face-down cards while claiming the current rank.

### CALL BLUFF

Challenge the **latest player who actually placed cards**.

Only that player's latest contribution is revealed.

### SKIP

Pass without adding cards or making a challenge.

Skipped players can participate again when the turn comes back around.

---

## 🔥 Bluff Resolution

Imagine the centre pile contains:

```text
11 cards
```

The latest player claims:

```text
3 Kings
```

You call:

# BLUFF!

Only those latest three cards are revealed.

### The player lied

The challenged player receives:

```text
ALL 11 CARDS
```

The successful challenger opens the next round.

### The player told the truth

The challenger receives:

```text
ALL 11 CARDS
```

The truthful player opens the next round.

The rest of the pile is never revealed.

Remembering previous claims is your responsibility.

---

## Skipping

Skips are tracked from the **most recent play**.

Example:

```text
A → PLAY

B → SKIP
C → SKIP
D → PLAY
```

Because D played, the previous skips are reset.

Now:

```text
A → SKIP
B → SKIP
C → SKIP
```

If D remains the latest contributor and every other active player consecutively skips:

```text
The pile is discarded.

D opens a new round.
```

D can choose a completely new rank.

---

# 🏆 Finishing Positions

Getting rid of your cards doesn't immediately terminate the game.

Instead, players receive finishing positions.

```text
1st
2nd
3rd
...
Last
```

Players who finish are removed from the active turn rotation while the remaining players continue.

A player's final contribution is still challengeable.

If the final play was a bluff and gets caught:

```text
Player receives the entire pile
        ↓
Player returns to the game
```

Otherwise the finishing position becomes permanent.

When only one player remains, that player receives the final position.

---

# ⏱ 25-Second Turn Clock

Every player receives **25 seconds** to act.

During an active round:

```text
25 → 24 → 23 → ... → 1 → 0
```

A timeout becomes an automatic skip.

However, a new-round starter must choose:

- which cards to play;
- which rank to claim.

The server never makes that decision for the player.

If the opening player times out:

```text
GAME PAUSED
```

## Spectating and room controls

Signed-in users can enter a room code as a spectator before or after the game starts. Spectators appear in the lobby and can follow the public table state, but never receive a player's hand or game actions. Room hosts can remove players before the game starts; removing a player during a game forfeits their seat and cards. Rooms support up to eight players. In hostless Quick Match, three consecutive missed turns remove a player and a bot takes over their seat; in Draw & Guess, a missed drawing turn means no strokes were submitted.

The table can then be resumed.

---

# 🎰 Casino-Style Experience

PlayAdda was built to feel like a game platform rather than a CRUD application.

The frontend includes:

- Animated loading screen
- Casino-inspired table
- Players visually seated around the table
- Active-player glow
- Animated cards
- Selectable hands
- Central card pile
- Current-claim display
- Turn timer
- Bluff reveal modal
- Pause / Resume
- Rank selection
- Finishing-position indicators
- Final standings
- Match-history interface
- Responsive multiplayer layout
- Motion preferences
- Sound preferences

---

# 👤 Accounts, Profiles & Multiplayer Games

The home-page **Play** button opens a game selector for Bluff Royale, Teen Patti, and Draw & Guess. Signed-in players can edit their display name and status and choose from the free avatar collection on their profile page; the verified Google email is shown read-only. Profiles summarize games played, wins, and Teen Patti coin activity; the history page lists finished matches across all games.

PlayAdda friend connections use a shareable friend code rather than exposing account email or importing phone contacts. Friend requests must be accepted before either player can send an in-app room invite. Room links include the game and room code, so guests can open the matching game screen and join or spectate after signing in.

Teen Patti uses three cards per player and virtual coins only. A private-room host chooses a **3-, 5-, or 10-hand match**; Quick Match selects the length randomly and shows it in the lobby:

- Every player starts the match with **100 coins** and contributes a **1-coin boot** at the start of each hand. A random player starts; turns proceed clockwise, and balances carry between hands. There are no coin top-ups.
- The opening stake is **2 coins**. A normal *chaal* matches the stake; *double* raises it for later calls. Blind players pay half the current stake and may make at most two blind plays per hand. After that, they must see or fold. Players can privately reveal their cards at any time, not just on their turn.
- With three or more players, a player can request a private show against the next active player clockwise. Both pay their current call amount; the weaker hand folds. A player may decline twice per hand; subsequent requests are compulsory. With two players remaining, a show is forced and the winner takes the pot, with both hands revealed to everyone.
- Hand ranking is trail, pure sequence, sequence, color, pair, then high card. Show results explain the hand comparison; exact ties go by table seat order.
- A player unable to pay the next hand's boot is eliminated and can continue spectating.
- A leaderboard appears for four seconds after each hand, then the next hand starts automatically while the match continues. Final standings rank players by their total gameplay net. The host can rematch the same table, which resets each player's balance to 100 coins.
- Signed-in users can spectate a Teen Patti room with its room code. Spectators do not receive private hands or player actions.

Teen Patti coins have no cash value and cannot be purchased, withdrawn, or exchanged for real money.

## Draw & Guess

Draw & Guess is a free, room-code party game with 2–8 players. Before each 60-second turn, the drawer privately chooses one of four real words or meaningful concepts from a locally curated bank of more than 1,600 prompts; if they do not choose within seven seconds, the server picks one of the four. The drawer alone sees the selected word. Guessers receive two progressively helpful, category-based hints at 20 and 40 seconds; correct guesses are scored and marked green in chat, while incorrect guesses appear red. The drawer gets a palette, three brush sizes, and a clear-canvas tool. Players rate the sketch during a seven-second window before the next turn begins automatically. In quick play, bots have varied local avatars and draw word-specific sketches progressively; a player who times out without drawing in three turns is moved to automatic play. On phones, the board fits the viewport and chat opens in a compact floating popup. The shared canvas uses native browser drawing APIs, and its vector strokes are bounded to keep room updates lightweight; no paid drawing SDK or external media assets are required. Completed scores and drawing ratings are saved to match history.

## Seep

Seep is played with one 52-card deck in 1v1 or 2v2. In 2v2, teammates sit opposite each other. The opening player bids a value from 9 through 13 and makes the first move using that value. The 1v1 follow-up cards are dealt in two alternating batches; 2v2 deals the remaining cards according to the opener's seat.

Capture matching floor cards and houses, or build a house valued 9–13 using loose floor cards and a matching card kept in hand. A team may have at most two different house values. A teammate may support a partner's house; a Pakka house cannot be increased or broken. Keep your last matching card reserved to capture your own house. Spades score their face value, other aces score 1, and the 10♦ scores 6. An opening-play sweep earns 25 points; other sweeps earn 50 except a sweep on the last play. At deal settlement, Khoti (either team scoring under 20, including bonuses) takes precedence; otherwise a Baazi ends when a team leads by at least 100 cumulative points after a deal. Baazis continue in the same room: scores reset after each Baazi, and its losing team chooses the next Baazi's dealer. For ordinary deals, the lower-scoring team deals next; tied deal scores require both teams to agree on a dealer. Scores update as captured points accrue.

---

# 🧠 Server-Authoritative Architecture

The browser does **not** decide whether somebody bluffed.

It doesn't decide:

```text
Whose turn is it?
Who owns which cards?
Was the claim truthful?
Who receives the pile?
Who finished?
Who starts the next round?
```

The backend does.

```text
┌──────────────────────────┐
│      React Clients       │
│                          │
│ Player A  B  C  D        │
└────────────┬─────────────┘
             │
             │ HTTPS / REST
             ▼
┌──────────────────────────┐
│         FastAPI          │
│                          │
│  Authoritative Game      │
│        Engine            │
└────────────┬─────────────┘
             │
       ┌─────┴─────┐
       │           │
       ▼           ▼
┌──────────────┐
│ PostgreSQL   │
│              │
│ Live Rooms   │
│ Match History│
└──────────────┘
```

This prevents clients from simply telling the server:

```text
"I won."
```

or:

```text
"Those cards were Queens."
```

The engine independently determines the result.

---

# 🏗 Technology Stack

## Frontend

| Technology | Purpose |
|---|---|
| React | Component-based game interface |
| TypeScript | Type-safe frontend logic |
| Vite | Development server and production builds |
| CSS | Casino table, animations and responsive UI |
| Vercel | Frontend deployment |

## Backend

| Technology | Purpose |
|---|---|
| Python | Game engine |
| FastAPI | REST API |
| Pydantic | Request validation |
| Uvicorn | ASGI server |
| Render | Backend deployment |

## Data

| Technology | Purpose |
|---|---|
| In-memory store | Active multiplayer game state (single backend instance) |
| PostgreSQL | Permanent match history |
| Neon | Production PostgreSQL hosting |
| SQLAlchemy | Database abstraction / ORM |
| SQLite | Lightweight local-development history |

## Development & Infrastructure

| Technology | Purpose |
|---|---|
| Git | Version control |
| GitHub | Source hosting |
| pytest | Backend testing |

---

# 📁 Project Structure

```text
bluff-royale/
│
├── backend/
│   │
│   ├── src/
│   │   └── bluff_game/
│   │       │
│   │       ├── api/
│   │       │   ├── main.py
│   │       │   ├── manager.py
│   │       │   ├── routes.py
│   │       │   └── schemas.py
│   │       │
│   │       ├── storage/
│   │       │   └── room_store.py
│   │       │
│   │       ├── card.py
│   │       ├── deck.py
│   │       ├── player.py
│   │       ├── game.py
│   │       ├── config.py
│   │       └── history.py
│   │
│   ├── tests/
│   ├── docker-compose.yml
│   └── pyproject.toml
│
├── frontend/
│   │
│   ├── src/
│   │   ├── api.ts
│   │   ├── main.tsx
│   │   └── style.css
│   │
│   ├── package.json
│   ├── vite.config.ts
│   └── tsconfig.json
│
└── README.md
```

---

# 🚀 Running Locally

## Prerequisites

Install:

- Python 3.11+
- Node.js
- npm

---

Room state is stored in backend memory. No Redis server, Upstash account, Docker, or Redis-related environment variable is needed.

---

## Start the Backend

```bash
cd backend
```

Create a virtual environment:

```bash
python -m venv .venv
```

### Windows PowerShell

```text
.\.venv\Scripts\Activate.ps1
```

Install:

```bash
python -m pip install -e ".[dev]"
```

Configure the development environment:

```text
DATABASE_URL=sqlite:///./bluff_history.db

TURN_SECONDS=25
ROOM_TTL_SECONDS=86400

FRONTEND_URL=http://localhost:5173
ANALYTICS_ADMIN_EMAIL=architdogra07@gmail.com
FEEDBACK_TO_EMAIL=architdogra95@gmail.com
SMTP_HOST=
SMTP_PORT=587
SMTP_USERNAME=
SMTP_PASSWORD=
```

Start FastAPI:

```bash
uvicorn bluff_game.api.main:app --reload
```

Backend:

```text
http://127.0.0.1:8000
```

Swagger:

```text
http://127.0.0.1:8000/docs
```

---

## 3. Start the Frontend

Open another terminal:

```bash
cd frontend
npm install
npm run dev
```

Frontend:

```text
http://localhost:5173
```

---

# 🌐 Production Architecture

PlayAdda is designed to run entirely on free-tier-friendly infrastructure.

```text
                  Players
                     │
                     ▼
              Vercel CDN
                     │
               React + Vite
                     │
                     ▼
              Render Web API
                     │
                  FastAPI
                     │
            ┌────────┴────────┐
            ▼                 ▼
      Instance Memory    Neon Postgres
            │                 │
       Active Rooms       Match History
```

### Production Services

| Layer | Provider |
|---|---|
| Frontend | Vercel |
| Backend | Render |
| Live Game State | Render instance memory |
| Match History | Neon PostgreSQL |
| Source | GitHub |

---

# 🔐 Security & Game Integrity

Several design decisions intentionally keep authority away from the client.

### Hidden hands

A player receives:

```text
their own cards
```

but only receives this for opponents:

```text
name
card count
position
turn state
```

Opponent hands never need to be sent to the browser.

### Bluff verification

Real cards remain server-side.

The frontend requests:

```text
CALL BLUFF
```

The backend determines whether that challenge succeeds.

### Credentials

Production credentials are supplied through environment variables:

```text
DATABASE_URL
FRONTEND_URL
VITE_API_URL
ANALYTICS_ADMIN_EMAIL
FEEDBACK_TO_EMAIL
SMTP_HOST
SMTP_PORT
SMTP_USERNAME
SMTP_PASSWORD
```

Secrets are not intended to be committed to source control.
Configure SMTP values only in Render's environment. Gmail delivery requires an App Password; until SMTP is configured, feedback submissions return a clear unavailable message. The analytics dashboard is restricted to `ANALYTICS_ADMIN_EMAIL` and stores aggregate page-view counts only, without visitor emails or IP addresses.

---

# 💾 Live Room State vs Match History

PlayAdda keeps active room state in the backend process and completed match history in the configured SQL database.

## Live room state

In-memory storage keeps temporary multiplayer state in the running backend process:

```text
Room
Players
Hands
Current turn
Current rank
Pile
Recent claims
Skipped players
Timer state
Pause state
Finishing order
```

Active rooms are lost when the backend process restarts. The backend no longer connects to Redis, so Upstash request quotas do not apply. Use one backend instance for live games.

## PostgreSQL

Used for persistent records:

```text
Completed matches
Players
Final standings
Start time
Finish time
Room identifier
```

Memory stores what is happening now; PostgreSQL stores completed match history.

---

# 🔄 Example Multiplayer Flow

```text
Player A
   │
   │ Create Table
   ▼
FastAPI
   │
   ├── Generate room code
   └── Store room in memory


Player B
   │
   │ Join ABCDE
   ▼
FastAPI
   │
   └── Add player to room


Players Start
   │
   ▼
Shuffle 52-card deck
   │
   ▼
Deal cards
   │
   ▼
Locate A♠
   │
   ▼
A♠ owner opens


Player makes claim
   │
   ▼
Memory updated
   │
   ▼
Other clients receive new state


Someone calls BLUFF
   │
   ▼
Last contribution revealed
   │
   ▼
Backend verifies cards
   │
   ├── Liar → receives entire pile
   │
   └── Truthful → challenger receives entire pile
```

---

# 🧪 Testing

Backend tests cover core behaviour including:

- Card distribution
- Turn ownership
- Fixed-rank rounds
- Multiple rotations
- Playing after skips
- Skip reset
- Challenge targeting
- Whole-pile penalties
- Truthful challenges
- Failed challenges
- Final-card challenges
- Finishing positions
- Finished-player turn removal
- Last-place resolution
- In-memory room storage

Run:

```bash
pytest -q
```

---

# 🗺 Roadmap

The current version focuses on a complete multiplayer foundation.

Potential future additions:

- WebSockets instead of REST polling
- Public matchmaking
- Friends / invite system
- Player accounts
- Global leaderboards
- Bluff statistics
- Win/loss analytics
- Spectator mode
- Reconnect handling
- Game replays
- Different table themes
- AI opponents with bluff inference
- Ranked matchmaking
- Tournament mode
- Mobile/PWA experience

---

# 🤖 Future AI Mode

A Bluff AI should not simply choose random cards.

An intelligent player could estimate:

```text
P(bluff | cards in hand,
          claimed cards,
          known cards,
          pile history,
          previous claims,
          opponent behaviour)
```

For example:

```text
Bot holds 3 Queens.

Opponent claims 2 Queens.
```

At least one part of that claim is impossible.

An advanced bot could track:

- Impossible card combinations
- Historical bluff rate
- Challenge success rate
- Claim patterns
- Risk/reward of taking the pile
- Cards remaining
- Player behaviour

This creates an interesting future reinforcement-learning / probabilistic-agent extension.

---

# 💡 Engineering Lessons

Bluff Royale started as a card-game engine.

Building the multiplayer version required solving much broader engineering problems:

- Server-authoritative state
- Hidden information
- State machines
- Concurrent multiplayer sessions
- Temporary vs persistent storage
- Turn expiration
- Player lifecycle
- Failure-safe game actions
- Cross-origin deployments
- Client/server synchronization
- Cloud database configuration
- Production environment management

The biggest architectural lesson:

> **The UI displays the game. The server decides the game.**

---

# ⚠️ Free-Tier Hosting

PlayAdda intentionally uses free-tier-friendly infrastructure.

Because the backend runs on free infrastructure, the API may occasionally require some time to wake after a period of inactivity.

That trade-off is intentional:

```text
$0 infrastructure
+
real public deployment
+
in-memory multiplayer
+
real PostgreSQL
+
multiplayer access
```

without requiring paid cloud resources for a portfolio project.

---

# ♠ Philosophy

Bluff is not really a game about cards.

It's a game about information.

You know your cards.

You know what other players **claim**.

You know how many cards supposedly exist.

You remember who played what.

But you never know exactly where the lie began.

That's where PlayAdda lives.

---

<div align="center">

# ♠ BLUFF ROYALE

### TRUST NOBODY. REMEMBER EVERYTHING.

**React · TypeScript · FastAPI · PostgreSQL**

Built by **Archit Dogra**

© 2026 PlayAdda

</div>
