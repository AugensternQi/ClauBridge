"""Content manager (CMS): versioned homepage / footer / legal / email documents, and image uploads."""

from urllib.parse import unquote

from fastapi import APIRouter, Depends, Header, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.deps import Ctx, require
from app.core.errors import AppError
from app.models import MediaAsset
from app.services import content as C
from app.services.content_defaults import GROUPS, REGISTRY

router = APIRouter(prefix="/api/admin", tags=["admin-content"])


class DraftIn(BaseModel):
    data: dict
    note: str | None = Field(None, max_length=200)


class RollbackIn(BaseModel):
    version: int = Field(ge=0)


@router.get("/content")
def content_overview(_: Ctx = Depends(require("content.manage")), db: Session = Depends(get_db)) -> dict:
    return {"groups": GROUPS, "items": C.overview(db)}


@router.get("/content/preview")
def content_preview(_: Ctx = Depends(require("content.manage")), db: Session = Depends(get_db)) -> dict:
    return C.public_bundle(db, preview=True)


@router.get("/content/{key}")
def content_detail(key: str, _: Ctx = Depends(require("content.manage")), db: Session = Depends(get_db)) -> dict:
    return C.detail(db, key)


@router.get("/content/{key}/versions/{version}")
def content_version(key: str, version: int, _: Ctx = Depends(require("content.manage")), db: Session = Depends(get_db)) -> dict:
    C.spec(key)
    return {"data": REGISTRY[key]["default"] if version == 0 else C.version_data(db, key, version)}


@router.put("/content/{key}/draft")
def content_save_draft(key: str, body: DraftIn, ctx: Ctx = Depends(require("content.manage")), db: Session = Depends(get_db)) -> dict:
    C.save_draft(db, ctx.user, key, body.data, body.note, ctx.ip)
    db.commit()
    return C.detail(db, key)


@router.delete("/content/{key}/draft")
def content_discard_draft(key: str, ctx: Ctx = Depends(require("content.manage")), db: Session = Depends(get_db)) -> dict:
    C.discard_draft(db, ctx.user, key, ctx.ip)
    db.commit()
    return C.detail(db, key)


@router.post("/content/{key}/publish")
def content_publish(key: str, ctx: Ctx = Depends(require("content.manage")), db: Session = Depends(get_db)) -> dict:
    C.publish(db, ctx.user, key, ctx.ip)
    db.commit()
    return C.detail(db, key)


@router.post("/content/{key}/rollback")
def content_rollback(key: str, body: RollbackIn, ctx: Ctx = Depends(require("content.manage")), db: Session = Depends(get_db)) -> dict:
    C.spec(key)
    C.rollback(db, ctx.user, key, body.version, ctx.ip)
    db.commit()
    return C.detail(db, key)


# ---------------------------------------------------------------------------------------------- media

@router.get("/media")
def media_list(_: Ctx = Depends(require("content.manage")), db: Session = Depends(get_db)) -> dict:
    usage = C.media_usage(db)
    rows = db.scalars(select(MediaAsset).order_by(MediaAsset.id.desc()).limit(500)).all()
    return {"items": [C.media_out(a, usage.get(a.id)) for a in rows]}


@router.post("/media")
async def media_upload(request: Request, x_filename: str = Header("image", max_length=600),
                       ctx: Ctx = Depends(require("content.manage")), db: Session = Depends(get_db)) -> dict:
    """Raw image bytes in the body (no multipart), the original file name URL-encoded in X-Filename."""
    declared = int(request.headers.get("content-length") or 0)
    if declared > C.MAX_IMAGE_BYTES:
        raise AppError("图片不能超过 4 MB", "file_too_large", 413)
    data = await request.body()
    a = C.upload(db, ctx.user, unquote(x_filename), request.headers.get("content-type"), data, ctx.ip)
    db.commit()
    return {"media": C.media_out(a)}


@router.delete("/media/{asset_id}")
def media_delete(asset_id: int, ctx: Ctx = Depends(require("content.manage")), db: Session = Depends(get_db)) -> dict:
    C.delete_media(db, ctx.user, asset_id, ctx.ip)
    db.commit()
    return {"ok": True}



