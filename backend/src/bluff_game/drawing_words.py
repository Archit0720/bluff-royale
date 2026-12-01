import random

_ADJECTIVES = (
    "sleepy", "tiny", "giant", "dancing", "flying", "curious", "glowing",
    "frozen", "hungry", "happy", "mysterious", "colorful", "ancient",
    "bouncy", "brave", "clumsy", "cosmic", "crystal", "fluffy", "friendly",
    "fuzzy", "gentle", "hidden", "jolly", "lucky", "magical", "melting",
    "miniature", "noisy", "painted", "playful", "polka-dot", "quiet",
    "rainbow", "robotic", "rocky", "shiny", "silly", "singing", "slippery",
    "smiling", "sparkly", "speedy", "spotted", "striped", "sunny", "super",
    " wobbly", "wooden", "woolly", "wonderful", "zigzag", "backwards",
    "bubble", "cactus", "cartoon", "electric", "invisible", "paper",
    "rubber", "secret", "upside-down", "waterproof", "wind-up", "winter",
)

_NOUNS = (
    "airplane", "anchor", "apple", "astronaut", "avocado", "backpack",
    "balloon", "banana", "bicycle", " binoculars", "birdhouse", "blender",
    "book", "boomerang", "bottle", "butterfly", "camera", "campfire",
    "candle", "castle", "cat", "caterpillar", "cheese", "chessboard",
    "clock", "cloud", "coconut", "compass", "crown", "cucumber", "cupcake",
    "dinosaur", "doctor", "dragon", "drum", "eagle", "elephant", "envelope",
    "feather", "firefighter", "fireworks", "fishbowl", "flashlight",
    "flowerpot", "football", "fountain", "frog", "garden", "giraffe",
    "glasses", "guitar", "hamburger", "helicopter", "helmet", " igloo",
    "island", "jellyfish", "kangaroo", "key", "kite", "ladder", "lighthouse",
    "lightning", "lollipop", "mailbox", "map", "mermaid", "microscope",
    "moon", "motorcycle", "mountain", "mushroom", "necklace", "octopus",
    "paintbrush", "pancake", "parachute", "parrot", "penguin", "piano",
    "pineapple", "pirate", "pizza", "planet", "pumpkin", "rainbow",
    "robot", "rocket", "sandcastle", "satellite", "scarecrow", "seahorse",
    "shark", "ship", "skateboard", "snowman", "spaceship", "spider",
    "suitcase", "sunglasses", "teapot", "telescope", "tent", "tiger",
    "toaster", "toothbrush", "train", "trombone", "turtle", "umbrella",
    "unicorn", "volcano", "waterfall", "windmill", "wizard", "yacht",
    " yo-yo", "zebra",
)

_ADJECTIVES = tuple(word.strip() for word in _ADJECTIVES)
_NOUNS = tuple(word.strip() for word in _NOUNS)
PROMPTS = tuple(
    f"{adjective} {noun}"
    for adjective in _ADJECTIVES
    for noun in _NOUNS
)

if len(PROMPTS) < 2000 or len(set(PROMPTS)) != len(PROMPTS):
    raise RuntimeError("The drawing prompt bank must contain 2,000 unique prompts.")


def choose_prompt(excluded=()):
    available = tuple(prompt for prompt in PROMPTS if prompt not in excluded)
    if not available:
        available = PROMPTS
    return random.choice(available)
