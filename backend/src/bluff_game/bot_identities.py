"""Computer-controlled table fillers.

Every filler gets a stable, believable persona derived from a seed so that the
profile card shown at the table is consistent for the whole match: the same
handle, avatar, level, history and status line every time it is opened.
"""

import hashlib
import random
import secrets
from datetime import date, timedelta

from .avatars import FREE_AVATARS, avatar_picture

_BOT_AVATAR_IDS = tuple(FREE_AVATARS)

INDIAN_USERNAMES = [
    "rahul07", "abhi_plays", "aryanlive", "rohan321", "vivekraj", "aditya98", "sahilx", "kunaldev",
    "amanbhai", "nishant_k", "ishaanplays", "veerzz", "karthik", "siddharth", "arjunred", "devansh",
    "harshv", "pranavk", "yashking", "mayank_", "shivam07", "ankit", "deepakraj", "gaurav", "sumit",
    "akash", "neeraj", "rishabh", "mohit", "tanishq", "dhruv", "kabir", "rehan", "ayaan", "faizal",
    "imran", "salman", "fardeen", "zayn", "zoya", "mehak", "simran", "neha", "priya", "aisha",
    "sakshi", "pooja", "rhea", "tanya", "diya", "ananya", "isha", "muskaan", "kriti", "nisha",
    "swati", "pallavi", "sonal", "shreya", "kavya", "riya", "anuj", "parth", "utkarsh", "tushar",
    "chirag", "nikhil", "saurabh", "abhishek", "vishal", "alok", "ashish", "rajat", "shubham", "pulkit",
    "sandeep", "manish", "ankush", "gagan", "jitender", "kuldeep", "vineet", "tarun", "amit", "vikram",
    "chetan", "sanjay", "varun", "kiran", "manoj", "naveen", "arav", "laksh", "rudra", "krish",
    "sarthak", "omkar", "tejas", "yug", "advait", "vihaan", "aarav", "atharv", "aarush", "pranay",
    "samarth", "shivansh", "shrey", "aadi", "rohit", "suraj", "piyush", "dinesh", "rakesh", "sachin",
    "prakash", "deepesh", "bhavesh", "hitesh", "rahuldev", "karan", "jay", "mihir", "shlok", "aarif",
    "asad", "arsalan", "danish", "hamza", "huzaifa", "junaid", "noman", "saad", "tabish", "waleed",
    "sufiyan", "wasim", "yusuf", "faisal", "rashid", "qasim", "bilal", "idris", "zain", "adil",
    "tanmay", "vedant", "keshav", "vansh", "hardik", "nisarg", "jenil", "het", "meet", "bhavin",
    "maulik", "naman", "ritik", "ankit_b", "satyam", "abhinav", "bhuvan", "rupesh", "akash_07",
]

HANDLE_DECORATIONS = ("", "", "", "_", "x", "07", "99", "_gg", "11", "_op", "21", "_pro", "123")

BOT_SKILLS = ("cautious", "balanced", "bold", "calculated")

CITIES = (
    "Mumbai", "Delhi", "Bengaluru", "Hyderabad", "Pune", "Chennai", "Kolkata", "Jaipur",
    "Ahmedabad", "Lucknow", "Chandigarh", "Indore", "Surat", "Kochi", "Nagpur", "Bhopal",
    "Dehradun", "Patna", "Guwahati", "Goa",
)

STATUS_LINES = (
    "Chai first, cards later ☕",
    "Bluffing is an art 🎭",
    "One more round, then sleep",
    "Reading faces through the screen",
    "Here for the vibes and the wins",
    "Don't trust my poker face 😏",
    "Weekend table regular",
    "Slow play, sharp read",
    "gg is always free",
    "Lucky cards? Never heard of her",
    "Playing between meetings",
    "Come at me 🔥",
    "Learning something every hand",
    "Table talk > trash talk",
    "Calm hands, loud wins",
)

FAVOURITES = ("bluff", "teen_patti", "seep", "drawing_guess")

TITLES = (
    (1, "Rookie"),
    (5, "Regular"),
    (10, "Sharp Reader"),
    (18, "Table Veteran"),
    (28, "High Roller"),
    (40, "Card Shark"),
)

SKILL_WIN_RATE = {"cautious": 0.41, "balanced": 0.47, "bold": 0.5, "calculated": 0.57}


def title_for_level(level: int) -> str:
    title = TITLES[0][1]
    for floor, name in TITLES:
        if level >= floor:
            title = name
    return title


def level_for_games(games_played: int, wins: int) -> int:
    return max(1, 1 + (games_played + wins * 2) // 6)


def _seeded(name: str, salt: str) -> random.Random:
    digest = hashlib.sha256(f"{name}:{salt}".encode()).digest()
    return random.Random(int.from_bytes(digest[:8], "big"))


def _handle(rng: random.Random, base: str) -> str:
    decoration = rng.choice(HANDLE_DECORATIONS)
    handle = f"{base}{decoration}" if not base.endswith(("_", "07", "_b")) else base
    return handle[:20]


def bot_identity(index: int | None = None, seed: str | None = None, taken=()):
    """Build one persona. `taken` holds handles already seated at the table."""
    taken_folded = {item.casefold() for item in taken}
    salt = seed or secrets.token_hex(4)
    if index is None:
        index = secrets.randbelow(len(INDIAN_USERNAMES))
    for attempt in range(len(INDIAN_USERNAMES)):
        base = INDIAN_USERNAMES[(index + attempt * 7) % len(INDIAN_USERNAMES)]
        rng = _seeded(base, f"{salt}:{attempt}")
        name = _handle(rng, base)
        if name.casefold() not in taken_folded:
            break
    key = hashlib.sha256(f"{name}:{salt}".encode()).hexdigest()[:12]
    avatar_id = _BOT_AVATAR_IDS[int(key, 16) % len(_BOT_AVATAR_IDS)]
    picture = avatar_picture(avatar_id)
    skill = BOT_SKILLS[int(key[:2], 16) % len(BOT_SKILLS)]

    rng = _seeded(name, salt)
    base_games = rng.randint(24, 620)
    win_rate = min(0.8, max(0.2, SKILL_WIN_RATE[skill] + rng.uniform(-0.07, 0.07)))
    favourite = rng.choice(FAVOURITES)
    shares = {game: (3.0 if game == favourite else 1.0) * rng.uniform(0.4, 1.2) for game in FAVOURITES}
    total_share = sum(shares.values())
    games = {game: max(0, round(base_games * share / total_share)) for game, share in shares.items()}
    wins = {game: round(count * min(0.85, max(0.15, win_rate + rng.uniform(-0.1, 0.1)))) for game, count in games.items()}
    games_played = sum(games.values())
    total_wins = sum(wins.values())
    teen_games = games["teen_patti"]
    teen_net = round(teen_games * rng.uniform(-3.5, 9.0))
    level = level_for_games(games_played, total_wins)
    member_since = date.today() - timedelta(days=rng.randint(20, 540))

    persona = {
        "level": level,
        "title": title_for_level(level),
        "city": rng.choice(CITIES),
        "member_since": member_since.isoformat(),
        "favorite_game": favourite,
        "win_rate": round(100 * total_wins / max(1, games_played)),
        "status": rng.choice(STATUS_LINES),
        "stats": {
            "games_played": games_played,
            "bluff_games": games["bluff"],
            "bluff_wins": wins["bluff"],
            "teen_patti_games": teen_games,
            "teen_patti_wins": wins["teen_patti"],
            "drawing_guess_games": games["drawing_guess"],
            "drawing_guess_wins": wins["drawing_guess"],
            "seep_games": games["seep"],
            "seep_wins": wins["seep"],
            "teen_patti_won": max(0, teen_net) + teen_games * 6,
            "teen_patti_lost": max(0, -teen_net) + teen_games * 6,
            "teen_patti_net": teen_net,
        },
    }
    return {
        "name": name,
        "username": name,
        "display_name": name,
        "picture": picture,
        "avatar_id": avatar_id,
        "bot": True,
        "skill": skill,
        "persona": persona,
    }


def bot_public_profile(player_id: str, seat_profile: dict) -> dict:
    """Profile payload shaped exactly like a signed-in player's public card."""
    persona = seat_profile.get("persona") or {}
    name = seat_profile.get("display_name") or seat_profile.get("username") or "Player"
    return {
        "id": player_id,
        "username": seat_profile.get("username") or name,
        "display_name": name,
        "picture": seat_profile.get("picture"),
        "status": persona.get("status") or "Ready for the next table",
        "stats": persona.get("stats"),
        "level": persona.get("level"),
        "title": persona.get("title"),
        "city": persona.get("city"),
        "member_since": persona.get("member_since"),
        "favorite_game": persona.get("favorite_game"),
        "win_rate": persona.get("win_rate"),
    }


def fresh_bot_roster(room_id: str, count: int, taken=()):
    """`count` distinct personas for one room, stable for the room id."""
    roster = []
    names = list(taken)
    rng = random.Random(room_id + ":roster")
    for slot in range(count):
        identity = bot_identity(rng.randrange(len(INDIAN_USERNAMES)), seed=f"{room_id}:{slot}", taken=names)
        names.append(identity["name"])
        roster.append(identity)
    return roster
