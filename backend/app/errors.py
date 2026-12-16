"""Application-level errors that are serialized as a stable JSON envelope."""

from __future__ import annotations


class AppError(Exception):
    """An expected error with an HTTP status, machine-readable code and message.

    The API returns these as::

        {"error": {"code": "not_found", "message": "..."}}
    """

    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        *,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.headers = headers
