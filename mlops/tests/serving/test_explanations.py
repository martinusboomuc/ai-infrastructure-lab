"""Tests for plain-language explanations (ADR-0029). The model is replaced by a fake completer that
returns a chosen draft; these never call Foundry. What they prove is that the code, not the
prompt, decides whether a draft reaches a reviewer.
"""

from __future__ import annotations

import json
import re
from datetime import datetime

import pandas as pd
import pytest
from fastapi.testclient import TestClient

import bankml.serving.app as app_module
from bankml.features.credit import prepare as credit_prepare
from bankml.features.credit.pipeline import assemble_features
from bankml.features.fraud import pipeline as fraud_pipeline
from bankml.features.fraud import prepare as fraud_prepare
from bankml.serving import explanations

REASON_CODES = [
    {"feature": "EXT_SOURCE_2", "shap_value": 0.41},
    {"feature": "AMT_CREDIT", "shap_value": -0.12},
]
REQUEST = {
    "request_id": "req-1",
    "model_version": "7",
    "decision": "flag",
    "reason_codes": REASON_CODES,
}


def _draft(**overrides) -> str:
    draft = {
        "summary": "The application was referred mainly because of an external credit score.",
        "factors": [
            {
                "feature": "EXT_SOURCE_2",
                "direction": "towards_flag",
                "explanation": "The second external credit score raised the predicted risk.",
            },
            {
                "feature": "AMT_CREDIT",
                "direction": "towards_pass",
                "explanation": "The amount requested lowered the predicted risk.",
            },
        ],
    }
    draft.update(overrides)
    return json.dumps(draft)


def _completer(content: str, seen: list | None = None):
    def complete(messages, schema):
        if seen is not None:
            seen.append((messages, schema))
        return explanations.Completion(
            content=content,
            deployment="chat",
            model="gpt-4.1-mini-2025-04-14",
            prompt_tokens=300,
            completion_tokens=120,
            latency_ms=900,
        )

    return complete


@pytest.fixture(autouse=True)
def _explanation_log(monkeypatch, tmp_path):
    monkeypatch.setenv("BANKML_EXPLANATION_LOG_DIR", str(tmp_path))
    monkeypatch.delenv("AZURE_STORAGE_CONNECTION_STRING", raising=False)
    return tmp_path


def _stored(tmp_path, domain="credit") -> list[dict]:
    (log,) = (tmp_path / domain).glob("*.jsonl")
    return [json.loads(line) for line in log.read_text().splitlines()]


def test_a_draft_that_keeps_to_its_factors_passes_and_is_stored(_explanation_log):
    record = explanations.draft_explanation("credit", REQUEST, "nexus", _completer(_draft()))

    assert record["event"] == "draft"
    assert [f["feature"] for f in record["factors"]] == ["EXT_SOURCE_2", "AMT_CREDIT"]
    assert record["llm"]["prompt_tokens"] == 300
    assert record["llm"]["model"] == "gpt-4.1-mini-2025-04-14"
    (stored,) = _stored(_explanation_log)
    assert stored["explanation_id"] == record["explanation_id"]
    assert stored["request_id"] == "req-1"


def test_a_draft_naming_an_invented_feature_is_rejected(_explanation_log):
    # The roadmap's exit criterion: a feature the model was not given never reaches a reviewer.
    invented = json.loads(_draft())
    invented["factors"].append(
        {
            "feature": "MONTHLY_GAMBLING_SPEND",
            "direction": "towards_flag",
            "explanation": "Gambling spend raised the risk.",
        }
    )
    record = explanations.draft_explanation(
        "credit", REQUEST, "nexus", _completer(json.dumps(invented))
    )

    assert record["event"] == "rejected_by_validation"
    assert "MONTHLY_GAMBLING_SPEND" in record["rejection"]
    assert "summary" not in record
    (stored,) = _stored(_explanation_log)
    assert stored["event"] == "rejected_by_validation"


def test_a_draft_mentioning_a_real_feature_it_was_not_given_is_rejected():
    draft = _draft(summary="Referred because of EXT_SOURCE_3 and the external credit score.")
    record = explanations.draft_explanation("credit", REQUEST, "nexus", _completer(draft))

    assert record["event"] == "rejected_by_validation"
    assert "EXT_SOURCE_3" in record["rejection"]


def test_a_draft_mentioning_gender_is_rejected():
    draft = _draft(summary="The applicant's gender and external score raised the risk.")
    record = explanations.draft_explanation("credit", REQUEST, "nexus", _completer(draft))

    assert record["event"] == "rejected_by_validation"
    assert "gender" in record["rejection"]


def test_a_draft_that_reverses_a_direction_is_rejected():
    reversed_factors = json.loads(_draft())["factors"]
    reversed_factors[1]["direction"] = "towards_flag"
    record = explanations.draft_explanation(
        "credit", REQUEST, "nexus", _completer(_draft(factors=reversed_factors))
    )

    assert record["event"] == "rejected_by_validation"
    assert "AMT_CREDIT" in record["rejection"]


def test_a_draft_that_leaves_out_a_factor_is_rejected():
    only_one = json.loads(_draft())["factors"][:1]
    record = explanations.draft_explanation(
        "credit", REQUEST, "nexus", _completer(_draft(factors=only_one))
    )

    assert record["event"] == "rejected_by_validation"
    assert "leaves out AMT_CREDIT" in record["rejection"]


def test_an_answer_that_is_not_json_is_rejected():
    record = explanations.draft_explanation("credit", REQUEST, "nexus", _completer("Sorry."))
    assert record["event"] == "rejected_by_validation"


def test_a_reason_code_without_a_glossary_entry_is_refused_before_any_model_call():
    seen: list = []
    request = {**REQUEST, "reason_codes": [{"feature": "num__AMT_CREDIT", "shap_value": 0.1}]}

    with pytest.raises(explanations.ExplanationRefused, match="num__AMT_CREDIT"):
        explanations.draft_explanation("credit", request, "nexus", _completer(_draft(), seen))
    assert seen == []


def test_the_model_sees_descriptions_and_directions_only():
    seen: list = []
    explanations.draft_explanation("credit", REQUEST, "nexus", _completer(_draft(), seen))

    ((messages, schema),) = seen
    sent = json.loads(messages[1]["content"])
    assert sent["decision"] == "flag"
    assert sent["factors"][0] == {
        "feature": "EXT_SOURCE_2",
        "description": "A credit score from the second external data source.",
        "direction": "towards_flag",
    }
    prompt = json.dumps(messages)
    assert "0.41" not in prompt and "req-1" not in prompt and "shap" not in prompt
    feature_enum = schema["properties"]["factors"]["items"]["properties"]["feature"]["enum"]
    assert feature_enum == ["EXT_SOURCE_2", "AMT_CREDIT"]


@pytest.mark.parametrize(
    ("domain", "against", "in_favour"),
    [
        ("credit", "against granting the credit", "in favour of granting the credit"),
        ("fraud", "towards fraud", "towards a normal payment"),
    ],
)
def test_the_model_is_told_to_write_in_the_readers_words(domain, against, in_favour):
    system = explanations.build_messages(domain, "flag", [])[0]["content"]

    assert f"'towards_flag', write that the factor pushed the decision {against}." in system
    assert f"'towards_pass', write that it pushed the decision {in_favour}." in system
    assert "Name each one even when all pushed the same way." in system
    # The analyst cannot send these words, so the descriptions must not suggest them.
    glossary = " ".join(explanations.domain_settings(domain)["features"].values())
    assert not re.search(r"\b(flag|pass|normali[sz]ed)", glossary, re.IGNORECASE)


@pytest.mark.parametrize("domain", ["credit", "fraud"])
def test_every_feature_a_model_receives_has_a_glossary_entry(domain):
    # A feature without one would make that decision impossible to explain (a 422).
    if domain == "credit":
        request = app_module.CreditPredictionRequest(
            applicant_id=1,
            decision_date=datetime(2018, 1, 1),
            applicant=app_module.CreditApplicant(
                CODE_GENDER="F",
                DAYS_BIRTH=-12000,
                DAYS_EMPLOYED=-2000,
                AMT_INCOME_TOTAL=100000.0,
                AMT_CREDIT=300000.0,
                NAME_EDUCATION_TYPE="Higher education",
                NAME_FAMILY_STATUS="Married",
                NAME_HOUSING_TYPE="House / apartment",
                CNT_CHILDREN=0,
            ),
        )
        dates = pd.Series({1: pd.Timestamp("2018-01-01")})
        dates.index.name = "SK_ID_CURR"
        features = assemble_features(app_module._build_raw_tables(request), dates)
        columns = credit_prepare.feature_columns(features)
    else:
        request = app_module.FraudPredictionRequest(
            transaction_id="t",
            card_id=1,
            transaction=app_module.FraudTransaction(
                trans_date_trans_time=datetime(2020, 1, 1, 12),
                category="grocery_pos",
                amt=10.0,
                lat=40.0,
                long=-70.0,
                merch_lat=40.1,
                merch_long=-70.1,
            ),
        )
        features = fraud_pipeline.assemble_features(app_module._build_fraud_frame(request))
        columns = fraud_prepare.feature_columns(features)

    assert set(columns) == set(explanations.domain_settings(domain)["features"])


KEY = "n" * 40
AUTH = {"Authorization": f"Bearer {KEY}"}


@pytest.fixture
def client(monkeypatch, tmp_path):
    monkeypatch.setenv("BANKML_PREDICTION_LOG_DIR", str(tmp_path / "predictions"))
    monkeypatch.setenv("BANKML_API_KEYS", f"nexus:{KEY}")
    monkeypatch.setattr(app_module, "load_models", lambda: None)
    with TestClient(app_module.app) as test_client:
        yield test_client


def test_explain_answers_503_until_foundry_is_configured(client, monkeypatch):
    monkeypatch.delenv(explanations.ENDPOINT_ENV_VAR, raising=False)
    response = client.post("/explain/credit", json=REQUEST, headers=AUTH)
    assert response.status_code == 503


def test_explain_returns_a_draft_and_review_records_the_outcome(client, monkeypatch, tmp_path):
    monkeypatch.setenv(explanations.ENDPOINT_ENV_VAR, "https://example.openai.azure.com")
    monkeypatch.setattr(explanations, "complete_with_foundry", _completer(_draft()))

    response = client.post("/explain/credit", json=REQUEST, headers=AUTH)
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "draft"
    assert body["llm"]["completion_tokens"] == 120

    review = client.post(
        f"/explanations/credit/{body['explanation_id']}/review",
        json={"outcome": "approved", "reviewer": "martinus"},
        headers=AUTH,
    )
    assert review.status_code == 200
    events = [r["event"] for r in _stored(tmp_path)]
    assert events == ["draft", "review"]


def test_explain_answers_502_for_a_rejected_draft(client, monkeypatch):
    monkeypatch.setenv(explanations.ENDPOINT_ENV_VAR, "https://example.openai.azure.com")
    monkeypatch.setattr(
        explanations, "complete_with_foundry", _completer(_draft(summary="Gender mattered."))
    )

    response = client.post("/explain/credit", json=REQUEST, headers=AUTH)
    assert response.status_code == 502
    assert "gender" in response.json()["detail"]["rejected"]


def test_explain_requires_an_api_key(client):
    assert client.post("/explain/credit", json=REQUEST).status_code == 401
