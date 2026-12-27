"""Errors returned to the worker. `status` < 500 means the file itself is the problem (do not retry)."""


class ParseError(Exception):
    def __init__(self, code: str, message: str, status: int):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status


def password_protected() -> ParseError:
    return ParseError(
        "PASSWORD_PROTECTED", "This PDF is password protected. Remove the password and upload it again.", 422
    )


def unreadable() -> ParseError:
    return ParseError(
        "UNREADABLE_FILE",
        "This file could not be read. It may be damaged or not the type its name says.",
        422,
    )


def unsupported(ext: str) -> ParseError:
    return ParseError("UNSUPPORTED_FILE_TYPE", f"Files of type '{ext}' are not supported.", 415)


def timeout(seconds: float) -> ParseError:
    return ParseError("PARSE_TIMEOUT", f"Reading this file took longer than {int(seconds)} seconds.", 504)


def crashed() -> ParseError:
    return ParseError("PARSER_CRASHED", "The document reader stopped unexpectedly. It will be retried.", 503)
