from base64 import b64encode

FREE_AVATARS = {
    "fox": ("🦊", "#d97732", "#f5b96c"),
    "tiger": ("🐯", "#d95d39", "#ffb44d"),
    "panda": ("🐼", "#586a70", "#c8ded8"),
    "wolf": ("🐺", "#566178", "#bac8dc"),
    "owl": ("🦉", "#7a5a37", "#e7c17d"),
    "cat": ("🐱", "#bb6c54", "#f3b99a"),
    "dog": ("🐶", "#a7663b", "#f2cb8b"),
    "dragon": ("🐉", "#26795b", "#69d3a0"),
    "robot": ("🤖", "#426782", "#91d5e8"),
    "alien": ("👽", "#4b8c5b", "#a6ed9f"),
    "ninja": ("🥷", "#564b81", "#bea9ee"),
    "crown": ("👑", "#8a6d28", "#f6d766"),
}


def avatar_picture(avatar_id: str | None) -> str | None:
    if avatar_id is None:
        return None
    avatar = FREE_AVATARS.get(avatar_id)
    if avatar is None:
        raise ValueError("Unknown avatar.")
    emoji, start, end = avatar
    svg = (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">'
        '<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">'
        f'<stop stop-color="{start}"/><stop offset="1" stop-color="{end}"/>'
        '</linearGradient></defs><circle cx="64" cy="64" r="62" fill="url(#bg)"/>'
        '<circle cx="64" cy="64" r="57" fill="none" stroke="#ffffff66" stroke-width="3"/>'
        f'<text x="64" y="91" text-anchor="middle" font-size="72">{emoji}</text>'
        '</svg>'
    )
    return "data:image/svg+xml;base64," + b64encode(svg.encode("utf-8")).decode("ascii")
