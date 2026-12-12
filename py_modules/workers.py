"""Bound submissions to the shared I/O pool without blocking its workers."""

import concurrent.futures
import threading
from typing import Any, Callable, TypeVar

T = TypeVar("T")


class ServicePool:
    """Submit from a batch coordinator, never from the event loop or a pool worker."""

    def __init__(self, executor: concurrent.futures.ThreadPoolExecutor, limit: int) -> None:
        self._executor = executor
        self._slots = threading.BoundedSemaphore(limit)

    def submit(self, fn: Callable[..., T], *args: Any, **kwargs: Any) -> concurrent.futures.Future[T]:
        self._slots.acquire()
        try:
            future = self._executor.submit(fn, *args, **kwargs)
        except BaseException:
            self._slots.release()
            raise
        future.add_done_callback(lambda _: self._slots.release())
        return future

    def run(self, fn: Callable[..., T], *args: Any, **kwargs: Any) -> T:
        return self.submit(fn, *args, **kwargs).result()
