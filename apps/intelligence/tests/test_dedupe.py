from app.core.dedupe import MAX_BUCKET_COMPARISONS, DedupRecord, find_duplicates


def rec(n, first, last, company, email=None, phone=None):
    return DedupRecord(key=f"row:{n}", row_number=n, existing=None, first_name=first, last_name=last,
                       email=email, phone=phone, company_key=company)


def test_regression_similar_company_prefixes_do_not_share_a_bucket():
    """Incident 5 regression: bucket used only 3 chars of company => 'company 1'..'company 500'
    collapsed into one bucket and dedupe became O(n²)."""
    assert rec(1, "A", "Rao", "company 1").bucket != rec(2, "A", "Rao", "company 2").bucket


def test_fuzzy_match_typo_in_last_name_same_company():
    rows = [rec(1, "Arjun", "Mehta", "bluesky retail", email="a@x.example"),
            rec(2, "Arjun", "Mehtaa", "bluesky retail", email="b@x.example")]
    found = find_duplicates(rows, [])
    assert found[2][0].match_type == "name_company" and not found[2][0].blocking


def test_different_people_same_company_not_flagged():
    rows = [rec(1, "Asha", "Rao", "zenith"), rec(2, "Ravi", "Rao", "zenith")]
    assert find_duplicates(rows, [], fuzzy_threshold=0.95) == {}


def test_phone_match_is_review_only_and_email_beats_phone():
    rows = [rec(1, "A", "One", "x", email="same@x.example", phone="+911234567890"),
            rec(2, "B", "Two", "y", email="same@x.example", phone="+911234567890"),
            rec(3, "C", "Three", "z", phone="+911234567890")]
    found = find_duplicates(rows, [])
    assert [d.match_type for d in found[2]] == ["email"]          # same record not reported twice
    assert found[3][0].match_type == "phone" and not found[3][0].blocking


def test_first_occurrence_is_never_flagged():
    rows = [rec(1, "A", "B", "c", email="dup@x.example"), rec(2, "A", "B", "c", email="dup@x.example")]
    assert 1 not in find_duplicates(rows, [])


def test_bucket_comparison_cap_is_bounded():
    assert 1 <= MAX_BUCKET_COMPARISONS <= 200
