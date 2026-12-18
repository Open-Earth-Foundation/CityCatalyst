from app.contract.base import ApiModel


def test_health_needs_no_auth(raw_client):
    assert raw_client.get("/health").json() == {"status": "ok"}


def test_api_model_dumps_camel_case():
    class M(ApiModel):
        resume_step: str

    assert M(resume_step="a1").model_dump(by_alias=True) == {"resumeStep": "a1"}
    assert M(resumeStep="a1").resume_step == "a1"
