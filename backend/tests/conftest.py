import os

os.environ["PC_ENV"] = "test"
os.environ.setdefault("PC_DATABASE_URL", "postgresql+psycopg://localhost/privateconnect_test")
os.environ["PC_RUN_SCHEDULER"] = "false"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

import app.models  # noqa: E402,F401
from app.core.db import Base, SessionLocal, engine  # noqa: E402
from app.core.ratelimit import limiter  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Node, Plan, User  # noqa: E402
from app.core.security import hash_password  # noqa: E402

PASSWORD = "Str0ng-Pass!"


@pytest.fixture(scope="session", autouse=True)
def _schema():
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    yield


@pytest.fixture(autouse=True)
def _clean():
    tables = ", ".join(t.name for t in Base.metadata.sorted_tables)
    with engine.begin() as c:
        c.execute(text(f"TRUNCATE {tables} RESTART IDENTITY CASCADE"))
    limiter.reset()
    with SessionLocal() as db:
        db.add_all([
            Plan(code="monthly", name="月付", period_months=1, price_cents=69900, intro_price_cents=59900,
                 sort_order=1, features=[]),
            Plan(code="annual", name="年付", period_months=12, price_cents=700000, sort_order=2, features=[]),
            Node(code="hk-01", name="香港 01", region="中国香港", capacity=100, check_method="simulated"),
        ])
        db.commit()
    yield


class Api:
    def __init__(self) -> None:
        self.c = TestClient(app, headers={"X-Requested-With": "ClauBridge"})

    def __getattr__(self, name):
        return getattr(self.c, name)


@pytest.fixture
def api() -> Api:
    return Api()


def make_user(email: str, role: str = "customer", **kw) -> int:
    with SessionLocal() as db:
        kw.setdefault("display_name", email.split("@")[0])
        u = User(email=email, role=role, password_hash=hash_password(PASSWORD), **kw)
        db.add(u)
        db.commit()
        return u.id


def login(api: Api, email: str) -> Api:
    r = api.post("/api/auth/login", json={"email": email, "password": PASSWORD})
    assert r.status_code == 200, r.text
    return api


@pytest.fixture
def customer(api):
    make_user("alice@example.com")
    return login(api, "alice@example.com")


@pytest.fixture
def admin():
    make_user("boss@example.com", role="owner")
    return login(Api(), "boss@example.com")


def plan_id(code: str) -> int:
    with SessionLocal() as db:
        return db.query(Plan).filter_by(code=code).one().id


def buy(api: Api, code: str = "monthly", subscription_id: int | None = None) -> dict:
    r = api.post("/api/me/orders", json={"plan_id": plan_id(code), "subscription_id": subscription_id})
    assert r.status_code == 200, r.text
    order = r.json()["order"]
    r = api.post(f"/api/me/orders/{order['id']}/mock-pay", json={"succeed": True})
    assert r.status_code == 200, r.text
    assert r.json()["outcome"] == "applied"
    return r.json()["order"]
