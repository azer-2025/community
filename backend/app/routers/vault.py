"""居民端家庭私档。"""

import re
from collections.abc import AsyncIterator
from typing import Annotated, Literal, Self
from unicodedata import normalize
from urllib.parse import quote

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import RequestValidationError
from fastapi.responses import StreamingResponse
from fastapi.routing import APIRoute
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator
from sqlalchemy.orm import Session
from starlette.datastructures import FormData, UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

from ..db import get_db
from ..deps import current_resident, current_staff
from ..models.houses import Resident
from ..models.staff import Staff
from ..rules import vault as rules
from ..rules.phone_code import CODE_DIGITS
from ..services import vault as svc
from ..services import vault_documents as documents
from ..services import vault_emergency as emergency
from ..services import vault_ocr, vault_passcode

PRIVATE = {"Cache-Control": "private, no-store", "Vary": "Authorization", "Referrer-Policy": "no-referrer"}


class PrivateRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def private(request: Request) -> Response:
            try:
                response = await handler(request)
            except HTTPException as exc:
                exc.headers = {**(exc.headers or {}), **PRIVATE}
                raise
            except RequestValidationError as exc:
                response = await request.app.exception_handlers[RequestValidationError](request, exc)
            response.headers.update(PRIVATE)
            return response

        return private


router = APIRouter(prefix="/api/vault", tags=["家庭私档"], route_class=PrivateRoute)
MemberId = Annotated[int, Field(gt=0)]
Allergy = Annotated[str, Field(min_length=1, max_length=rules.ALLERGY_MAX)]
Condition = Annotated[str, Field(min_length=1, max_length=rules.CONDITION_MAX)]


class VaultInput(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)


class ConsentIn(VaultInput):
    member_id: MemberId | None = None
    agreed: bool
    version: int = Field(ge=1)


class EmergencyContact(VaultInput):
    name: str = Field(default="", max_length=rules.CONTACT_NAME_MAX)
    relation: str = Field(default="", max_length=rules.CONTACT_RELATION_MAX)
    phone: str = Field(default="", max_length=rules.CONTACT_PHONE_MAX, pattern=r"^(?:\+?[0-9][0-9 ()-]*[0-9])?$")


class CapsuleIn(VaultInput):
    member_id: MemberId | None = None
    blood_type: str = ""
    allergies: list[Allergy] = Field(default_factory=list, max_length=rules.LIST_MAX)
    no_known_allergy: bool = False
    conditions: list[Condition] = Field(default_factory=list, max_length=rules.LIST_MAX)
    implants: list[Condition] = Field(default_factory=list, max_length=rules.LIST_MAX)
    emergency_med_location: str = Field(default="", max_length=rules.MED_LOCATION_MAX)
    include_active_medications: bool = False
    allow_auto_break_glass: bool = False
    entry_guide: str = Field(default="", max_length=rules.ENTRY_GUIDE_MAX)
    emergency_contact: EmergencyContact = Field(default_factory=EmergencyContact)
    source: Literal["manual", "ocr_confirmed"] = "manual"

    @field_validator("blood_type")
    @classmethod
    def blood_type_known(cls, value: str) -> str:
        if value not in rules.BLOOD_TYPES:
            raise ValueError("请选择支持的血型")
        return value

    @field_validator("entry_guide")
    @classmethod
    def entry_guide_without_code(cls, value: str) -> str:
        if re.search(r"密码|(?<!\d)\d{6}(?!\d)", normalize("NFKC", value)):
            raise ValueError("请勿在入户指引里填写门锁密码")
        return value

    @model_validator(mode="after")
    def consistent_allergies(self) -> Self:
        if self.no_known_allergy and self.allergies:
            raise ValueError("已标记无已知过敏时，请清空过敏原清单")
        return self


@router.get("/capsule")
def get_capsule(
    member_id: Annotated[int | None, Query(gt=0)] = None,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    return svc.get_capsule(db, me, member_id)


@router.post("/capsule/consent")
def agree(body: ConsentIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    if not body.agreed:
        raise HTTPException(400, "请阅读并勾选健康信息单独同意书")
    view = svc.agree(db, me, body.member_id, body.version)
    db.commit()
    return view


@router.put("/capsule")
def save(body: CapsuleIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    view = svc.save(db, me, body.member_id, body.model_dump(exclude={"member_id"}))
    db.commit()
    return view


OCR_REQUEST_BYTES = rules.OCR_IMAGE_COUNT * rules.OCR_IMAGE_BYTES + 16 * 1024


class PrivateFormParser(MultiPartParser):
    complete = False

    def on_end(self) -> None:
        self.complete = True


async def _bounded_private_body(request: Request, limit: int) -> AsyncIterator[bytes]:
    size = 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > limit:
            raise HTTPException(413, "上传内容太大")
        yield chunk


async def _private_form(request: Request, limit: int, *, max_files: int, max_fields: int) -> FormData:
    if request.headers.get("Content-Type", "").partition(";")[0].strip().lower() != "multipart/form-data":
        raise HTTPException(415, "请使用 multipart/form-data 上传")
    parser = PrivateFormParser(
        request.headers,
        _bounded_private_body(request, limit),
        max_files=max_files,
        max_fields=max_fields,
        max_part_size=16 * 1024,
    )
    # 请求总量受限，阈值设为总量上限，私档不会溢写临时盘。
    parser.spool_max_size = limit
    try:
        form = await parser.parse()
    except MultiPartException as exc:
        raise HTTPException(400, "上传文件或表单数量无效") from exc
    if not parser.complete:
        await form.close()
        raise HTTPException(400, "上传内容不完整")
    return form


@router.post(
    "/capsule/ocr-draft",
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "multipart/form-data": {
                    "schema": {
                        "type": "object",
                        "required": ["file"],
                        "properties": {"file": {"type": "array", "items": {"type": "string", "format": "binary"}}},
                    }
                }
            },
        }
    },
)
async def ocr_draft(
    request: Request,
    member_id: Annotated[int | None, Query(gt=0)] = None,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
) -> vault_ocr.OcrDraft:
    scope = await run_in_threadpool(svc.require_ocr_access, db, me, member_id)
    form = await _private_form(request, OCR_REQUEST_BYTES, max_files=rules.OCR_IMAGE_COUNT, max_fields=0)
    try:
        files = form.getlist("file")
        if not files or len(files) != len(form.multi_items()):
            raise HTTPException(400, "请通过 file 上传一至两张照片")
        images = []
        for file in files:
            if not isinstance(file, UploadFile):
                raise HTTPException(400, "请通过 file 上传一至两张照片")
            images.append(await file.read(rules.OCR_IMAGE_BYTES + 1))
    finally:
        await form.close()
    await run_in_threadpool(svc.require_ocr_access, db, me, member_id, scope)
    draft = await run_in_threadpool(vault_ocr.extract, images)
    await run_in_threadpool(svc.require_ocr_access, db, me, member_id, scope)
    return draft


DocumentId = Annotated[str, Field(pattern=r"^[a-f0-9]{32}$")]
BoxToken = Annotated[str, Header(alias="X-Vault-Unlock")]
Pin = Annotated[str, Field(pattern=rf"^[0-9]{{{rules.PASSCODE_MIN_DIGITS},{rules.PASSCODE_MAX_DIGITS}}}$")]
DocumentCategory = Literal["property", "identity", "insurance", "utility"]
DocumentTitle = Annotated[str, Field(min_length=1, max_length=rules.DOCUMENT_TITLE_MAX)]
DocumentNote = Annotated[str, Field(max_length=rules.DOCUMENT_NOTE_MAX)]
DOCUMENT_REQUEST_BYTES = documents.BUCKET.max_bytes + 32 * 1024


class DocumentIn(VaultInput):
    category: DocumentCategory
    title: DocumentTitle
    note: DocumentNote = ""
    filename: Annotated[str, Field(min_length=1, max_length=rules.DOCUMENT_FILENAME_MAX)]
    content_type: str

    @field_validator("filename")
    @classmethod
    def filename_without_controls(cls, value: str) -> str:
        if any(ord(char) < 32 or ord(char) == 127 for char in value):
            raise ValueError("证件文件名无效")
        return value


class DocumentEdit(VaultInput):
    category: DocumentCategory | None = None
    title: DocumentTitle | None = None
    note: DocumentNote | None = None


class PasscodeIn(VaultInput):
    passcode: Pin


class ResetCodeIn(VaultInput):
    phone: Annotated[str, Field(pattern=r"^1[0-9]{10}$")]


class ResetBoxIn(ResetCodeIn):
    code: Annotated[str, Field(pattern=rf"^[0-9]{{{CODE_DIGITS}}}$")]
    confirm_clear_box: Literal[True]


@router.post("/passcode")
def set_passcode(
    body: PasscodeIn, token: BoxToken = "", me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    return vault_passcode.configure(db, me, token, body.passcode)


@router.post("/passcode/verify")
def verify_passcode(body: PasscodeIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return vault_passcode.verify(db, me, body.passcode)


@router.post("/passcode/lock", status_code=204)
def lock_box(token: BoxToken = "", me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    vault_passcode.lock(db, me, token)


@router.post("/passcode/reset/code")
def send_box_reset_code(body: ResetCodeIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return vault_passcode.send_reset_code(db, me, body.phone)


@router.post("/passcode/reset", status_code=204)
def reset_box(body: ResetBoxIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    vault_passcode.reset(db, me, body.phone, body.code)


@router.get("/items")
def document_overview(token: BoxToken = "", me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return documents.overview(db, me, token)


@router.post(
    "/items",
    status_code=201,
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "multipart/form-data": {
                    "schema": {
                        "type": "object",
                        "required": ["file", "category", "title"],
                        "properties": {
                            "file": {"type": "string", "format": "binary"},
                            "category": {"type": "string", "enum": list(rules.DOCUMENT_CATEGORIES)},
                            "title": {"type": "string", "maxLength": rules.DOCUMENT_TITLE_MAX},
                            "note": {"type": "string", "maxLength": rules.DOCUMENT_NOTE_MAX},
                        },
                    }
                }
            },
        },
    },
)
async def create_document(
    request: Request, token: BoxToken = "", me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    scope = await run_in_threadpool(documents.upload_scope, db, me, token)
    form = await _private_form(request, DOCUMENT_REQUEST_BYTES, max_files=1, max_fields=3)
    try:
        file = form.get("file")
        expected = {"file", "category", "title", "note"}
        if not isinstance(file, UploadFile) or set(form) - expected or len(form) != len(form.multi_items()):
            raise HTTPException(400, "请上传一个证件文件并填写分类和标题")
        name = (file.filename or "").replace("\\", "/").rsplit("/", 1)[-1]
        try:
            metadata = DocumentIn(
                category=form.get("category"),
                title=form.get("title"),
                note=form.get("note", ""),
                filename=name,
                content_type=file.content_type or "",
            )
        except ValidationError as exc:
            raise HTTPException(422, "证件分类、标题、备注或文件名无效") from exc
        content = await file.read(documents.BUCKET.max_bytes + 1)
    finally:
        await form.close()
    return await run_in_threadpool(documents.create, db, me, scope, metadata.model_dump(), content, token)


@router.get("/items/{item_id}")
def get_document(
    item_id: DocumentId, token: BoxToken = "", me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    return documents.detail(db, me, item_id, token)


@router.patch("/items/{item_id}")
def edit_document(
    item_id: DocumentId,
    body: DocumentEdit,
    token: BoxToken = "",
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    changes = body.model_dump(exclude_none=True)
    if not changes:
        raise HTTPException(422, "请填写要修改的证件分类、标题或备注")
    return documents.edit(db, me, item_id, changes, token)


@router.get("/items/{item_id}/content")
def get_document_content(
    item_id: DocumentId, token: BoxToken = "", me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    item, stream = documents.open_content(db, me, item_id, token)

    def chunks():
        with stream:
            while chunk := stream.read(documents.CHUNK_BYTES):
                yield chunk

    return StreamingResponse(
        chunks(),
        media_type=item["content_type"],
        headers={
            "Content-Length": str(item["size_bytes"]),
            "Content-Disposition": f"inline; filename*=UTF-8''{quote(item['filename'], safe='')}",
            "X-Content-Type-Options": "nosniff",
            "Cross-Origin-Resource-Policy": "same-origin",
        },
    )


@router.delete("/items/{item_id}", status_code=204)
def delete_document(
    item_id: DocumentId, token: BoxToken = "", me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    documents.remove(db, me, item_id, token)


@router.delete("/capsule/consent", status_code=204)
def revoke(
    member_id: Annotated[int | None, Query(gt=0)] = None,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
) -> None:
    svc.revoke(db, me, member_id)
    db.commit()


EmergencyField = Literal[
    "blood_type",
    "allergies",
    "no_known_allergy",
    "conditions",
    "implants",
    "emergency_med_location",
    "entry_guide",
    "emergency_contact",
    "active_medications",
]


class EmergencyGrantIn(VaultInput):
    alert_id: MemberId
    approved_fields: list[EmergencyField] | None = Field(
        default=None, min_length=1, max_length=len(rules.EMERGENCY_FIELDS)
    )


@router.get("/emergency/unlock")
def get_grant(
    alert_id: Annotated[int, Query(gt=0)], me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    return emergency.family_grant(db, me, alert_id)


@router.post("/emergency/unlock")
def unlock(body: EmergencyGrantIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    result = emergency.family_grant(db, me, body.alert_id, requested=body.approved_fields, create=True)
    db.commit()
    return result


@router.delete("/emergency/unlock", status_code=204)
def lock(
    alert_id: Annotated[int, Query(gt=0)], me: Resident = Depends(current_resident), db: Session = Depends(get_db)
) -> None:
    emergency.revoke_family(db, me, alert_id)
    db.commit()


@router.post("/emergency/duty/{alert_id}")
def unlock_duty(alert_id: MemberId, staff: Staff = Depends(current_staff), db: Session = Depends(get_db)):
    result = emergency.duty_grant(db, staff, alert_id)
    db.commit()
    return result


@router.get("/emergency/receipts")
def receipts(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return {"items": emergency.receipts(db, me.id)}


@router.get("/emergency/{token}")
def read_emergency(token: str, staff: Staff = Depends(current_staff), db: Session = Depends(get_db)):
    result = emergency.read_card(db, staff, token)
    db.commit()
    return result
