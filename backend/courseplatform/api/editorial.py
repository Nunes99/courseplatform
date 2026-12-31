from typing import Annotated, Literal

from fastapi import APIRouter, Header, Path, Query
from fastapi.responses import JSONResponse
from pydantic import Field
from starlette.concurrency import run_in_threadpool

from ..contracts import public_error
from ..domains import editorial
from .contracts import ERROR_RESPONSES, StrictRequest, SuccessEnvelope
from .executor import action_error_status


router = APIRouter(prefix="/api/v1/admin/catalog-entries", tags=["editorial"])
AdminToken = Annotated[str, Header(alias="X-Admin-Token", min_length=1)]
EntryId = Annotated[str, Path(min_length=1, max_length=128)]


class CreateEntryRequest(StrictRequest):
    course_id: str = Field(alias="courseId", min_length=1, max_length=128)
    course_version_id: str = Field(alias="courseVersionId", min_length=1, max_length=128)
    slug: str = Field(min_length=3, max_length=80)
    summary: str = Field(default="", max_length=500)
    audience: str = Field(default="", max_length=300)
    language: str = Field(default="pt", max_length=16)
    modality: str = Field(default="", max_length=80)
    area: str = Field(default="", max_length=40)
    access_type: str = Field(default="", alias="accessType", max_length=16)
    learning_outcomes: str = Field(default="", alias="learningOutcomes", max_length=2000)
    included_materials: str = Field(default="", alias="includedMaterials", max_length=1000)
    program_overview: str = Field(default="", alias="programOverview", max_length=3000)


class UpdateEntryRequest(StrictRequest):
    expected_updated_at: str = Field(alias="expectedUpdatedAt", min_length=1, max_length=64)
    slug: str | None = Field(default=None, min_length=3, max_length=80)
    summary: str | None = Field(default=None, max_length=500)
    audience: str | None = Field(default=None, max_length=300)
    language: str | None = Field(default=None, max_length=16)
    modality: str | None = Field(default=None, max_length=80)
    area: str | None = Field(default=None, max_length=40)
    access_type: str | None = Field(default=None, alias="accessType", max_length=16)
    learning_outcomes: str | None = Field(default=None, alias="learningOutcomes", max_length=2000)
    included_materials: str | None = Field(default=None, alias="includedMaterials", max_length=1000)
    program_overview: str | None = Field(default=None, alias="programOverview", max_length=3000)


class TransitionRequest(StrictRequest):
    action: Literal["SUBMIT", "PUBLISH", "WITHDRAW", "REOPEN"]
    expected_updated_at: str = Field(alias="expectedUpdatedAt", min_length=1, max_length=64)


async def _execute(operation, *args):
    try:
        return await run_in_threadpool(operation, *args)
    except Exception as error:
        return JSONResponse(public_error(error), status_code=action_error_status(error))


@router.get("", response_model=SuccessEnvelope[dict], responses=ERROR_RESPONSES)
async def list_entries(
    admin_token: AdminToken,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    cursor: Annotated[str, Query(max_length=128)] = "",
):
    return await _execute(editorial.list_entries, admin_token, limit, cursor)


@router.post("", response_model=SuccessEnvelope[dict], responses=ERROR_RESPONSES)
async def create_entry(payload: CreateEntryRequest, admin_token: AdminToken):
    return await _execute(editorial.create_entry, admin_token, payload.action_payload())


@router.patch("/{entry_id}", response_model=SuccessEnvelope[dict], responses=ERROR_RESPONSES)
async def update_entry(entry_id: EntryId, payload: UpdateEntryRequest, admin_token: AdminToken):
    return await _execute(editorial.update_entry, admin_token, entry_id,
                          payload.action_payload())


@router.get("/{entry_id}/preview", response_model=SuccessEnvelope[dict], responses=ERROR_RESPONSES)
async def preview_entry(entry_id: EntryId, admin_token: AdminToken):
    return await _execute(editorial.preview_entry, admin_token, entry_id)


@router.post("/{entry_id}/transitions", response_model=SuccessEnvelope[dict], responses=ERROR_RESPONSES)
async def transition_entry(entry_id: EntryId, payload: TransitionRequest, admin_token: AdminToken):
    return await _execute(editorial.transition_entry, admin_token, entry_id,
                          payload.action_payload())
