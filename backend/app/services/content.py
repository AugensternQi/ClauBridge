"""Versioned site content (see content_defaults for what is editable) and uploaded images.

Lifecycle of a document key
    default ──save draft──▶ draft ──publish──▶ published ──(next publish)──▶ superseded
    Any past version can be copied back into the draft ("rollback") and published again.
Published and superseded versions are never deleted, so every text that was ever live stays on
record (legal documents in particular). Drafts can be discarded.
"""

import hashlib
import re
import struct

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import AppError, Conflict, NotFound
from app.models import ContentVersion, MediaAsset, User
from app.models.base import utcnow
from app.services import audit
from app.services.content_defaults import PUBLIC_GROUPS, REGISTRY

_VAR = re.compile(r"\{([a-z_]+)\}")
_LINK = re.compile(r"\[([^\]\n]{1,80})\]\(([^)\s]{1,300})\)")


def spec(key: str) -> dict:
    s = REGISTRY.get(key)
    if s is None:
        raise NotFound("内容项不存在")
    return s


# ---------------------------------------------------------------------------------------------- validation

def _safe_href(href: str) -> bool:
    return (href.startswith("/") and not href.startswith("//")) or href.startswith("https://")


def _clean_field(f: dict, value, path: str, allowed_vars: list[str], db: Session):
    t = f["type"]
    label = f"{path}{f['label']}"
    if t == "bool":
        return bool(value)
    if t == "image":
        if value in (None, ""):
            return None
        if not isinstance(value, int) or db.get(MediaAsset, value) is None:
            raise AppError(f"「{label}」引用的图片不存在", "invalid_content")
        return value
    if t == "choice":
        if value not in f["choices"]:
            raise AppError(f"「{label}」的取值无效", "invalid_content")
        return value
    if t == "list":
        items = value or []
        if not isinstance(items, list):
            raise AppError(f"「{label}」格式错误", "invalid_content")
        if len(items) > f["max_items"]:
            raise AppError(f"「{label}」最多 {f['max_items']} 项", "invalid_content")
        if len(items) < f.get("min_items", 0):
            raise AppError(f"「{label}」至少需要 {f['min_items']} 项", "invalid_content")
        return [_clean_obj(f["item"], it if isinstance(it, dict) else {}, f"{label} 第 {i + 1} 项 · ", allowed_vars, db)
                for i, it in enumerate(items)]
    if t == "strings":
        return [str(x).strip()[: f.get("max", 120)] for x in (value or []) if str(x).strip()][: f.get("max_items", 20)]
    # text-like
    if value is None:
        value = ""
    if not isinstance(value, str):
        raise AppError(f"「{label}」必须是文本", "invalid_content")
    v = value.replace("\r\n", "\n").strip()
    if t == "text":
        v = " ".join(v.split("\n"))
    if len(v) > f["max"]:
        raise AppError(f"「{label}」最多 {f['max']} 个字符（当前 {len(v)}）", "invalid_content")
    if not v and not f.get("optional"):
        raise AppError(f"「{label}」不能为空", "invalid_content")
    unknown = sorted({m for m in _VAR.findall(v) if m not in allowed_vars})
    if unknown:
        raise AppError(f"「{label}」包含不支持的占位符：{', '.join('{' + u + '}' for u in unknown)}。"
                       f"可用：{', '.join('{' + a + '}' for a in allowed_vars)}", "invalid_placeholder")
    if v:
        hrefs = [m[1] for m in _LINK.findall(v)] + ([v] if "href" in f["name"] else [])
        bad = [h for h in hrefs if not _safe_href(h)]
        if bad:
            raise AppError(f"「{label}」的链接只能是站内路径（/ 开头）或 https:// 地址：{bad[0]}", "invalid_link")
    return v


def _clean_obj(fields: list[dict], data: dict, path: str, allowed_vars: list[str], db: Session) -> dict:
    return {f["name"]: _clean_field(f, data.get(f["name"]), path, allowed_vars, db) for f in fields}


def validate(db: Session, key: str, data: dict) -> dict:
    s = spec(key)
    if not isinstance(data, dict):
        raise AppError("内容格式错误", "invalid_content")
    clean = _clean_obj(s["fields"], data, "", s["vars"], db)
    for field, needed in (s.get("required") or {}).items():
        for var in needed:
            if "{" + var + "}" not in clean.get(field, ""):
                raise AppError(f"「{field}」必须包含占位符 {{{var}}}", "missing_placeholder")
    for ov in clean.get("overrides", []) if key == "email.notification" else []:
        if "{content}" not in ov["body"]:
            raise AppError("按类型覆盖的邮件正文也必须包含 {content}", "missing_placeholder")
    return clean


# ---------------------------------------------------------------------------------------------- reads

def _row(db: Session, key: str, status: str) -> ContentVersion | None:
    return db.scalar(select(ContentVersion).where(ContentVersion.key == key, ContentVersion.status == status))


def current(db: Session, key: str) -> dict:
    """What the public sees: the published version, else the shipped default."""
    row = _row(db, key, "published")
    return row.data if row else REGISTRY[key]["default"]


def public_bundle(db: Session, preview: bool = False) -> dict:
    """All customer-facing documents in one response. With preview, drafts take precedence."""
    rows = db.scalars(select(ContentVersion).where(ContentVersion.status.in_(("published", "draft")))).all()
    pub = {r.key: r for r in rows if r.status == "published"}
    drafts = {r.key: r for r in rows if r.status == "draft"} if preview else {}
    out, meta = {}, {}
    for key, s in REGISTRY.items():
        if s["group"] not in PUBLIC_GROUPS:
            continue
        row = drafts.get(key) or pub.get(key)
        out[key] = row.data if row else s["default"]
        p = pub.get(key)
        meta[key] = {"version": p.version if p else 0, "published_at": p.published_at.isoformat() if p and p.published_at else None,
                     "draft": key in drafts}
    return {"content": out, "meta": meta}


def overview(db: Session) -> list[dict]:
    rows = db.scalars(select(ContentVersion).where(ContentVersion.status.in_(("published", "draft")))).all()
    by = {(r.key, r.status): r for r in rows}
    out = []
    for key, s in REGISTRY.items():
        p, d = by.get((key, "published")), by.get((key, "draft"))
        out.append({"key": key, "group": s["group"], "label": s["label"],
                    "published_version": p.version if p else 0,
                    "published_at": p.published_at.isoformat() if p and p.published_at else None,
                    "has_draft": d is not None, "draft_updated_at": d.updated_at.isoformat() if d else None})
    return out


def _version_out(v: ContentVersion, names: dict) -> dict:
    return {"id": v.id, "version": v.version, "status": v.status, "note": v.note,
            "created_at": v.created_at.isoformat(), "updated_at": v.updated_at.isoformat() if v.updated_at else None,
            "published_at": v.published_at.isoformat() if v.published_at else None,
            "created_by": names.get(v.created_by_id), "published_by": names.get(v.published_by_id)}


def detail(db: Session, key: str) -> dict:
    s = spec(key)
    versions = db.scalars(select(ContentVersion).where(ContentVersion.key == key).order_by(ContentVersion.version.desc())).all()
    ids = {i for v in versions for i in (v.created_by_id, v.published_by_id) if i}
    names = {u.id: u.display_name for u in db.scalars(select(User).where(User.id.in_(ids)))} if ids else {}
    draft = next((v for v in versions if v.status == "draft"), None)
    pub = next((v for v in versions if v.status == "published"), None)
    return {"key": key, "label": s["label"], "group": s["group"], "help": s.get("help"), "fields": s["fields"],
            "vars": s["vars"], "default": s["default"],
            "published": pub.data if pub else None, "draft": draft.data if draft else None,
            "versions": [_version_out(v, names) for v in versions]}


def version_data(db: Session, key: str, version: int) -> dict:
    v = db.scalar(select(ContentVersion).where(ContentVersion.key == key, ContentVersion.version == version))
    if not v:
        raise NotFound("版本不存在")
    return v.data


# ---------------------------------------------------------------------------------------------- writes

def _next_version(db: Session, key: str) -> int:
    return int(db.scalar(select(func.coalesce(func.max(ContentVersion.version), 0)).where(ContentVersion.key == key))) + 1


def save_draft(db: Session, actor: User, key: str, data: dict, note: str | None, ip: str | None,
               action: str = "content.save_draft") -> ContentVersion:
    clean = validate(db, key, data)
    d = _row(db, key, "draft")
    if d is None:
        d = ContentVersion(key=key, version=_next_version(db, key), data=clean, status="draft", note=note,
                           created_by_id=actor.id)
        db.add(d)
    else:
        d.data, d.note, d.created_by_id, d.updated_at = clean, note or d.note, actor.id, utcnow()
    db.flush()
    audit.record(db, actor, action, "content", key, {"version": d.version, "note": note}, ip)
    return d


def publish(db: Session, actor: User, key: str, ip: str | None) -> ContentVersion:
    spec(key)
    d = _row(db, key, "draft")
    if d is None:
        raise Conflict("没有可发布的草稿，请先保存草稿", "no_draft")
    d.data = validate(db, key, d.data)  # images may have been deleted since the draft was saved
    old = _row(db, key, "published")
    if old is not None:
        old.status = "superseded"
        db.flush()  # free the "one published per key" slot before taking it
    d.status, d.published_at, d.published_by_id = "published", utcnow(), actor.id
    db.flush()
    audit.record(db, actor, "content.publish", "content", key,
                 {"version": d.version, "replaced_version": old.version if old else None}, ip)
    return d


def discard_draft(db: Session, actor: User, key: str, ip: str | None) -> None:
    spec(key)
    d = _row(db, key, "draft")
    if d is None:
        raise NotFound("没有草稿")
    audit.record(db, actor, "content.discard_draft", "content", key, {"version": d.version}, ip)
    db.delete(d)


def rollback(db: Session, actor: User, key: str, version: int, ip: str | None) -> ContentVersion:
    """Copy an earlier version into the draft. Nothing changes publicly until the draft is published."""
    data = REGISTRY[key]["default"] if version == 0 else version_data(db, key, version)
    label = "默认内容" if version == 0 else f"v{version}"
    return save_draft(db, actor, key, data, f"从{label}恢复", ip, action="content.rollback")


# ---------------------------------------------------------------------------------------------- rendering

def fill(text: str, values: dict) -> str:
    """Replace known {placeholders}; anything else is left exactly as written."""
    return _VAR.sub(lambda m: str(values[m.group(1)]) if m.group(1) in values else m.group(0), text)


def render_email(db: Session, key: str, values: dict, kind: str | None = None) -> tuple[str, str]:
    """(subject, body) from the published template, falling back to the default if it cannot be used."""
    from app.services import site_settings
    values = {"site_name": site_settings.load(db).site_name, **values}
    try:
        tpl = current(db, key)
        if kind:
            tpl = next((o for o in tpl.get("overrides", []) if o.get("kind") == kind), tpl)
        subject, body = fill(tpl["subject"], values), fill(tpl["body"], values)
        required = REGISTRY[key].get("required", {}).get("body", [])
        if all(str(values.get(r, "")) in body for r in required):
            return subject[:200], body
    except Exception:  # noqa: BLE001 - a broken template must never stop an email
        pass
    d = REGISTRY[key]["default"]
    return fill(d["subject"], values)[:200], fill(d["body"], values)


# ---------------------------------------------------------------------------------------------- media

MAX_IMAGE_BYTES = 4 * 1024 * 1024
_SIGNATURES = {"image/png": b"\x89PNG\r\n\x1a\n", "image/jpeg": b"\xff\xd8\xff"}


def _sniff(data: bytes) -> str | None:
    for ct, sig in _SIGNATURES.items():
        if data.startswith(sig):
            return ct
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def _dimensions(ct: str, b: bytes) -> tuple[int | None, int | None]:
    try:
        if ct == "image/png":
            return struct.unpack(">II", b[16:24])
        if ct == "image/webp":
            chunk = b[12:16]
            if chunk == b"VP8X":
                return 1 + int.from_bytes(b[24:27], "little"), 1 + int.from_bytes(b[27:30], "little")
            if chunk == b"VP8 ":
                w, h = struct.unpack("<HH", b[26:30])
                return w & 0x3FFF, h & 0x3FFF
            if chunk == b"VP8L":
                bits = int.from_bytes(b[21:25], "little")
                return (bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1
        if ct == "image/jpeg":
            i = 2
            while i + 9 < len(b):
                if b[i] != 0xFF:
                    i += 1
                    continue
                marker, size = b[i + 1], struct.unpack(">H", b[i + 2:i + 4])[0]
                if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
                    h, w = struct.unpack(">HH", b[i + 5:i + 9])
                    return w, h
                i += 2 + size
    except (struct.error, IndexError):
        pass
    return None, None


def upload(db: Session, actor: User, filename: str, declared_type: str | None, data: bytes, ip: str | None) -> MediaAsset:
    if not data:
        raise AppError("文件为空", "empty_file")
    if len(data) > MAX_IMAGE_BYTES:
        raise AppError("图片不能超过 4 MB", "file_too_large")
    ct = _sniff(data)  # trust the bytes, not the name or the declared type (SVG and HTML are refused)
    if ct is None:
        raise AppError("只支持 PNG、JPEG 或 WebP 图片", "unsupported_type")
    if declared_type and declared_type.split(";")[0].strip() not in (ct, "application/octet-stream"):
        raise AppError("文件内容与声明的类型不一致", "type_mismatch")
    w, h = _dimensions(ct, data)
    name = re.sub(r"[^\w.\-一-鿿 ]", "_", filename or "image")[:200] or "image"
    asset = MediaAsset(filename=name, content_type=ct, size=len(data), sha256=hashlib.sha256(data).hexdigest(),
                       width=w, height=h, data=data, created_by_id=actor.id)
    db.add(asset)
    db.flush()
    audit.record(db, actor, "media.upload", "media", asset.id, {"filename": name, "size": len(data), "type": ct}, ip)
    return asset


def _image_refs(fields: list[dict], data: dict) -> set[int]:
    refs: set[int] = set()
    for f in fields:
        v = (data or {}).get(f["name"])
        if f["type"] == "image" and isinstance(v, int):
            refs.add(v)
        elif f["type"] == "list":
            for it in v or []:
                refs |= _image_refs(f["item"], it)
    return refs


def media_usage(db: Session) -> dict[int, list[str]]:
    """Which documents (any version, including history) reference each image."""
    use: dict[int, list[str]] = {}
    for v in db.scalars(select(ContentVersion)):
        s = REGISTRY.get(v.key)
        if not s:
            continue
        for i in _image_refs(s["fields"], v.data):
            use.setdefault(i, [])
            tag = f"{s['label']} v{v.version}"
            if tag not in use[i]:
                use[i].append(tag)
    return use


def delete_media(db: Session, actor: User, asset_id: int, ip: str | None) -> None:
    a = db.get(MediaAsset, asset_id)
    if not a:
        raise NotFound("图片不存在")
    used = media_usage(db).get(a.id)
    if used:
        raise Conflict(f"该图片被以下内容引用（含历史版本），不能删除：{'、'.join(used[:5])}", "media_in_use")
    audit.record(db, actor, "media.delete", "media", a.id, {"filename": a.filename, "sha256": a.sha256}, ip)
    db.delete(a)


def media_out(a: MediaAsset, used: list[str] | None = None) -> dict:
    return {"id": a.id, "filename": a.filename, "content_type": a.content_type, "size": a.size, "width": a.width,
            "height": a.height, "url": f"/api/public/media/{a.id}", "created_at": a.created_at.isoformat(),
            "used_by": used or []}
