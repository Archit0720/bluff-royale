import random
import secrets
import time
from dataclasses import dataclass, field
from math import cos, pi, sin

from ..bot_identities import bot_identity
from ..bot_strategies import think_seconds
from ..config import ROOM_TTL_SECONDS
from ..drawing_words import PROMPT_HINTS, choose_prompts, hint_for
from ..matchmaking import (
    extend_for_human,
    human_count,
    lobby_fields,
    open_search,
    search_plan,
)
from .missed_turns import (
    MISSED_TURN_LIMIT,
    announce_auto_takeover,
    hand_over_to_bot,
    record_missed_turn,
    reset_missed_turns,
)

MAX_PLAYERS = 8
TURN_SECONDS = 60
RATING_SECONDS = 7
WORD_SELECTION_SECONDS = 7
HINT_INTERVAL_SECONDS = 20
MAX_STROKES = 120
ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
MIN_QUICK_ROUNDS = 3
BOT_INK = "#17212b"
BOT_ACCENTS = ("#e56f51", "#e5ae39", "#4b9d94", "#667fd1", "#a06ab2", "#5b9bd5")
PROMPT_CATEGORIES = {
    word.casefold(): hints[0] for word, hints in PROMPT_HINTS.items()
}


def _bot_stroke(points, color=BOT_INK, width=5):
    return {
        "points": [{"x": x, "y": y} for x, y in points],
        "color": color,
        "width": width,
    }


def _ellipse(cx, cy, rx, ry, count=18):
    return [
        (
            cx + cos(2 * pi * index / count) * rx,
            cy + sin(2 * pi * index / count) * ry,
        )
        for index in range(count + 1)
    ]


def _bot_sketch(word):
    word = word.casefold()
    category = PROMPT_CATEGORIES.get(word, "")
    rng = random.Random(word)
    accent = rng.choice(BOT_ACCENTS)
    accent_two = rng.choice([color for color in BOT_ACCENTS if color != accent])
    strokes = []

    def path(points, color=BOT_INK, width=5):
        strokes.append(_bot_stroke(points, color, width))

    def line(*points, color=BOT_INK, width=5):
        path(points, color, width)

    def ellipse(cx, cy, rx, ry, color=BOT_INK, count=20, width=5):
        path(_ellipse(cx, cy, rx, ry, count), color, width)

    def polygon(points, color=BOT_INK, width=5):
        points = list(points)
        if points[0] != points[-1]:
            points.append(points[0])
        path(points, color, width)

    def rect(left, top, right, bottom, color=BOT_INK, width=5):
        polygon(
            [(left, top), (right, top), (right, bottom), (left, bottom)],
            color,
            width,
        )

    def cloud(cx=0.5, cy=0.39, scale=1):
        ellipse(cx - 0.12 * scale, cy, 0.13 * scale, 0.095 * scale, accent)
        ellipse(cx + 0.02 * scale, cy - 0.07 * scale, 0.15 * scale, 0.13 * scale, accent)
        ellipse(cx + 0.16 * scale, cy, 0.12 * scale, 0.09 * scale, accent)
        line(
            (cx - 0.24 * scale, cy + 0.05 * scale),
            (cx + 0.25 * scale, cy + 0.05 * scale),
            color=accent,
        )

    def star(cx, cy, radius):
        points = []
        for index in range(10):
            angle = -pi / 2 + index * pi / 5
            size = radius if index % 2 == 0 else radius * 0.42
            points.append((cx + cos(angle) * size, cy + sin(angle) * size))
        polygon(points, accent, 4)

    def ground():
        line((0.12, 0.86), (0.88, 0.86), color="#7b9b75", width=4)

    if category.startswith("A celestial"):
        if "star" in word or "sun" == word:
            ellipse(0.5, 0.48, 0.19, 0.19, accent)
            for index in range(8):
                angle = index * pi / 4
                line(
                    (0.5 + cos(angle) * 0.24, 0.48 + sin(angle) * 0.24),
                    (0.5 + cos(angle) * 0.32, 0.48 + sin(angle) * 0.32),
                    color=accent,
                )
        elif "moon" in word or "eclipse" in word:
            ellipse(0.48, 0.46, 0.24, 0.24, accent)
            ellipse(0.59, 0.39, 0.21, 0.23, "#f7f4eb")
            star(0.2, 0.27, 0.055)
            star(0.78, 0.68, 0.045)
        elif any(term in word for term in ("rocket", "shuttle", "spaceship", "space probe")):
            polygon([(0.5, 0.15), (0.65, 0.46), (0.63, 0.69), (0.37, 0.69), (0.35, 0.46)], accent)
            ellipse(0.5, 0.43, 0.055, 0.07, accent_two)
            line((0.38, 0.58), (0.25, 0.73), (0.39, 0.69), color=accent)
            line((0.62, 0.58), (0.75, 0.73), (0.61, 0.69), color=accent)
            line((0.43, 0.72), (0.47, 0.85), color="#e56f51")
            line((0.57, 0.72), (0.53, 0.85), color="#e5ae39")
        else:
            ellipse(0.5, 0.48, 0.22, 0.22, accent)
            if any(term in word for term in ("saturn", "planet", "uranus", "neptune")):
                path(_ellipse(0.5, 0.48, 0.34, 0.11, 36), accent_two)
            for index in range(3):
                star(0.18 + index * 0.32, 0.22 + (index % 2) * 0.53, 0.045)
    elif category.startswith("A natural feature"):
        if "volcano" in word or "lava" in word:
            polygon([(0.15, 0.81), (0.38, 0.34), (0.47, 0.43), (0.54, 0.32), (0.84, 0.81)], accent)
            line((0.38, 0.34), (0.5, 0.38), (0.59, 0.32), color=BOT_INK)
            line((0.48, 0.42), (0.45, 0.58), (0.53, 0.68), color="#e56f51", width=6)
        else:
            polygon([(0.08, 0.76), (0.34, 0.34), (0.45, 0.51), (0.64, 0.25), (0.92, 0.76)], accent)
            line((0.1, 0.8), (0.35, 0.77), (0.55, 0.81), (0.9, 0.78), color="#4b9d94")
            line((0.18, 0.87), (0.4, 0.84), (0.6, 0.88), (0.81, 0.85), color="#4b9d94", width=4)
            if "waterfall" in word or "river" in word:
                line((0.5, 0.54), (0.47, 0.71), (0.55, 0.84), color="#5b9bd5", width=7)
        ground()
    elif category.startswith("A kind of weather"):
        if "rainbow" in word:
            for radius in (0.31, 0.25, 0.19, 0.13):
                arc = [
                    (0.5 + cos(angle) * radius, 0.74 + sin(angle) * radius)
                    for angle in [pi + i * pi / 20 for i in range(21)]
                ]
                path(arc, rng.choice(BOT_ACCENTS), 7)
            cloud(0.27, 0.68, 0.55)
            cloud(0.73, 0.68, 0.55)
        else:
            cloud()
            if any(term in word for term in ("storm", "rain", "snow", "hail", "drizzle")):
                for x in (0.35, 0.48, 0.61):
                    line((x, 0.53), (x - 0.05, 0.67), color="#5b9bd5", width=5)
            if any(term in word for term in ("lightning", "thunder", "storm")):
                polygon([(0.56, 0.5), (0.44, 0.69), (0.52, 0.68), (0.46, 0.83), (0.65, 0.61), (0.56, 0.62)], "#e5ae39")
            elif "sun" in word or "heat" in word:
                ellipse(0.76, 0.22, 0.08, 0.08, "#e5ae39")
    elif category.startswith("A mammal"):
        if "elephant" in word:
            ellipse(0.47, 0.54, 0.24, 0.19, accent)
            ellipse(0.68, 0.45, 0.14, 0.14, accent)
            ellipse(0.64, 0.46, 0.13, 0.19, accent_two)
            line((0.76, 0.48), (0.82, 0.58), (0.79, 0.72), (0.72, 0.72), color=BOT_INK, width=7)
        elif "giraffe" in word:
            ellipse(0.42, 0.64, 0.27, 0.14, accent)
            line((0.58, 0.61), (0.68, 0.36), (0.77, 0.32), color=accent, width=12)
            ellipse(0.79, 0.3, 0.08, 0.065, accent)
            line((0.75, 0.25), (0.74, 0.18), color=BOT_INK)
            line((0.82, 0.25), (0.85, 0.18), color=BOT_INK)
            for x, y in ((0.31, 0.59), (0.44, 0.66), (0.65, 0.49), (0.7, 0.39)):
                star(x, y, 0.025)
        elif "lion" in word:
            ellipse(0.44, 0.58, 0.26, 0.17, accent)
            ellipse(0.69, 0.45, 0.17, 0.17, "#d99952")
            ellipse(0.73, 0.46, 0.09, 0.09, accent_two)
            line((0.29, 0.69), (0.27, 0.83), color=BOT_INK)
            line((0.45, 0.72), (0.45, 0.84), color=BOT_INK)
            line((0.61, 0.69), (0.65, 0.83), color=BOT_INK)
            line((0.23, 0.56), (0.13, 0.51), (0.1, 0.58), color=accent)
        elif "tiger" in word or "zebra" in word:
            ellipse(0.43, 0.57, 0.26, 0.17, accent)
            ellipse(0.69, 0.47, 0.13, 0.12, accent)
            for x in (0.31, 0.43, 0.55, 0.66):
                line((x, 0.44), (x - 0.07, 0.56), color=BOT_INK, width=4)
            line((0.28, 0.68), (0.27, 0.82), color=BOT_INK)
            line((0.43, 0.7), (0.43, 0.84), color=BOT_INK)
            line((0.58, 0.68), (0.6, 0.83), color=BOT_INK)
            line((0.69, 0.57), (0.75, 0.81), color=BOT_INK)
            line((0.2, 0.55), (0.12, 0.48), color=BOT_INK)
        elif "camel" in word:
            ellipse(0.43, 0.61, 0.26, 0.15, accent)
            ellipse(0.39, 0.46, 0.1, 0.16, accent_two)
            ellipse(0.55, 0.45, 0.1, 0.16, accent_two)
            line((0.65, 0.58), (0.72, 0.38), (0.8, 0.36), color=accent, width=9)
            ellipse(0.81, 0.36, 0.06, 0.05, accent)
            for x in (0.31, 0.48, 0.63):
                line((x, 0.69), (x - 0.02, 0.84), color=BOT_INK)
        elif "monkey" in word or "squirrel" in word:
            ellipse(0.44, 0.57, 0.22, 0.16, accent)
            ellipse(0.68, 0.43, 0.12, 0.12, accent_two)
            path(_ellipse(0.22, 0.46, 0.1, 0.2, 24), accent)
            line((0.34, 0.67), (0.31, 0.83), color=BOT_INK)
            line((0.51, 0.69), (0.55, 0.83), color=BOT_INK)
        else:
            ellipse(0.43, 0.57, 0.26, 0.17, accent)
            ellipse(0.69, 0.48, 0.13, 0.12, accent)
            if any(term in word for term in ("rabbit", "hare", "kangaroo")):
                line((0.66, 0.38), (0.63, 0.2), (0.69, 0.35), color=accent)
                line((0.74, 0.38), (0.78, 0.19), (0.74, 0.36), color=accent)
            elif "bear" in word or "panda" in word:
                ellipse(0.64, 0.38, 0.055, 0.055, BOT_INK)
                ellipse(0.74, 0.38, 0.055, 0.055, BOT_INK)
            else:
                line((0.65, 0.42), (0.63, 0.31), (0.7, 0.41), color=accent)
                line((0.73, 0.41), (0.79, 0.32), (0.76, 0.43), color=accent)
            line((0.25, 0.65), (0.19, 0.78), color=BOT_INK)
            line((0.39, 0.69), (0.37, 0.84), color=BOT_INK)
            line((0.55, 0.69), (0.57, 0.84), color=BOT_INK)
            line((0.69, 0.59), (0.74, 0.78), color=BOT_INK)
            line((0.2, 0.53), (0.12, 0.44), (0.1, 0.35), color=accent, width=4)
        ellipse(0.72, 0.46, 0.018, 0.02, BOT_INK, 10, 4)
        ground()
    elif category.startswith("A bird"):
        if "penguin" in word:
            ellipse(0.5, 0.52, 0.22, 0.31, BOT_INK)
            ellipse(0.5, 0.56, 0.14, 0.22, "#fff4dc")
            polygon([(0.48, 0.37), (0.6, 0.41), (0.49, 0.45)], "#e5ae39", 4)
            line((0.43, 0.81), (0.39, 0.87), color="#e5ae39", width=5)
            line((0.57, 0.81), (0.61, 0.87), color="#e5ae39", width=5)
        elif "owl" in word:
            ellipse(0.5, 0.52, 0.27, 0.29, accent)
            polygon([(0.3, 0.34), (0.27, 0.19), (0.42, 0.3)], accent)
            polygon([(0.58, 0.3), (0.73, 0.19), (0.7, 0.34)], accent)
            for x in (0.41, 0.59):
                ellipse(x, 0.47, 0.09, 0.09, "#fff4dc")
                ellipse(x, 0.47, 0.035, 0.04, BOT_INK)
            polygon([(0.47, 0.57), (0.53, 0.57), (0.5, 0.64)], "#e5ae39", 3)
        elif "flamingo" in word:
            ellipse(0.42, 0.65, 0.22, 0.11, accent)
            line((0.58, 0.62), (0.62, 0.39), (0.72, 0.3), (0.79, 0.36), color=accent, width=8)
            line((0.78, 0.36), (0.86, 0.37), color=BOT_INK, width=4)
            line((0.36, 0.72), (0.34, 0.86), color=BOT_INK, width=4)
            line((0.48, 0.72), (0.5, 0.86), color=BOT_INK, width=4)
        else:
            ellipse(0.46, 0.53, 0.23, 0.16, accent)
            ellipse(0.67, 0.45, 0.105, 0.1, accent)
            polygon([(0.76, 0.43), (0.89, 0.48), (0.77, 0.52)], "#e5ae39", 4)
            polygon([(0.29, 0.51), (0.42, 0.35), (0.56, 0.5), (0.43, 0.63)], accent_two)
            line((0.43, 0.67), (0.4, 0.79), color=BOT_INK, width=4)
            line((0.55, 0.67), (0.58, 0.79), color=BOT_INK, width=4)
            line((0.38, 0.79), (0.44, 0.79), color=BOT_INK, width=4)
            line((0.56, 0.79), (0.62, 0.79), color=BOT_INK, width=4)
        if "peacock" in word:
            for x in (0.22, 0.35, 0.48, 0.61, 0.74):
                line((0.4, 0.51), (x, 0.26), color=accent_two, width=4)
                ellipse(x, 0.24, 0.035, 0.045, accent, 12, 4)
    elif category.startswith("A creature that lives in the sea"):
        if "octopus" in word or "squid" in word:
            ellipse(0.5, 0.39, 0.16, 0.18, accent)
            for index, x in enumerate((0.31, 0.42, 0.55, 0.67)):
                line((x, 0.53), (x - 0.08, 0.66), (x + 0.03, 0.79), color=accent, width=7)
        elif "turtle" in word:
            ellipse(0.48, 0.5, 0.23, 0.17, accent)
            ellipse(0.75, 0.49, 0.07, 0.06, accent_two)
            path([(0.27, 0.53), (0.34, 0.36), (0.49, 0.32), (0.64, 0.39), (0.7, 0.53)], BOT_INK)
            for x in (0.35, 0.61):
                line((x, 0.64), (x - 0.04, 0.76), color=accent, width=7)
        elif "crab" in word or "lobster" in word:
            ellipse(0.5, 0.56, 0.22, 0.15, accent)
            for x, side in ((0.31, -1), (0.43, -1), (0.57, 1), (0.69, 1)):
                line((x, 0.61), (x + side * 0.08, 0.75), color=accent, width=5)
            line((0.37, 0.47), (0.29, 0.31), color=accent, width=5)
            line((0.63, 0.47), (0.71, 0.31), color=accent, width=5)
            ellipse(0.27, 0.27, 0.05, 0.04, accent, 12, 4)
            ellipse(0.73, 0.27, 0.05, 0.04, accent, 12, 4)
        elif "jellyfish" in word:
            path([(0.29, 0.52), (0.27, 0.4), (0.33, 0.29), (0.5, 0.23), (0.67, 0.29), (0.73, 0.4), (0.71, 0.52)], accent)
            line((0.29, 0.52), (0.71, 0.52), color=accent)
            for x in (0.36, 0.45, 0.55, 0.64):
                line((x, 0.53), (x - 0.04, 0.67), (x + 0.03, 0.8), color=accent_two, width=4)
        else:
            ellipse(0.47, 0.49, 0.25, 0.17, accent)
            polygon([(0.7, 0.49), (0.88, 0.34), (0.87, 0.64)], accent)
            if "whale" in word or "dolphin" in word:
                line((0.5, 0.34), (0.55, 0.26), (0.62, 0.34), color="#5b9bd5", width=5)
                if "whale" in word:
                    line((0.44, 0.32), (0.48, 0.25), (0.53, 0.32), color="#5b9bd5", width=4)
            elif "shark" in word:
                polygon([(0.47, 0.36), (0.55, 0.19), (0.63, 0.39)], accent_two)
                polygon([(0.53, 0.62), (0.6, 0.76), (0.65, 0.59)], accent_two)
            else:
                polygon([(0.43, 0.38), (0.52, 0.23), (0.59, 0.4)], accent_two, 4)
                line((0.38, 0.43), (0.42, 0.59), (0.47, 0.43), color=BOT_INK, width=3)
            ellipse(0.34, 0.45, 0.018, 0.02, BOT_INK, 10, 4)
        for x in (0.22, 0.77):
            ellipse(x, 0.22, 0.025, 0.035, "#5b9bd5", 12, 4)
        line((0.12, 0.81), (0.32, 0.78), (0.5, 0.81), (0.68, 0.78), (0.88, 0.81), color="#5b9bd5", width=4)
    elif category.startswith("A reptile"):
        if "butterfly" in word or "moth" in word or "dragonfly" in word:
            ellipse(0.5, 0.48, 0.025, 0.19, BOT_INK, 12, 5)
            for x, side in ((0.37, -1), (0.63, 1)):
                ellipse(x, 0.39, 0.12, 0.13, accent)
                ellipse(x, 0.59, 0.1, 0.09, accent_two)
                ellipse(x + side * 0.01, 0.39, 0.035, 0.04, "#fff4dc", 12, 3)
            line((0.48, 0.3), (0.43, 0.22), color=BOT_INK, width=3)
            line((0.52, 0.3), (0.57, 0.22), color=BOT_INK, width=3)
        elif "turtle" in word or "tortoise" in word:
            ellipse(0.48, 0.53, 0.25, 0.18, accent)
            ellipse(0.74, 0.51, 0.07, 0.06, accent_two)
            path([(0.26, 0.55), (0.32, 0.39), (0.48, 0.34), (0.65, 0.4), (0.71, 0.54)], BOT_INK)
            line((0.35, 0.4), (0.48, 0.53), (0.62, 0.4), color=BOT_INK, width=3)
            line((0.35, 0.67), (0.3, 0.77), color=BOT_INK)
            line((0.61, 0.67), (0.66, 0.77), color=BOT_INK)
        else:
            line((0.13, 0.57), (0.27, 0.45), (0.41, 0.57), (0.55, 0.45), (0.69, 0.57), (0.83, 0.45), color=accent, width=9)
            ellipse(0.84, 0.45, 0.07, 0.06, accent)
            line((0.84, 0.45), (0.87, 0.43), color=BOT_INK, width=3)
            for x in (0.35, 0.5, 0.65):
                line((x, 0.59), (x - 0.04, 0.68), color=accent_two, width=4)
    elif category.startswith("A fruit or vegetable"):
        if "banana" in word:
            path([(0.27, 0.34), (0.28, 0.56), (0.42, 0.74), (0.63, 0.77), (0.77, 0.62)], accent, 11)
            path([(0.32, 0.34), (0.36, 0.53), (0.47, 0.66), (0.63, 0.68), (0.75, 0.59)], "#e5ae39", 5)
            line((0.26, 0.31), (0.31, 0.28), color=BOT_INK, width=4)
            line((0.75, 0.61), (0.8, 0.57), color=BOT_INK, width=4)
        elif "grape" in word:
            for x, y in ((0.4, 0.4), (0.52, 0.39), (0.34, 0.52), (0.46, 0.53), (0.58, 0.52), (0.4, 0.65), (0.52, 0.65), (0.46, 0.77)):
                ellipse(x, y, 0.065, 0.07, accent, 14, 4)
            line((0.5, 0.34), (0.56, 0.22), color="#6f9c54", width=5)
            ellipse(0.62, 0.25, 0.1, 0.04, "#6f9c54", 16, 4)
        elif "pineapple" in word:
            ellipse(0.5, 0.57, 0.19, 0.27, "#e5ae39")
            for x in (0.42, 0.5, 0.58):
                line((x, 0.35), (x - 0.09, 0.16), (x, 0.31), color="#6f9c54", width=6)
            for y in (0.45, 0.56, 0.67):
                line((0.37, y), (0.63, y + 0.08), color=accent, width=3)
                line((0.37, y + 0.08), (0.63, y), color=accent, width=3)
        elif "pumpkin" in word or "squash" in word:
            ellipse(0.5, 0.55, 0.24, 0.22, accent)
            for x in (0.4, 0.5, 0.6):
                ellipse(x, 0.55, 0.08, 0.21, accent_two, width=4)
            line((0.5, 0.34), (0.53, 0.25), color="#6f9c54", width=7)
        elif any(term in word for term in ("cucumber", "zucchini", "carrot", "chili", "pepper")):
            polygon([(0.26, 0.71), (0.32, 0.35), (0.47, 0.22), (0.67, 0.28), (0.77, 0.57), (0.65, 0.76), (0.39, 0.79)], accent)
            line((0.47, 0.24), (0.45, 0.17), color="#6f9c54", width=7)
            if "carrot" in word:
                line((0.37, 0.43), (0.54, 0.47), color=accent_two, width=3)
                line((0.34, 0.55), (0.51, 0.59), color=accent_two, width=3)
        else:
            ellipse(0.5, 0.52, 0.21, 0.24, accent)
            line((0.5, 0.29), (0.52, 0.22), (0.59, 0.19), color="#6f9c54", width=6)
            ellipse(0.64, 0.25, 0.08, 0.035, "#6f9c54", 16, 4)
            if "strawberry" in word:
                for x, y in ((0.43, 0.43), (0.55, 0.48), (0.47, 0.59), (0.58, 0.62)):
                    ellipse(x, y, 0.012, 0.018, "#f7e6a2", 8, 3)
        line((0.17, 0.8), (0.83, 0.8), color="#6f9c54", width=3)
    elif category.startswith("A prepared food"):
        if "pizza" in word:
            polygon([(0.24, 0.28), (0.78, 0.47), (0.36, 0.78)], "#e5ae39")
            for x, y in ((0.43, 0.43), (0.54, 0.5), (0.43, 0.59), (0.58, 0.61)):
                ellipse(x, y, 0.025, 0.025, "#e56f51", 12, 3)
        elif "ice cream" in word or "cone" in word:
            ellipse(0.42, 0.38, 0.12, 0.12, accent)
            ellipse(0.58, 0.38, 0.12, 0.12, accent_two)
            polygon([(0.34, 0.46), (0.66, 0.46), (0.5, 0.86)], "#d99952")
            line((0.43, 0.62), (0.57, 0.7), color="#f7e6a2", width=3)
        elif "cake" in word or "pie" in word:
            polygon([(0.23, 0.65), (0.43, 0.36), (0.76, 0.48), (0.76, 0.72), (0.43, 0.81)], accent)
            line((0.43, 0.36), (0.43, 0.63), (0.76, 0.72), color="#e5ae39", width=4)
            ellipse(0.51, 0.34, 0.025, 0.025, "#e56f51", 10, 3)
        else:
            ellipse(0.5, 0.56, 0.33, 0.15, "#5b9bd5")
            ellipse(0.5, 0.52, 0.25, 0.1, "#fff4dc", width=4)
            if "burger" in word or "sandwich" in word or "taco" in word:
                polygon([(0.29, 0.48), (0.5, 0.3), (0.71, 0.48)], "#e5ae39")
                line((0.31, 0.5), (0.5, 0.54), (0.69, 0.5), color="#6f9c54", width=6)
                line((0.33, 0.56), (0.5, 0.61), (0.67, 0.56), color="#e56f51", width=6)
            else:
                for x in (0.42, 0.5, 0.58):
                    line((x, 0.4), (x - 0.03, 0.27), color=accent, width=3)
        line((0.19, 0.81), (0.3, 0.84), color=BOT_INK, width=4)
    elif category.startswith("An object or appliance commonly used to prepare food"):
        if any(term in word for term in ("knife", "spatula", "spoon", "fork", "whisk", "ladle", "tongs")):
            line((0.5, 0.78), (0.5, 0.42), color=accent, width=12)
            if "fork" in word:
                polygon([(0.4, 0.43), (0.4, 0.2), (0.44, 0.2), (0.45, 0.36), (0.48, 0.2), (0.51, 0.36), (0.55, 0.2), (0.58, 0.2), (0.58, 0.43)], accent)
            elif "knife" in word:
                polygon([(0.43, 0.43), (0.5, 0.18), (0.57, 0.43)], "#b6c5d0")
            else:
                ellipse(0.5, 0.31, 0.1, 0.08, accent)
        else:
            ellipse(0.5, 0.52, 0.25, 0.2, accent)
            line((0.25, 0.43), (0.18, 0.31), (0.21, 0.25), color=accent, width=7)
            line((0.74, 0.49), (0.85, 0.44), color=accent, width=7)
            line((0.29, 0.72), (0.71, 0.72), color=BOT_INK)
        line((0.2, 0.81), (0.8, 0.81), color="#9eacb5", width=3)
    elif category.startswith("A hand tool"):
        line((0.44, 0.73), (0.56, 0.45), color="#b77948", width=12)
        if any(term in word for term in ("saw", "hacksaw")):
            line((0.26, 0.38), (0.69, 0.24), (0.77, 0.32), (0.34, 0.48), color=accent, width=7)
            for index in range(5):
                x = 0.36 + index * 0.07
                line((x, 0.44 - index * 0.023), (x + 0.025, 0.49 - index * 0.023), color=BOT_INK, width=2)
        elif "wrench" in word or "spanner" in word:
            line((0.44, 0.54), (0.3, 0.34), (0.28, 0.24), color=accent, width=10)
            line((0.28, 0.24), (0.37, 0.18), (0.45, 0.25), color=accent, width=7)
        else:
            polygon([(0.31, 0.42), (0.69, 0.42), (0.67, 0.24), (0.56, 0.24), (0.52, 0.31), (0.48, 0.24), (0.34, 0.24)], accent)
        ground()
    elif category.startswith("A vehicle"):
        if any(term in word for term in ("airplane", "airliner", "jet", "helicopter")):
            line((0.16, 0.51), (0.79, 0.51), (0.89, 0.48), color=accent, width=10)
            polygon([(0.45, 0.5), (0.3, 0.29), (0.38, 0.29), (0.62, 0.5)], accent_two)
            polygon([(0.72, 0.5), (0.81, 0.34), (0.86, 0.34), (0.82, 0.51)], accent_two)
            if "helicopter" in word:
                line((0.43, 0.35), (0.7, 0.35), color=BOT_INK, width=4)
                line((0.51, 0.4), (0.51, 0.32), color=BOT_INK, width=4)
        elif any(term in word for term in ("boat", "ship", "canoe", "kayak", "sailboat")):
            polygon([(0.19, 0.58), (0.81, 0.58), (0.69, 0.77), (0.34, 0.77)], accent)
            line((0.5, 0.23), (0.5, 0.58), color=BOT_INK, width=5)
            polygon([(0.47, 0.27), (0.47, 0.52), (0.29, 0.52)], accent_two)
            line((0.13, 0.83), (0.31, 0.8), (0.5, 0.83), (0.69, 0.8), (0.87, 0.83), color="#5b9bd5", width=4)
        elif "bicycle" in word or "bike" in word:
            ellipse(0.29, 0.67, 0.14, 0.14, accent)
            ellipse(0.71, 0.67, 0.14, 0.14, accent)
            line((0.29, 0.67), (0.47, 0.49), (0.55, 0.67), (0.29, 0.67), (0.71, 0.67), (0.57, 0.46), color=accent_two)
            line((0.5, 0.49), (0.42, 0.43), color=BOT_INK)
        else:
            polygon([(0.16, 0.62), (0.26, 0.43), (0.65, 0.43), (0.81, 0.62), (0.83, 0.72), (0.16, 0.72)], accent)
            polygon([(0.34, 0.45), (0.4, 0.32), (0.59, 0.32), (0.69, 0.45)], accent_two)
            ellipse(0.31, 0.73, 0.08, 0.08, BOT_INK)
            ellipse(0.69, 0.73, 0.08, 0.08, BOT_INK)
        ground()
    elif category.startswith("An item of clothing"):
        if "shoe" in word or "boot" in word or "sneaker" in word:
            polygon([(0.23, 0.42), (0.42, 0.42), (0.51, 0.61), (0.76, 0.68), (0.81, 0.77), (0.24, 0.77)], accent)
            line((0.42, 0.47), (0.55, 0.57), (0.68, 0.59), color=accent_two, width=4)
        elif "hat" in word or "cap" in word or "helmet" in word:
            ellipse(0.5, 0.55, 0.28, 0.12, accent)
            polygon([(0.29, 0.53), (0.34, 0.36), (0.5, 0.27), (0.67, 0.37), (0.72, 0.54)], accent)
            line((0.3, 0.53), (0.74, 0.53), color=accent_two, width=7)
        else:
            polygon([(0.36, 0.24), (0.44, 0.31), (0.56, 0.31), (0.64, 0.24), (0.78, 0.4), (0.67, 0.5), (0.64, 0.43), (0.65, 0.8), (0.35, 0.8), (0.36, 0.43), (0.33, 0.5), (0.22, 0.4)], accent)
            line((0.44, 0.31), (0.5, 0.39), (0.56, 0.31), color=accent_two)
        ground()
    elif category.startswith("A musical instrument"):
        if any(term in word for term in ("guitar", "ukulele", "banjo", "mandolin")):
            ellipse(0.43, 0.64, 0.15, 0.15, accent)
            ellipse(0.53, 0.52, 0.11, 0.11, accent)
            polygon([(0.54, 0.48), (0.79, 0.23), (0.84, 0.28), (0.58, 0.55)], accent_two)
            ellipse(0.45, 0.61, 0.035, 0.035, BOT_INK, 12, 3)
            for x in (0.75, 0.78, 0.81):
                line((0.48, 0.67), (x, 0.28), color="#d9dfe3", width=2)
        elif "piano" in word or "keyboard" in word:
            rect(0.2, 0.4, 0.8, 0.73, accent)
            for index in range(1, 8):
                x = 0.2 + index * 0.075
                line((x, 0.44), (x, 0.71), color="#e9edf0", width=3)
            for x in (0.35, 0.5, 0.65):
                rect(x, 0.43, x + 0.04, 0.56, BOT_INK, 3)
            line((0.28, 0.73), (0.25, 0.84), color=BOT_INK)
            line((0.72, 0.73), (0.75, 0.84), color=BOT_INK)
        elif "drum" in word:
            ellipse(0.5, 0.52, 0.22, 0.08, accent)
            line((0.28, 0.52), (0.28, 0.72), (0.72, 0.72), (0.72, 0.52), color=accent)
            ellipse(0.5, 0.72, 0.22, 0.08, accent_two)
            line((0.34, 0.3), (0.57, 0.46), color=BOT_INK, width=5)
            line((0.66, 0.3), (0.46, 0.46), color=BOT_INK, width=5)
        else:
            ellipse(0.5, 0.47, 0.13, 0.16, accent)
            line((0.49, 0.61), (0.49, 0.82), color=accent, width=10)
            line((0.38, 0.82), (0.62, 0.82), color=accent, width=8)
            star(0.78, 0.28, 0.055)
    elif category.startswith("A sport"):
        if "tennis" in word or "badminton" in word:
            ellipse(0.44, 0.42, 0.16, 0.2, accent)
            line((0.55, 0.58), (0.72, 0.78), color="#b77948", width=8)
            for y in (0.31, 0.4, 0.49, 0.58):
                line((0.34, y), (0.54, y), color=accent_two, width=2)
        elif "basketball" in word or "soccer" in word or "football" in word or "ball" in word:
            ellipse(0.5, 0.5, 0.23, 0.23, accent)
            if "basketball" in word:
                line((0.28, 0.5), (0.72, 0.5), color=BOT_INK, width=3)
                line((0.5, 0.27), (0.5, 0.73), color=BOT_INK, width=3)
                path(_ellipse(0.5, 0.5, 0.14, 0.23, 20), BOT_INK, 3)
            else:
                polygon([(0.42, 0.43), (0.5, 0.39), (0.58, 0.43), (0.55, 0.52), (0.45, 0.52)], "#f4f2e9", 3)
        else:
            rect(0.23, 0.35, 0.77, 0.71, accent)
            line((0.5, 0.35), (0.5, 0.71), color="#fff4dc", width=3)
            ellipse(0.5, 0.53, 0.1, 0.1, "#fff4dc", 16, 3)
            line((0.16, 0.77), (0.84, 0.77), color=BOT_INK, width=4)
    elif category.startswith("A job or person"):
        ellipse(0.5, 0.3, 0.1, 0.1, accent_two)
        line((0.5, 0.4), (0.5, 0.68), color=accent, width=14)
        line((0.5, 0.48), (0.31, 0.62), color=accent, width=8)
        line((0.5, 0.48), (0.69, 0.62), color=accent, width=8)
        line((0.5, 0.68), (0.37, 0.84), color=BOT_INK, width=7)
        line((0.5, 0.68), (0.63, 0.84), color=BOT_INK, width=7)
        if "doctor" in word or "nurse" in word:
            ellipse(0.73, 0.61, 0.08, 0.08, "#f7f4eb")
            line((0.73, 0.56), (0.73, 0.66), color="#e56f51", width=4)
            line((0.68, 0.61), (0.78, 0.61), color="#e56f51", width=4)
        elif "chef" in word or "baker" in word:
            ellipse(0.5, 0.17, 0.12, 0.07, "#f7f4eb")
            ellipse(0.43, 0.2, 0.06, 0.08, "#f7f4eb")
            ellipse(0.57, 0.2, 0.06, 0.08, "#f7f4eb")
        elif "teacher" in word:
            rect(0.7, 0.25, 0.88, 0.44, "#6f9c54")
            line((0.73, 0.33), (0.84, 0.33), color="#f7f4eb", width=3)
    elif category.startswith("A building"):
        if any(term in word for term in ("tower", "skyscraper", "big ben", "eiffel")):
            polygon([(0.37, 0.82), (0.41, 0.34), (0.46, 0.34), (0.5, 0.17), (0.54, 0.34), (0.59, 0.34), (0.63, 0.82)], accent)
            rect(0.43, 0.43, 0.57, 0.5, accent_two, 3)
            for y in (0.57, 0.69):
                rect(0.45, y, 0.49, y + 0.05, "#fff4dc", 3)
                rect(0.52, y, 0.56, y + 0.05, "#fff4dc", 3)
        else:
            polygon([(0.18, 0.48), (0.5, 0.21), (0.82, 0.48), (0.76, 0.48), (0.76, 0.82), (0.24, 0.82)], accent)
            rect(0.43, 0.61, 0.57, 0.82, accent_two)
            rect(0.3, 0.53, 0.4, 0.63, "#d7eef2", 4)
            rect(0.6, 0.53, 0.7, 0.63, "#d7eef2", 4)
            line((0.24, 0.48), (0.5, 0.25), (0.76, 0.48), color="#a34e48", width=8)
        ground()
    elif category.startswith("A scientific object"):
        if "microscope" in word:
            line((0.43, 0.25), (0.61, 0.25), (0.61, 0.38), (0.48, 0.43), (0.48, 0.64), color=accent, width=10)
            line((0.36, 0.64), (0.68, 0.64), (0.75, 0.79), (0.28, 0.79), (0.36, 0.64), color=BOT_INK, width=6)
            rect(0.39, 0.54, 0.58, 0.59, accent_two, 4)
        elif "telescope" in word or "binocular" in word:
            polygon([(0.24, 0.35), (0.75, 0.23), (0.8, 0.38), (0.29, 0.5)], accent)
            line((0.5, 0.45), (0.5, 0.78), color=BOT_INK, width=5)
            line((0.5, 0.61), (0.35, 0.82), color=BOT_INK, width=5)
            line((0.5, 0.61), (0.66, 0.82), color=BOT_INK, width=5)
        elif any(term in word for term in ("atom", "molecule", "solar system")):
            ellipse(0.5, 0.5, 0.06, 0.06, accent)
            ellipse(0.5, 0.5, 0.25, 0.11, accent_two)
            path(
                [
                    (0.5 + cos(angle) * 0.25, 0.5 + sin(angle) * 0.11)
                    for angle in [i * pi / 24 for i in range(49)]
                ],
                accent,
            )
            ellipse(0.5, 0.25, 0.03, 0.03, accent_two)
        else:
            polygon([(0.39, 0.23), (0.61, 0.23), (0.58, 0.39), (0.7, 0.69), (0.65, 0.78), (0.35, 0.78), (0.3, 0.69), (0.42, 0.39)], accent)
            line((0.36, 0.65), (0.64, 0.65), color="#5b9bd5", width=6)
            ellipse(0.5, 0.5, 0.04, 0.04, "#e5ae39", 12, 4)
    elif category.startswith("A useful object commonly found in a home"):
        if "clock" in word:
            ellipse(0.5, 0.48, 0.24, 0.24, accent)
            line((0.5, 0.48), (0.5, 0.31), color=BOT_INK, width=4)
            line((0.5, 0.48), (0.63, 0.54), color=BOT_INK, width=4)
        elif "lamp" in word:
            polygon([(0.4, 0.31), (0.6, 0.31), (0.7, 0.49), (0.3, 0.49)], accent)
            line((0.5, 0.49), (0.5, 0.77), color=BOT_INK, width=7)
            line((0.36, 0.78), (0.64, 0.78), color=accent, width=8)
        elif "chair" in word or "sofa" in word or "couch" in word:
            rect(0.29, 0.4, 0.71, 0.64, accent)
            line((0.29, 0.45), (0.22, 0.45), (0.22, 0.7), color=accent)
            line((0.71, 0.45), (0.78, 0.45), (0.78, 0.7), color=accent)
            line((0.35, 0.64), (0.33, 0.82), color=BOT_INK)
            line((0.65, 0.64), (0.67, 0.82), color=BOT_INK)
        elif "book" in word or "notebook" in word:
            polygon([(0.25, 0.31), (0.48, 0.37), (0.48, 0.78), (0.25, 0.71)], accent)
            polygon([(0.48, 0.37), (0.75, 0.3), (0.75, 0.7), (0.48, 0.78)], accent_two)
            line((0.31, 0.43), (0.43, 0.46), color="#fff4dc", width=3)
            line((0.54, 0.45), (0.69, 0.4), color="#fff4dc", width=3)
        else:
            rect(0.29, 0.3, 0.71, 0.68, accent)
            line((0.29, 0.68), (0.25, 0.83), color=BOT_INK)
            line((0.71, 0.68), (0.75, 0.83), color=BOT_INK)
            line((0.34, 0.38), (0.66, 0.38), color=accent_two, width=3)
    elif category.startswith("A plant"):
        if "tree" in word or "bonsai" in word:
            line((0.5, 0.81), (0.5, 0.48), color="#986338", width=12)
            line((0.5, 0.58), (0.35, 0.4), color="#986338", width=7)
            line((0.5, 0.56), (0.66, 0.37), color="#986338", width=7)
            ellipse(0.5, 0.33, 0.25, 0.19, accent)
            ellipse(0.35, 0.45, 0.14, 0.13, accent_two)
            ellipse(0.66, 0.44, 0.14, 0.13, accent)
        else:
            line((0.5, 0.8), (0.5, 0.46), color="#6f9c54", width=7)
            for x, y, side in ((0.42, 0.64, -1), (0.58, 0.57, 1), (0.42, 0.5, -1)):
                polygon([(0.5, y), (0.5 + side * 0.18, y - 0.11), (0.5 + side * 0.13, y + 0.03)], accent)
            ellipse(0.5, 0.35, 0.08, 0.08, "#e5ae39")
            for index in range(6):
                angle = index * pi / 3
                ellipse(0.5 + cos(angle) * 0.1, 0.35 + sin(angle) * 0.1, 0.055, 0.055, accent)
        ground()
    elif category.startswith("An object or activity connected to school"):
        if "pencil" in word or "crayon" in word or "pen" in word:
            polygon([(0.38, 0.75), (0.55, 0.27), (0.66, 0.3), (0.49, 0.78)], accent)
            polygon([(0.55, 0.27), (0.62, 0.15), (0.66, 0.3)], "#e5ae39")
            line((0.43, 0.63), (0.54, 0.67), color="#f7f4eb", width=3)
        elif "scissors" in word:
            ellipse(0.35, 0.65, 0.09, 0.09, accent)
            ellipse(0.63, 0.65, 0.09, 0.09, accent)
            line((0.4, 0.59), (0.68, 0.28), color=BOT_INK, width=5)
            line((0.58, 0.59), (0.3, 0.28), color=BOT_INK, width=5)
        else:
            polygon([(0.25, 0.29), (0.64, 0.24), (0.74, 0.7), (0.36, 0.77)], accent)
            line((0.35, 0.4), (0.63, 0.36), color="#fff4dc", width=3)
            line((0.37, 0.49), (0.65, 0.45), color="#fff4dc", width=3)
            line((0.39, 0.58), (0.67, 0.54), color="#fff4dc", width=3)
    elif category.startswith("A toy"):
        if "balloon" in word:
            ellipse(0.5, 0.42, 0.18, 0.23, accent)
            polygon([(0.46, 0.64), (0.54, 0.64), (0.5, 0.71)], accent)
            line((0.5, 0.71), (0.47, 0.84), (0.52, 0.91), color=accent_two, width=3)
        elif "kite" in word:
            polygon([(0.5, 0.2), (0.72, 0.47), (0.5, 0.73), (0.28, 0.47)], accent)
            line((0.5, 0.2), (0.5, 0.73), color="#fff4dc", width=3)
            line((0.28, 0.47), (0.72, 0.47), color="#fff4dc", width=3)
            line((0.5, 0.73), (0.55, 0.83), (0.48, 0.87), (0.54, 0.91), color=accent_two, width=4)
        elif "teddy" in word or "bear" in word:
            ellipse(0.5, 0.36, 0.14, 0.14, accent)
            ellipse(0.5, 0.61, 0.22, 0.2, accent)
            ellipse(0.4, 0.25, 0.06, 0.06, accent)
            ellipse(0.6, 0.25, 0.06, 0.06, accent)
            ellipse(0.5, 0.39, 0.035, 0.035, "#fff4dc", 12, 3)
        else:
            rect(0.3, 0.34, 0.7, 0.72, accent)
            for x in (0.42, 0.58):
                ellipse(x, 0.48, 0.025, 0.03, "#fff4dc", 12, 3)
            line((0.43, 0.62), (0.57, 0.62), color="#fff4dc", width=3)
            ground()
    elif category.startswith("A person, place, or object from a story"):
        if "dragon" in word:
            ellipse(0.48, 0.56, 0.23, 0.12, accent)
            ellipse(0.71, 0.43, 0.1, 0.09, accent)
            polygon([(0.36, 0.54), (0.17, 0.31), (0.43, 0.42), (0.5, 0.54)], accent_two)
            polygon([(0.53, 0.53), (0.74, 0.26), (0.69, 0.54)], accent_two)
            line((0.68, 0.38), (0.7, 0.33), color="#e5ae39", width=3)
            line((0.77, 0.45), (0.88, 0.48), color="#e56f51", width=5)
            line((0.37, 0.63), (0.33, 0.78), color=BOT_INK)
            line((0.57, 0.64), (0.61, 0.78), color=BOT_INK)
        elif "treasure chest" in word or "gift box" in word:
            rect(0.24, 0.48, 0.76, 0.78, accent)
            polygon([(0.25, 0.47), (0.32, 0.3), (0.68, 0.3), (0.75, 0.47)], accent_two)
            line((0.5, 0.48), (0.5, 0.78), color="#e5ae39", width=7)
            ellipse(0.5, 0.61, 0.035, 0.035, "#e5ae39", 12, 3)
        else:
            ellipse(0.5, 0.32, 0.1, 0.1, accent_two)
            line((0.5, 0.42), (0.5, 0.76), color=accent, width=12)
            polygon([(0.42, 0.33), (0.4, 0.19), (0.5, 0.27), (0.6, 0.19), (0.58, 0.33)], "#e5ae39")
            line((0.5, 0.54), (0.31, 0.65), color=accent, width=7)
            line((0.5, 0.54), (0.69, 0.65), color=accent, width=7)
    else:
        ellipse(0.5, 0.5, 0.23, 0.23, accent)
        star(0.5, 0.5, 0.14)
        line((0.25, 0.82), (0.75, 0.82), color=accent_two)

    return strokes

BOT_GUESS_CHATTER = ("lol", "hmm", "ooh", "so close", "wait what", "😂", "nice one", "getting there")
BOT_GUESS_CLOSE = (
    "is it an animal?", "i can see it", "almost", "hmm 🤔", "got it soon",
)


@dataclass
class DrawingPlayer:
    id: str
    name: str
    score: int = 0
    turns_drawn: int = 0
    ratings_total: int = 0
    ratings_count: int = 0


@dataclass
class DrawingRoom:
    id: str
    creator_id: str
    players: list[DrawingPlayer]
    seat_users: dict[str, str]
    status: str = "waiting"
    drawer_order: list[str] = field(default_factory=list)
    drawer_index: int = 0
    word: str = ""
    word_hint: str = ""
    word_choices: list[dict] = field(default_factory=list)
    selection_started_at: float | None = None
    turn_started_at: float | None = None
    rating_started_at: float | None = None
    strokes: list[dict] = field(default_factory=list)
    messages: list[dict] = field(default_factory=list)
    guessed: set[str] = field(default_factory=set)
    ratings: dict[str, int] = field(default_factory=dict)
    round_results: list[dict] = field(default_factory=list)
    started_at: float | None = None
    history_saved: bool = False
    spectators: dict[str, dict] = field(default_factory=dict)
    seat_profiles: dict[str, dict] = field(default_factory=dict)
    bot_players: set[str] = field(default_factory=set)
    matchmaking: bool = False
    matchmaking_started_at: float | None = None
    matchmaking_deadline: float | None = None
    bot_arrivals: list[float] = field(default_factory=list)
    bot_plan: list[dict] = field(default_factory=list)
    bot_drawing_plan: list[dict] = field(default_factory=list)
    missed_turns: dict[str, int] = field(default_factory=dict)
    auto_kicked_users: set[str] = field(default_factory=set)


_ROOM_DEFAULTS = {
    "seat_profiles": dict,
    "bot_players": set,
    "bot_arrivals": list,
    "bot_plan": list,
    "bot_drawing_plan": list,
    "missed_turns": dict,
    "auto_kicked_users": set,
    "matchmaking": lambda: False,
    "matchmaking_started_at": lambda: None,
    "matchmaking_deadline": lambda: None,
}


class DrawingManager:
    def __init__(self, store, history):
        self.store = store
        self.history = history

    @staticmethod
    def _key(room_id):
        return f"drawing-guess:{room_id.upper()}"

    async def get(self, room_id):
        room = await self.store.get(self._key(room_id))
        if room is None:
            raise KeyError("Drawing & Guess room not found.")
        if not hasattr(room, "spectators"):
            room.spectators = {}
        for attribute, factory in _ROOM_DEFAULTS.items():
            if not hasattr(room, attribute):
                setattr(room, attribute, factory())
        return room

    async def save(self, room):
        await self.store.set(self._key(room.id), room, ROOM_TTL_SECONDS)

    @staticmethod
    def player_for_user(room, user_id):
        if user_id in getattr(room, "auto_kicked_users", set()):
            raise PermissionError(
                "You were removed from this quick match after missing three turns."
            )
        player_id = next(
            (pid for pid, uid in room.seat_users.items() if uid == user_id),
            None,
        )
        player = next((p for p in room.players if p.id == player_id), None)
        if player is None:
            raise PermissionError("You are not a player in this Drawing & Guess room.")
        return player

    async def _tick(self, room):
        now = time.time()
        changed = False
        if room.status == "waiting" and room.matchmaking:
            return self._sync_search(room)
        if room.status == "choosing":
            drawer_id = room.drawer_order[room.drawer_index]
            if drawer_id in room.bot_players:
                round_index = len(room.round_results)
                rng = random.Random(f"{room.id}:{round_index}:word-choice")
                if (
                    room.selection_started_at is not None
                    and now - room.selection_started_at >= think_seconds(rng)
                ):
                    self._choose_word(
                        room,
                        random.choice(room.word_choices)["word"],
                        started_at=now,
                    )
                    changed = True
            elif (
                room.selection_started_at is not None
                and now - room.selection_started_at >= WORD_SELECTION_SECONDS
            ):
                self._choose_word(
                    room,
                    random.choice(room.word_choices)["word"],
                    started_at=now,
                )
                changed = True
        if room.bot_players and room.status == "playing":
            changed = self._run_bot_drawing(room, now) or changed
            changed = self._run_bot_guessers(room, now) or changed
        if (
            room.status == "playing"
            and room.turn_started_at is not None
            and now - room.turn_started_at >= TURN_SECONDS
        ):
            kicked_player_id = self._start_rating(room, timed_out=True)
            if kicked_player_id:
                await announce_auto_takeover(
                    self.store,
                    self._key(room.id),
                    kicked_player_id,
                )
            changed = True
        if room.bot_players and room.status == "rating":
            changed = self._run_bot_raters(room, now) or changed
        if (
            room.status == "rating"
            and room.rating_started_at is not None
            and now - room.rating_started_at >= RATING_SECONDS
        ):
            self._advance(room)
            changed = True
        return changed

    # ------------------------------------------------------- quick match

    def _add_bot(self, room):
        identity = bot_identity(
            seed=f"{room.id}:{secrets.token_hex(3)}",
            taken=[item.name for item in room.players],
        )
        bot = DrawingPlayer(secrets.token_urlsafe(12), identity["name"])
        room.players.append(bot)
        room.bot_players.add(bot.id)
        room.seat_profiles[bot.id] = identity
        return bot

    def _sync_search(self, room):
        if room.status != "waiting" or not room.matchmaking:
            return False
        wanted, target, closed = search_plan(room, MAX_PLAYERS)
        changed = False
        bots = [item for item in room.players if item.id in room.bot_players]
        while len(bots) > target:
            bot = bots.pop()
            room.players.remove(bot)
            room.bot_players.discard(bot.id)
            room.seat_profiles.pop(bot.id, None)
            changed = True
        while len(bots) < wanted:
            bots.append(self._add_bot(room))
            changed = True
        if closed and len(room.players) >= 2:
            humans = [item.id for item in room.players if item.id not in room.bot_players]
            bot_ids = [item.id for item in room.players if item.id in room.bot_players]
            random.shuffle(humans)
            random.shuffle(bot_ids)
            order = humans + bot_ids
            while len(order) < MIN_QUICK_ROUNDS:
                order.extend(order[:MIN_QUICK_ROUNDS - len(order)])
            room.drawer_order = order
            room.drawer_index = 0
            room.started_at = time.time()
            room.matchmaking_deadline = None
            self._start_turn(room)
            changed = True
        return changed

    async def _lobby_alive(self, room):
        presence = await self.store.room_presence(self._key(room.id))
        return any(
            presence.get(player.id, "online") != "left"
            for player in room.players
            if player.id not in room.bot_players
        )

    async def quick_match(self, user_id, player_name, profile=None):
        async with self.store.room_lock("matchmaking:drawing"):
            now = time.time()
            candidate = None
            for room in list(getattr(self.store, "data", {}).values()):
                if not isinstance(room, DrawingRoom) or not getattr(room, "matchmaking", False):
                    continue
                if room.status != "waiting":
                    continue
                if user_id in room.seat_users.values():
                    return room, self.player_for_user(room, user_id)
                if (
                    candidate is None
                    and now < (room.matchmaking_deadline or 0)
                    and human_count(room) < MAX_PLAYERS
                    and await self._lobby_alive(room)
                ):
                    candidate = room

            if candidate is None:
                room, player = await self.create(user_id, player_name)
                room.seat_profiles[player.id] = profile or {}
                open_search(room, now)
                await self.save(room)
                return room, player

            room = candidate
            name = player_name.strip()
            if any(item.name.casefold() == name.casefold() for item in room.players):
                name = f"{name[:26]}_{secrets.randbelow(90) + 10}"
            player = DrawingPlayer(secrets.token_urlsafe(12), name)
            room.players.append(player)
            room.seat_users[player.id] = user_id
            room.seat_profiles[player.id] = profile or {}
            extend_for_human(room, now)
            await self.save(room)
            await self.store.touch_presence(self._key(room.id), player.id)
            return room, player

    async def leave_lobby(self, room_id, user_id):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            player = self.player_for_user(room, user_id)
            await self.store.mark_left(key, player.id)
            if room.status == "waiting" and room.matchmaking:
                room.players.remove(player)
                room.seat_users.pop(player.id, None)
                room.seat_profiles.pop(player.id, None)
                if human_count(room) == 0:
                    room.players.clear()
                    room.bot_players.clear()
                    room.matchmaking = False
                await self.save(room)
            return {"left": True}

    # --------------------------------------------------------------- bots

    @staticmethod
    def _plan_bot_round(room):
        """Schedule when each bot guesses, chats and whether it solves the word."""
        drawer_id = room.drawer_order[room.drawer_index]
        plan = []
        decoys = [item["word"] for item in choose_prompts([room.word], 4)]
        for bot_id in room.bot_players:
            if bot_id == drawer_id:
                continue
            skill = room.seat_profiles.get(bot_id, {}).get("skill", "balanced")
            solve_chance = {"cautious": 0.55, "balanced": 0.66, "bold": 0.62, "calculated": 0.8}[skill]
            if random.random() < solve_chance:
                plan.append({"bot": bot_id, "at": random.uniform(13, 50), "kind": "correct", "text": room.word})
            for _ in range(random.randint(0, 2)):
                plan.append({"bot": bot_id, "at": random.uniform(4, 46), "kind": "guess", "text": random.choice(decoys)})
            if random.random() < 0.55:
                plan.append({"bot": bot_id, "at": random.uniform(6, 48), "kind": "chat", "text": random.choice(BOT_GUESS_CHATTER + BOT_GUESS_CLOSE)})
        # guesses that come in after the correct answer would be ignored; keep them before it
        for entry in plan:
            if entry["kind"] == "guess":
                correct = next((e for e in plan if e["bot"] == entry["bot"] and e["kind"] == "correct"), None)
                if correct and entry["at"] >= correct["at"]:
                    entry["at"] = max(2.0, correct["at"] - random.uniform(2, 8))
        room.bot_plan = sorted(plan, key=lambda item: item["at"])

    def _run_bot_guessers(self, room, now):
        if room.turn_started_at is None or not room.bot_plan:
            return False
        elapsed = now - room.turn_started_at
        changed = False
        remaining = []
        for entry in room.bot_plan:
            if entry["at"] > elapsed:
                remaining.append(entry)
                continue
            bot = next((item for item in room.players if item.id == entry["bot"]), None)
            if bot is None or bot.id in room.guessed or room.status != "playing":
                continue
            # a human guesser would wait until there is something on the canvas
            if entry["kind"] != "chat" and len(room.strokes) < (2 if entry["kind"] == "correct" else 1):
                entry["at"] = elapsed + random.uniform(1.5, 3.5)
                remaining.append(entry)
                continue
            self._apply_guess(room, bot, entry["text"], as_chat=entry["kind"] == "chat")
            changed = True
        room.bot_plan = remaining
        return changed

    def _run_bot_drawing(self, room, now):
        drawer_id = room.drawer_order[room.drawer_index]
        if (
            drawer_id not in room.bot_players
            or room.turn_started_at is None
            or not room.bot_drawing_plan
        ):
            return False
        elapsed = now - room.turn_started_at
        due_index = next(
            (
                index for index, entry in enumerate(room.bot_drawing_plan)
                if entry["at"] <= elapsed
            ),
            None,
        )
        if due_index is None:
            return False
        entry = room.bot_drawing_plan.pop(due_index)
        if len(room.strokes) >= MAX_STROKES:
            room.bot_drawing_plan.clear()
            return False
        room.strokes.append(entry["stroke"])
        lateness = max(0, elapsed - entry["at"])
        for remaining in room.bot_drawing_plan[due_index:]:
            remaining["at"] += lateness
        return True

    def _run_bot_raters(self, room, now):
        if room.rating_started_at is None or not room.bot_plan:
            return False
        elapsed = now - room.rating_started_at
        changed = False
        remaining = []
        for entry in room.bot_plan:
            if entry["at"] > elapsed:
                remaining.append(entry)
                continue
            bot = next((item for item in room.players if item.id == entry["bot"]), None)
            if bot is not None and bot.id not in room.ratings:
                self._apply_rating(room, bot, entry["value"])
                changed = True
        room.bot_plan = remaining
        return changed

    @staticmethod
    def _plan_bot_ratings(room):
        drawer_id = room.drawer_order[room.drawer_index]
        busy = min(1.0, len(room.strokes) / 12)
        room.bot_plan = sorted(
            (
                {
                    "bot": bot_id,
                    "at": random.uniform(1.2, 5.2),
                    "value": max(1, min(5, round(random.gauss(2.6 + busy * 1.6, 0.9)))),
                }
                for bot_id in room.bot_players
                if bot_id != drawer_id
            ),
            key=lambda item: item["at"],
        )

    async def _get_for_room_user(self, room_id, user_id):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            before = (room.status, room.drawer_index)
            changed = await self._tick(room)
            if changed or before != (room.status, room.drawer_index):
                await self.save(room)
        if user_id in room.spectators:
            await self.store.touch_presence(key, f"spectator:{user_id}")
            return room, None
        player = self.player_for_user(room, user_id)
        await self.store.touch_presence(key, player.id)
        return room, player

    async def _get_for_user(self, room_id, user_id):
        room, player = await self._get_for_room_user(room_id, user_id)
        if player is None:
            raise PermissionError("Spectators cannot take part in the drawing game.")
        return room, player

    async def get_for_user(self, room_id, user_id):
        return await self._get_for_user(room_id, user_id)

    async def create(self, user_id, player_name, profile=None):
        name = player_name.strip()
        if not name:
            raise ValueError("Player name cannot be empty.")
        room_id = "".join(secrets.choice(ROOM_ALPHABET) for _ in range(5))
        player = DrawingPlayer(secrets.token_urlsafe(12), name)
        room = DrawingRoom(
            id=room_id,
            creator_id=user_id,
            players=[player],
            seat_users={player.id: user_id},
            seat_profiles={player.id: profile or {}},
        )
        await self.save(room)
        await self.store.touch_presence(self._key(room.id), player.id)
        return room, player

    async def join(self, room_id, user_id, player_name, profile=None):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            name = player_name.strip()
            if not name:
                raise ValueError("Player name cannot be empty.")
            if room.status != "waiting":
                raise RuntimeError("This drawing game has already started.")
            if len(room.players) >= MAX_PLAYERS:
                raise ValueError("Drawing & Guess rooms support up to 8 players.")
            if user_id in room.seat_users.values():
                raise ValueError("You already have a seat in this room.")
            if any(player.name.casefold() == name.casefold() for player in room.players):
                raise ValueError("Name already used.")
            if user_id in room.spectators:
                raise ValueError("Leave spectator mode before joining as a player.")
            player = DrawingPlayer(secrets.token_urlsafe(12), name)
            room.players.append(player)
            room.seat_users[player.id] = user_id
            room.seat_profiles[player.id] = profile or {}
            await self.save(room)
            await self.store.touch_presence(key, player.id)
            return room, player

    async def start(self, room_id, user_id):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            self.player_for_user(room, user_id)
            if room.matchmaking:
                raise PermissionError("Quick match tables start automatically.")
            if room.creator_id != user_id:
                raise PermissionError("Only the host can start the drawing game.")
            if room.status != "waiting":
                raise RuntimeError("This drawing game has already started.")
            if len(room.players) < 2:
                raise ValueError("At least 2 players are required.")
            room.drawer_order = [player.id for player in room.players]
            random.shuffle(room.drawer_order)
            room.drawer_index = 0
            room.started_at = time.time()
            self._start_turn(room)
            await self.save(room)
            return room

    @staticmethod
    def _start_turn(room):
        drawer_id = room.drawer_order[room.drawer_index]
        drawer = next(player for player in room.players if player.id == drawer_id)
        drawer.turns_drawn += 1
        previous_words = [
            result["word"] for result in room.round_results[-30:]
        ]
        room.word = ""
        room.word_hint = ""
        room.word_choices = choose_prompts(previous_words)
        room.selection_started_at = time.time()
        room.turn_started_at = None
        room.rating_started_at = None
        room.status = "choosing"
        room.strokes = []
        room.bot_drawing_plan = []
        room.ratings = {}
        room.guessed = set()
        room.messages = []
        room.messages.append({
            "id": secrets.token_urlsafe(8),
            "type": "system",
            "text": f"{drawer.name} is choosing a secret word.",
            "created_at": time.time(),
        })

    @staticmethod
    def _choose_word(room, word, started_at=None):
        choice = next(
            (
                option for option in room.word_choices
                if option["word"].casefold() == word.casefold()
            ),
            None,
        )
        if choice is None:
            raise ValueError("Choose one of the four words shown on your screen.")
        drawer_id = room.drawer_order[room.drawer_index]
        drawer = next(player for player in room.players if player.id == drawer_id)
        room.word = choice["word"]
        room.word_hint = hint_for(room.word, 0)
        room.word_choices = []
        room.selection_started_at = None
        room.turn_started_at = started_at if started_at is not None else time.time()
        room.status = "playing"
        room.strokes = []
        room.bot_drawing_plan = []
        if room.bot_players:
            DrawingManager._plan_bot_round(room)
        room.messages = [{
            "id": secrets.token_urlsafe(8),
            "type": "system",
            "text": f"{drawer.name} is drawing. Guess the word!",
            "created_at": time.time(),
        }]
        if drawer_id in room.bot_players:
            sketch = _bot_sketch(room.word)
            rng = random.Random(f"{room.id}:{len(room.round_results)}:{room.word}")
            at = 1.0
            room.bot_drawing_plan = []
            for stroke in sketch:
                at += rng.uniform(2.0, 2.8)
                room.bot_drawing_plan.append({"at": at, "stroke": stroke})

    def _start_rating(self, room, timed_out=False):
        drawer_id = room.drawer_order[room.drawer_index]
        drawer = next(player for player in room.players if player.id == drawer_id)
        kicked_player_id = None
        if (
            timed_out
            and room.matchmaking
            and not room.strokes
            and drawer.id not in room.bot_players
        ):
            missed_turns = record_missed_turn(room, drawer.id)
            if missed_turns >= MISSED_TURN_LIMIT:
                hand_over_to_bot(room, drawer.id)
                kicked_player_id = drawer.id
                room.messages.append({
                    "id": secrets.token_urlsafe(8),
                    "type": "system",
                    "text": f"{drawer.name} was moved to automatic play after missing three drawing turns.",
                    "created_at": time.time(),
                })
        room.status = "rating"
        room.rating_started_at = time.time()
        room.turn_started_at = None
        room.round_results.append({
            "drawer_id": drawer.id,
            "drawer_name": drawer.name,
            "word": room.word,
            "strokes": list(room.strokes),
            "ratings": [],
            "timed_out": timed_out,
        })
        if len(room.round_results) > MAX_PLAYERS:
            room.round_results = room.round_results[-MAX_PLAYERS:]
        room.bot_plan = []
        room.bot_drawing_plan = []
        if room.bot_players:
            DrawingManager._plan_bot_ratings(room)
        return kicked_player_id

    def _advance(self, room):
        if room.status != "rating":
            return
        if room.drawer_index + 1 >= len(room.drawer_order):
            room.status = "finished"
            room.rating_started_at = None
            if not room.history_saved:
                self.history.save_drawing_match(room)
            return
        room.drawer_index += 1
        self._start_turn(room)

    async def state(self, room_id, user_id):
        room, player = await self._get_for_room_user(room_id, user_id)
        drawer_id = (
            room.drawer_order[room.drawer_index]
            if room.drawer_order and room.drawer_index < len(room.drawer_order)
            else None
        )
        now = time.time()
        time_left = (
            max(0, TURN_SECONDS - int(now - room.turn_started_at))
            if room.status == "playing" and room.turn_started_at is not None
            else 0
        )
        elapsed = (
            int(now - room.turn_started_at)
            if room.status == "playing" and room.turn_started_at is not None
            else 0
        )
        hint = None
        if room.status == "playing" and elapsed >= HINT_INTERVAL_SECONDS:
            hint = room.word_hint
        if room.status == "playing" and elapsed >= HINT_INTERVAL_SECONDS * 2:
            hint = hint_for(room.word, 1)
            reveal_count = min(len(room.word), max(1, len(room.word) // 3))
            pattern = "".join(
                letter.upper() if index < reveal_count or letter == " " else "_"
                for index, letter in enumerate(room.word)
            )
            hint = f"{hint} · {pattern}"
        current_result = room.round_results[-1] if room.status == "rating" and room.round_results else None
        return {
            "game_id": room.id,
            "status": room.status,
            "is_host": room.creator_id == user_id and not room.matchmaking,
            "matchmaking": room.matchmaking,
            "is_spectator": player is None,
            "player_id": player.id if player else None,
            "drawer_id": drawer_id,
            "is_drawer": player is not None and player.id == drawer_id,
            "word": (
                room.word
                if player is not None
                and player.id == drawer_id
                and room.status == "playing"
                else None
            ),
            "word_choices": (
                [choice["word"] for choice in room.word_choices]
                if player is not None and player.id == drawer_id and room.status == "choosing"
                else []
            ),
            "selection_time_left": (
                max(
                    0,
                    WORD_SELECTION_SECONDS
                    - int(now - room.selection_started_at),
                )
                if room.status == "choosing"
                and room.selection_started_at is not None
                else 0
            ),
            "hint": hint,
            "time_left": time_left,
            "rating_time_left": (
                max(0, RATING_SECONDS - int(now - room.rating_started_at))
                if room.status == "rating" and room.rating_started_at is not None
                else 0
            ),
            "players": [
                {
                    "id": item.id,
                    "name": item.name,
                    "picture": room.seat_profiles.get(item.id, {}).get("picture"),
                    "city": room.seat_profiles.get(item.id, {}).get("city"),
                    "is_bot": item.id in room.bot_players,
                    "score": item.score,
                    "turns_drawn": item.turns_drawn,
                    "average_rating": (
                        round(item.ratings_total / item.ratings_count, 1)
                        if item.ratings_count else None
                    ),
                    "guessed": item.id in room.guessed,
                }
                for item in room.players
            ],
            "strokes": room.strokes if room.status in ("playing", "rating") else [],
            "messages": room.messages[-50:],
            "round_result": current_result,
            "ratings": room.ratings,
            "my_rating": room.ratings.get(player.id) if player else None,
            "rounds_played": len(room.round_results),
            "rounds_total": len(room.drawer_order),
        }

    async def choose_word(self, room_id, user_id, word):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            await self._tick(room)
            player = self.player_for_user(room, user_id)
            if room.status != "choosing":
                raise RuntimeError("Word selection is not open.")
            if room.drawer_order[room.drawer_index] != player.id:
                raise PermissionError("Only the current drawer can choose a word.")
            self._choose_word(room, word)
            await self.save(room)

    async def add_stroke(self, room_id, user_id, stroke):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            await self._tick(room)
            player = self.player_for_user(room, user_id)
            self._require_drawer(room, player)
            if len(room.strokes) >= MAX_STROKES:
                raise ValueError("This round has reached its drawing stroke limit.")
            reset_missed_turns(room, player.id)
            room.strokes.append(stroke)
            await self.save(room)

    async def clear_canvas(self, room_id, user_id):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            await self._tick(room)
            player = self.player_for_user(room, user_id)
            self._require_drawer(room, player)
            room.strokes.clear()
            await self.save(room)

    @staticmethod
    def _require_drawer(room, player):
        if room.status != "playing":
            raise RuntimeError("Drawing is only available during a drawing turn.")
        if room.drawer_order[room.drawer_index] != player.id:
            raise PermissionError("Only the current drawer can change the canvas.")

    def _apply_guess(self, room, player, text, as_chat=False):
        drawer_id = room.drawer_order[room.drawer_index]
        guess_text = text.strip()[:100]
        if not guess_text:
            raise ValueError("Enter a guess or a short chat message.")
        already_guessed = player.id in room.guessed
        is_reaction = as_chat or not any(character.isalnum() for character in guess_text)
        correct = not already_guessed and not is_reaction and (
            _normalize_guess(guess_text) == _normalize_guess(room.word)
        )
        room.messages.append({
            "id": secrets.token_urlsafe(8),
            "type": (
                "correct" if correct
                else "chat" if already_guessed or is_reaction
                else "guess"
            ),
            "player_id": player.id,
            "player_name": player.name,
            "text": (
                f"{player.name} guessed it!"
                if correct else guess_text
            ),
            "created_at": time.time(),
        })
        if correct:
            room.guessed.add(player.id)
            player.score += max(5, 10 + room_time_left(room))
            drawer = next(item for item in room.players if item.id == drawer_id)
            drawer.score += 5
            if all(
                item.id == drawer_id or item.id in room.guessed
                for item in room.players
            ):
                self._start_rating(room)
        room.messages = room.messages[-50:]
        return correct

    @staticmethod
    def _apply_rating(room, player, value):
        drawer_id = room.drawer_order[room.drawer_index]
        room.ratings[player.id] = value
        drawer = next(item for item in room.players if item.id == drawer_id)
        drawer.ratings_total += value
        drawer.ratings_count += 1
        if room.round_results:
            room.round_results[-1]["ratings"].append({
                "player_id": player.id,
                "player_name": player.name,
                "value": value,
            })

    async def guess(self, room_id, user_id, text):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            await self._tick(room)
            player = self.player_for_user(room, user_id)
            if room.status != "playing":
                raise RuntimeError("Guesses are only accepted during a drawing turn.")
            drawer_id = room.drawer_order[room.drawer_index]
            if player.id == drawer_id:
                raise PermissionError("The drawer cannot guess their own word.")
            correct = self._apply_guess(room, player, text)
            await self.save(room)
            return correct

    async def chat(self, room_id, user_id, text):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            await self._tick(room)
            if room.status not in ("choosing", "playing", "rating"):
                raise RuntimeError("Chat is available while a game is in progress.")
            player_id = next(
                (pid for pid, uid in room.seat_users.items() if uid == user_id),
                None,
            )
            if player_id is not None:
                player = self.player_for_user(room, user_id)
                player_name = player.name
            elif user_id in room.spectators:
                profile = room.spectators[user_id]
                player_id = f"spectator:{user_id}"
                player_name = profile.get("display_name") or "Spectator"
            else:
                raise PermissionError("You are not a member of this drawing room.")
            message = text.strip()[:100]
            if not message:
                raise ValueError("Enter a chat message.")
            room.messages.append({
                "id": secrets.token_urlsafe(8),
                "type": "chat",
                "player_id": player_id,
                "player_name": player_name,
                "text": message,
                "created_at": time.time(),
            })
            room.messages = room.messages[-50:]
            await self.save(room)

    async def spectate(self, room_id, user_id, profile=None):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            if user_id in room.seat_users.values():
                raise ValueError("You already have a player seat in this room.")
            room.spectators[user_id] = profile or {}
            await self.save(room)
            await self.store.touch_presence(key, f"spectator:{user_id}")
            return room

    async def remove_spectator(self, room_id, user_id):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            if room.spectators.pop(user_id, None) is None:
                raise PermissionError("You are not spectating this room.")
            await self.store.mark_left(key, f"spectator:{user_id}")
            await self.save(room)

    async def rate(self, room_id, user_id, value):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            await self._tick(room)
            player = self.player_for_user(room, user_id)
            if room.status != "rating":
                raise RuntimeError("Drawing ratings are only open after a turn.")
            drawer_id = room.drawer_order[room.drawer_index]
            if player.id == drawer_id:
                raise PermissionError("You cannot rate your own drawing.")
            if player.id in room.ratings:
                raise ValueError("You have already rated this drawing.")
            self._apply_rating(room, player, value)
            await self.save(room)

    async def public_room(self, room, user_id):
        room, player = await self._get_for_room_user(room.id, user_id)
        key = self._key(room.id)
        presence = await self.store.room_presence(key)
        return {
            "game_id": room.id,
            "game_type": "drawing_guess",
            "status": room.status,
            "is_host": room.creator_id == user_id and not room.matchmaking,
            "is_spectator": player is None,
            "player_id": player.id if player else None,
            **lobby_fields(room, MAX_PLAYERS),
            "players": [
                {
                    "id": item.id,
                    "name": item.name,
                    "picture": room.seat_profiles.get(item.id, {}).get("picture"),
                    "city": room.seat_profiles.get(item.id, {}).get("city"),
                    "is_bot": item.id in room.bot_players,
                    "score": item.score,
                    "presence": presence.get(item.id, "online"),
                }
                for item in room.players
            ],
            "spectators": [
                profile.get("display_name") or "Spectator"
                for spectator_id, profile in room.spectators.items()
                if presence.get(f"spectator:{spectator_id}") == "online"
            ],
        }


def _normalize_guess(value):
    return "".join(character for character in value.casefold() if character.isalnum())


def room_time_left(room):
    if room.turn_started_at is None:
        return 0
    return max(0, TURN_SECONDS - int(time.time() - room.turn_started_at))
