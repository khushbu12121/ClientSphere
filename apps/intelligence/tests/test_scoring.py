import pytest
from pydantic import ValidationError

from app.core.scoring import score_lead
from app.models import ScoringConfig, SeniorityRule


def test_hot_lead_scores_high_and_explains_every_point():
    lead = {"email": "cto@zenith.example", "phone": "+919845012345", "company_name": "Zenith",
            "source": "referral", "job_title": "CTO", "employee_count": 240}
    result = score_lead(lead)
    by_factor = {f.factor: f.points for f in result.factors}
    assert by_factor == {"base": 10, "valid_email": 10, "business_email": 10, "valid_phone": 10,
                         "has_company": 5, "source": 25, "seniority": 25, "company_size": 10,
                         "clamp": -5}
    # 105 raw -> clamped to 100, clamp factor recorded so the sum still adds up
    assert result.score == 100
    assert sum(f.points for f in result.factors) == result.score
    assert result.config_version == "default-v1"


def test_free_email_gets_no_business_points():
    result = score_lead({"email": "x@gmail.com"})
    assert "business_email" not in {f.factor for f in result.factors}
    assert result.score == 20


def test_negative_rule_and_clamp_at_zero():
    cfg = ScoringConfig(base_points=0, seniority_rules=[SeniorityRule(keywords=["intern"], points=-30)])
    result = score_lead({"job_title": "Summer Intern"}, cfg)
    assert result.score == 0
    assert sum(f.points for f in result.factors) == 0


def test_seniority_matches_whole_words_only():
    # "director" must not match inside "codirectory"; "vp" not inside "mvp"
    factors = {f.factor for f in score_lead({"job_title": "MVP evangelist"}).factors}
    assert "seniority" not in factors


def test_first_matching_seniority_rule_wins():
    result = score_lead({"job_title": "Founder and Manager"})
    seniority = [f for f in result.factors if f.factor == "seniority"]
    assert len(seniority) == 1 and seniority[0].points == 25


def test_unknown_source_is_explained_not_ignored():
    result = score_lead({"source": "carrier_pigeon"})
    src = next(f for f in result.factors if f.factor == "source")
    assert src.points == 0 and "no configured weight" in src.reason


def test_custom_config_changes_score():
    lead = {"source": "event"}
    assert score_lead(lead).score == 30
    assert score_lead(lead, ScoringConfig(source_points={"event": 50})).score == 60


@pytest.mark.parametrize("bad", [
    {"source_points": {"Referral": 10}},
    {"source_points": {"referral": 500}},
    {"company_size_points": [(50, 5), (1000, 15)]},
    {"base_points": -1},
    {"unknown_option": 1},
])
def test_invalid_config_rejected(bad):
    with pytest.raises(ValidationError):
        ScoringConfig(**bad)
