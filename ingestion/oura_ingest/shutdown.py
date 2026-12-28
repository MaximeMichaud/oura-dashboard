"""Stop at request boundaries so an in-flight token rotation or database write can finish."""

from threading import Event

stop_requested = Event()


class StopRequested(Exception):
    """The operator interrupted a sync or a read-only check."""


def check_stop() -> None:
    if stop_requested.is_set():
        raise StopRequested("Stopped by operator")
