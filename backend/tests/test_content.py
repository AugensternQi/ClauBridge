"""Content manager: drafts, preview, publishing, version history, rollback, media and email templates."""

import struct
import zlib

from sqlalchemy import select

from app.core.db import SessionLocal
from app.models import AuditLog, ContentVersion, EmailOutbox
from app.services.content_defaults import REGISTRY
from tests.conftest import buy

HDR = {"X-Requested-With": "ClauBridge"}


def _png(w=3, h=2) -> bytes:
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    raw = b"".join(b"\x00" + b"\xff\x00\x00" * w for _ in range(h))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


def _hero(admin, **kw):
    return {**admin.get("/api/admin/content/home.hero").json()["default"], **kw}


def test_defaults_are_served_until_something_is_published(api):
    out = api.get("/api/public/content").json()
    assert out["content"]["home.hero"]["title_emphasis"] == "Mac mini"
    assert out["content"]["legal.terms"]["body"].startswith("欢迎使用 {site_name}")
    assert not any(k.startswith("email.") for k in out["content"])  # templates are never public
    assert out["meta"]["home.hero"]["version"] == 0


def test_draft_preview_publish_history_and_rollback(admin, api):
    r = admin.put("/api/admin/content/home.hero/draft", json={"data": _hero(admin, title="新的主标题"), "note": "改标题"})
    assert r.status_code == 200, r.text
    assert api.get("/api/public/content").json()["content"]["home.hero"]["title"] == "一台只属于你的"  # draft not public
    assert admin.get("/api/admin/content/preview").json()["content"]["home.hero"]["title"] == "新的主标题"
    assert api.get("/api/admin/content/preview").status_code == 401
    admin.post("/api/admin/content/home.hero/publish")
    assert api.get("/api/public/content").json()["content"]["home.hero"]["title"] == "新的主标题"
    # second version
    admin.put("/api/admin/content/home.hero/draft", json={"data": _hero(admin, title="第二版")})
    d = admin.post("/api/admin/content/home.hero/publish").json()
    assert [(v["version"], v["status"]) for v in d["versions"]] == [(2, "published"), (1, "superseded")]
    # rollback copies v1 into a draft; nothing public changes until it is published
    d = admin.post("/api/admin/content/home.hero/rollback", json={"version": 1}).json()
    assert d["draft"]["title"] == "新的主标题" and api.get("/api/public/content").json()["content"]["home.hero"]["title"] == "第二版"
    admin.post("/api/admin/content/home.hero/publish")
    assert api.get("/api/public/content").json()["content"]["home.hero"]["title"] == "新的主标题"
    with SessionLocal() as db:
        assert db.scalar(select(ContentVersion).where(ContentVersion.key == "home.hero", ContentVersion.version == 1)).status == "superseded"
        acts = {a.action for a in db.scalars(select(AuditLog).where(AuditLog.target_type == "content"))}
    assert {"content.save_draft", "content.publish", "content.rollback"} <= acts


def test_legal_versions_are_retained_and_discard_only_touches_drafts(admin):
    base = admin.get("/api/admin/content/legal.privacy").json()["default"]
    for i in range(2):
        admin.put("/api/admin/content/legal.privacy/draft", json={"data": {**base, "body": base["body"] + f"\n\n补充 {i}"}})
        admin.post("/api/admin/content/legal.privacy/publish")
    admin.put("/api/admin/content/legal.privacy/draft", json={"data": {**base, "body": "草稿"}})
    d = admin.delete("/api/admin/content/legal.privacy/draft").json()
    assert d["draft"] is None and [v["version"] for v in d["versions"]] == [2, 1]
    assert admin.get("/api/admin/content/legal.privacy/versions/1").json()["data"]["body"].endswith("补充 0")


def test_validation_rejects_unknown_placeholders_unsafe_links_and_missing_code(admin):
    r = admin.put("/api/admin/content/home.hero/draft", json={"data": _hero(admin, lede="{secret}")})
    assert r.json()["error"]["code"] == "invalid_placeholder"
    terms = admin.get("/api/admin/content/legal.terms").json()["default"]
    r = admin.put("/api/admin/content/legal.terms/draft", json={"data": {**terms, "body": "[点我](javascript:alert(1))"}})
    assert r.json()["error"]["code"] == "invalid_link"
    tpl = {"subject": "验证码", "body": "没有验证码的正文"}
    assert admin.put("/api/admin/content/email.code.reset/draft", json={"data": tpl}).json()["error"]["code"] == "missing_placeholder"
    r = admin.put("/api/admin/content/home.hero/draft", json={"data": _hero(admin, title="")})
    assert r.json()["error"]["code"] == "invalid_content"
    assert admin.post("/api/admin/content/home.hero/publish").json()["error"]["code"] == "no_draft"


def test_content_requires_owner_permission(customer):
    assert customer.get("/api/admin/content").status_code == 403
    assert customer.put("/api/admin/content/home.hero/draft", json={"data": {}}).status_code == 403


def test_media_upload_checks_bytes_and_blocks_deleting_used_images(admin, api):
    r = admin.post("/api/admin/media", content=_png(), headers={**HDR, "Content-Type": "image/png", "X-Filename": "hero%20%E5%9B%BE.png"})
    assert r.status_code == 200, r.text
    m = r.json()["media"]
    assert (m["width"], m["height"], m["content_type"]) == (3, 2, "image/png") and m["filename"] == "hero 图.png"
    img = api.get(m["url"])
    assert img.status_code == 200 and img.headers["content-type"] == "image/png" and "default-src 'none'" in img.headers["content-security-policy"]
    svg = b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
    r = admin.post("/api/admin/media", content=svg, headers={**HDR, "Content-Type": "image/svg+xml"})
    assert r.json()["error"]["code"] == "unsupported_type"
    r = admin.post("/api/admin/media", content=_png(), headers={**HDR, "Content-Type": "image/jpeg"})
    assert r.json()["error"]["code"] == "type_mismatch"
    admin.put("/api/admin/content/home.hero/draft", json={"data": _hero(admin, image_id=m["id"])})
    assert admin.delete(f"/api/admin/media/{m['id']}").json()["error"]["code"] == "media_in_use"
    r = admin.put("/api/admin/content/home.hero/draft", json={"data": _hero(admin, image_id=999999)})
    assert r.json()["error"]["code"] == "invalid_content"


def test_email_templates_drive_real_emails_with_safe_fallback(admin, customer):
    tpl = REGISTRY["email.notification"]["default"]
    data = {**tpl, "subject": "【{site_name}】{title}", "overrides": [
        {"kind": "subscription_activated", "subject": "开通啦：{title}", "body": "{name}：\n{content}\n—— 团队"}]}
    assert admin.put("/api/admin/content/email.notification/draft", json={"data": data}).status_code == 200
    admin.post("/api/admin/content/email.notification/publish")
    buy(customer)
    with SessionLocal() as db:
        mails = db.scalars(select(EmailOutbox).where(EmailOutbox.to_email == "alice@example.com")).all()
    act = next(m for m in mails if m.template == "subscription_activated")
    assert act.subject == "开通啦：订阅已开通" and act.body.startswith("alice：\n你的订阅")
    others = [m for m in mails if m.template != "subscription_activated"]
    assert all(m.subject.startswith("【ClauBridge】") for m in others)
