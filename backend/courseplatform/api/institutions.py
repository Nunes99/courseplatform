from typing import Annotated, Literal

from fastapi import APIRouter, Header
from pydantic import Field

from ..domains import institutions
from .contracts import ERROR_RESPONSES, StrictRequest, SuccessEnvelope
from .editorial import _execute


router = APIRouter(prefix="/api/v1/admin/institution-profile", tags=["institutions"])
AdminToken = Annotated[str, Header(alias="X-Admin-Token", min_length=1)]
ExpectedUpdatedAt = Annotated[str, Field(alias="expectedUpdatedAt", min_length=1, max_length=64)]


class UpdateProfileRequest(StrictRequest):
    headline: str = Field(default="", max_length=160)
    description: str = Field(default="", max_length=2000)
    website_url: str = Field(default="", alias="websiteUrl", max_length=500)
    expected_updated_at: ExpectedUpdatedAt


class ListingRequest(StrictRequest):
    action: Literal["PUBLISH", "HIDE"]
    expected_updated_at: ExpectedUpdatedAt


@router.get("", response_model=SuccessEnvelope[dict], responses=ERROR_RESPONSES)
async def get_profile(admin_token: AdminToken):
    return await _execute(institutions.get_profile, admin_token)


@router.patch("", response_model=SuccessEnvelope[dict], responses=ERROR_RESPONSES)
async def update_profile(payload: UpdateProfileRequest, admin_token: AdminToken):
    return await _execute(institutions.update_profile, admin_token, payload.action_payload())


@router.post("/listing", response_model=SuccessEnvelope[dict], responses=ERROR_RESPONSES)
async def set_listing(payload: ListingRequest, admin_token: AdminToken):
    return await _execute(institutions.set_listing, admin_token, payload.action_payload())
