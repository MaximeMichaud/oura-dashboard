"""Small tab icons drawn locally, so opening a dashboard does not contact a font service."""

_SYMBOLS = {
    "health_metrics": "M4 16h6l3-9 5 18 3-9h7",
    "dashboard": "M6 6h7v7H6z M19 6h7v7h-7z M6 19h7v7H6z M19 19h7v7h-7z",
    "bedtime": "M16 5a11 11 0 1 0 11 14A10 10 0 0 1 16 5z",
    "bolt": "M18 4 7 18h8l-1 10 11-15h-8z",
    "directions_run": "M5 24h6l5-8-3-5-4 4 M14 11l4-2 5 6h4 M16 16l6 3 2 7 M21 5h1v1h-1z",
    "monitor_heart": "M12 10a4 4 0 1 1 8 0a4 4 0 0 1-8 0 M6 25a10 8 0 0 1 20 0",
    "favorite": "M16 26 7 17C0 9 10 2 16 10 22 2 32 9 25 17Z",
    "event_note": "M6 8h20v18H6z M11 5v5 M21 5v5 M6 14h20 M11 20h6",
    "circle": "M6 16a10 10 0 1 1 20 0a10 10 0 1 1-20 0 M12 16a4 4 0 1 1 8 0a4 4 0 1 1-8 0",
}


def page_icon(name: str) -> str:
    path = _SYMBOLS[name]
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">'
        f'<title>{name}</title><rect width="32" height="32" rx="9" fill="#0a141d"/>'
        f'<path d="{path}" stroke="#8debd5" stroke-width="2.6" fill="none" '
        'stroke-linejoin="round" stroke-linecap="round"/></svg>'
    )
