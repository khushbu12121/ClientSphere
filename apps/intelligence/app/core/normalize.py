"""Normalization helpers for lead data.

Every function is pure (no I/O) and returns either a normalized value or raises
NormalizationError with a human-readable message that is safe to show to users.
"""

from __future__ import annotations

import re

MAX_EMAIL_LENGTH = 254

# Deliberately strict-but-simple: one "@", no spaces, a dot in the domain,
# TLD of 2+ letters. Full RFC 5322 is intentionally not supported (documented).
_EMAIL_RE = re.compile(r"^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$")

# Country calling codes and expected national-number lengths for the countries
# used in demo data. Unknown countries fall back to generic E.164 length rules.
COUNTRY_CODES: dict[str, tuple[str, tuple[int, ...]]] = {
    "IN": ("91", (10,)),
    "US": ("1", (10,)),
    "CA": ("1", (10,)),
    "GB": ("44", (10,)),
    "DE": ("49", (6, 7, 8, 9, 10, 11)),
    "AU": ("61", (9,)),
    "SG": ("65", (8,)),
    "AE": ("971", (8, 9)),
    "NG": ("234", (10,)),
    "BR": ("55", (10, 11)),
    "JP": ("81", (9, 10)),
}

FREE_EMAIL_DOMAINS = frozenset(
    {"gmail.com", "yahoo.com", "hotmail.com", "outlook.com", "live.com", "icloud.com",
     "aol.com", "proton.me", "protonmail.com", "yandex.com", "mail.com", "gmx.com"}
)


class NormalizationError(ValueError):
    """Raised when a value cannot be normalized. Message is user-safe."""


def normalize_whitespace(value: str | None) -> str | None:
    """Trim and collapse internal whitespace. Empty strings become None."""
    if value is None:
        return None
    cleaned = " ".join(str(value).split())
    return cleaned or None


def normalize_name(value: str | None) -> str | None:
    """'  aNNa   maRIA ' -> 'Anna Maria'. Keeps apostrophes/hyphens: "o'neil-smith" -> "O'Neil-Smith"."""
    cleaned = normalize_whitespace(value)
    if cleaned is None:
        return None
    if cleaned.isupper() or cleaned.islower():
        cleaned = re.sub(r"[A-Za-z]+", lambda m: m.group(0).capitalize(), cleaned.lower())
    return cleaned


def normalize_email(value: str | None) -> str | None:
    """Lower-case and validate an email address. Returns None for blank input."""
    cleaned = normalize_whitespace(value)
    if cleaned is None:
        return None
    cleaned = cleaned.lower()
    if cleaned.startswith("mailto:"):
        cleaned = cleaned[len("mailto:"):]
    if len(cleaned) > MAX_EMAIL_LENGTH:
        raise NormalizationError("email is longer than 254 characters")
    if " " in cleaned or cleaned.count("@") != 1:
        raise NormalizationError("email must contain exactly one '@' and no spaces")
    local = cleaned.partition("@")[0]
    if not local or local.startswith(".") or local.endswith(".") or ".." in cleaned:
        raise NormalizationError("email has an invalid dot placement")
    if not _EMAIL_RE.match(cleaned):
        raise NormalizationError("email format is invalid")
    return cleaned


def email_domain(email: str | None) -> str | None:
    return email.rsplit("@", 1)[1] if email and "@" in email else None


def is_business_email(email: str | None) -> bool:
    domain = email_domain(email)
    return bool(domain) and domain not in FREE_EMAIL_DOMAINS


def normalize_phone(value: str | None, default_country: str | None = "IN") -> str | None:
    """Convert a phone number to E.164 (e.g. '+919876543210').

    Rules:
      * '+' prefix or '00' prefix => international number, used as-is.
      * otherwise the default country's calling code is prepended, after dropping a
        single leading trunk '0' (e.g. '098765 43210' in India).
      * result must have 7-15 digits after '+' (E.164), matching the DB CHECK constraint.
    Extensions ('x123', 'ext 5') are rejected rather than silently dropped.
    """
    cleaned = normalize_whitespace(value)
    if cleaned is None:
        return None
    if re.search(r"(?i)(ext\.?|x)\s*\d+$", cleaned):
        raise NormalizationError("phone extensions are not supported")
    if re.search(r"[A-Za-z]", cleaned):
        raise NormalizationError("phone number contains letters")

    international = cleaned.startswith("+") or cleaned.startswith("00")
    digits = re.sub(r"\D", "", cleaned)
    if cleaned.startswith("00"):
        digits = digits[2:]

    if not international:
        if not default_country:
            raise NormalizationError("phone has no country code and no default country is set")
        country = default_country.upper()
        if country not in COUNTRY_CODES:
            raise NormalizationError(f"unsupported default country '{country}'")
        code, lengths = COUNTRY_CODES[country]
        if digits.startswith("0"):
            digits = digits[1:]
        if len(digits) not in lengths:
            raise NormalizationError(
                f"phone must have {' or '.join(map(str, lengths))} digits for {country}"
            )
        digits = code + digits

    if not digits or digits[0] == "0":
        raise NormalizationError("phone country code cannot start with 0")
    if not 7 <= len(digits) <= 15:
        raise NormalizationError("phone must have between 7 and 15 digits including country code")
    return "+" + digits


def normalize_domain(value: str | None) -> str | None:
    """'https://WWW.Example.com/about' -> 'example.com'."""
    cleaned = normalize_whitespace(value)
    if cleaned is None:
        return None
    cleaned = cleaned.lower()
    cleaned = re.sub(r"^[a-z]+://", "", cleaned)
    cleaned = cleaned.split("/", 1)[0].split("?", 1)[0].split(":", 1)[0]
    if cleaned.startswith("www."):
        cleaned = cleaned[4:]
    if not re.fullmatch(r"[a-z0-9-]+(\.[a-z0-9-]+)+", cleaned):
        raise NormalizationError("website/domain format is invalid")
    return cleaned


def normalize_company(value: str | None) -> str | None:
    """Comparison key for company names: lowercase, no punctuation, legal suffixes removed."""
    cleaned = normalize_whitespace(value)
    if cleaned is None:
        return None
    key = re.sub(r"[^a-z0-9 ]", " ", cleaned.lower())
    key = re.sub(r"\b(inc|llc|ltd|limited|pvt|private|corp|corporation|co|gmbh|plc|sa)\b", " ", key)
    key = " ".join(key.split())
    return key or None
