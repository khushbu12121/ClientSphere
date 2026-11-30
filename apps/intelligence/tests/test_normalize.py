import pytest

from app.core.normalize import (
    NormalizationError,
    is_business_email,
    normalize_company,
    normalize_domain,
    normalize_email,
    normalize_name,
    normalize_phone,
)


class TestEmail:
    @pytest.mark.parametrize("raw,expected", [
        ("  Priya.Sharma@Northwind.EXAMPLE ", "priya.sharma@northwind.example"),
        ("mailto:a@b.io", "a@b.io"),
        ("first+tag@sub.domain.co.in", "first+tag@sub.domain.co.in"),
        ("", None),
        (None, None),
    ])
    def test_valid(self, raw, expected):
        assert normalize_email(raw) == expected

    @pytest.mark.parametrize("raw", [
        "no-at-sign", "two@@at.example", "a@b", "spaces in@x.example", ".lead@x.example",
        "trail.@x.example", "dou..ble@x.example", "a@x.c", "a@" + "x" * 250 + ".com",
    ])
    def test_invalid(self, raw):
        with pytest.raises(NormalizationError):
            normalize_email(raw)

    def test_business_vs_free(self):
        assert is_business_email("cto@zenith.example")
        assert not is_business_email("someone@gmail.com")
        assert not is_business_email(None)


class TestPhone:
    @pytest.mark.parametrize("raw,country,expected", [
        ("98765 43210", "IN", "+919876543210"),
        ("098765-43210", "IN", "+919876543210"),       # trunk 0 removed
        ("+91 98765 43210", "US", "+919876543210"),    # explicit country code wins
        ("0091 98765 43210", None, "+919876543210"),   # 00 international prefix
        ("(415) 555-0101", "US", "+14155550101"),
        ("+49 30 1234567", None, "+49301234567"),
        ("", "IN", None),
    ])
    def test_valid(self, raw, country, expected):
        assert normalize_phone(raw, country) == expected

    @pytest.mark.parametrize("raw,country,msg", [
        ("12345", "IN", "10 digits"),
        ("555-0101 ext 22", "US", "extensions"),
        ("call me", "IN", "letters"),
        ("9876543210", None, "no country code"),
        ("9876543210", "ZZ", "unsupported"),
        ("+0 123 4567", None, "cannot start with 0"),
        ("+1234567890123456", None, "between 7 and 15"),
    ])
    def test_invalid(self, raw, country, msg):
        with pytest.raises(NormalizationError, match=msg):
            normalize_phone(raw, country)

    def test_output_matches_database_check(self):
        """DB CHECK: ^\\+[1-9][0-9]{6,14}$ — normalizer must never produce something the DB rejects."""
        import re
        pattern = re.compile(r"^\+[1-9][0-9]{6,14}$")
        for raw, c in [("98765 43210", "IN"), ("+65 6123 4567", None), ("(212) 555-0188", "US")]:
            assert pattern.match(normalize_phone(raw, c))


def test_names():
    assert normalize_name("  aNNa   maria ") == "aNNa maria"  # mixed case kept (could be intentional)
    assert normalize_name("JOHN O'NEIL-SMITH") == "John O'Neil-Smith"
    assert normalize_name("priya") == "Priya"
    assert normalize_name("   ") is None


def test_domain():
    assert normalize_domain("https://WWW.Example.com/about?x=1") == "example.com"
    assert normalize_domain("shop.example.co.uk:8080") == "shop.example.co.uk"
    with pytest.raises(NormalizationError):
        normalize_domain("not a domain")


def test_company_key_ignores_legal_suffix_and_punctuation():
    assert normalize_company("Acme Industries Pvt. Ltd.") == normalize_company("ACME Industries")
    assert normalize_company("Smith & Co") == "smith"
