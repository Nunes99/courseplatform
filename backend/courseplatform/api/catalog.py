import hashlib
import json
from typing import Annotated, Literal

from fastapi import APIRouter, Path, Query, Request
from fastapi.responses import JSONResponse, RedirectResponse, Response
from starlette.concurrency import run_in_threadpool

from ..contracts import public_error
from ..domains import editorial, institutions
from .contracts import (
    CourseCatalogData,
    ERROR_RESPONSES,
    MediaConfigData,
    PublicInstitutionCatalogData,
    PublicInstitutionProfileData,
    SuccessEnvelope,
)
from .executor import execute_action
from .executor import action_error_status


router = APIRouter(prefix="/api/v1/catalog", tags=["catalog"])
CourseId = Annotated[str, Path(min_length=1, max_length=128)]
OrganizationSlug = Annotated[
    str,
    Path(min_length=1, max_length=80, pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$"),
]
EntrySlug = Annotated[
    str, Path(min_length=3, max_length=80, pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
]


async def _public_editorial_response(request: Request, operation, *args):
    try:
        result = await run_in_threadpool(operation, *args)
    except Exception as error:
        return JSONResponse(public_error(error), status_code=action_error_status(error),
                            headers={"Cache-Control": "no-store"})
    redirect_slug = result.get("data", {}).get("redirectSlug")
    if redirect_slug:
        return RedirectResponse(
            request.url.path.rsplit("/", 1)[0] + "/" + redirect_slug,
            status_code=308,
            headers={"Cache-Control": "public, max-age=0, must-revalidate"},
        )
    content = json.dumps(result, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    etag = '"' + hashlib.sha256(content.encode()).hexdigest() + '"'
    headers = {"Cache-Control": "public, max-age=0, must-revalidate", "ETag": etag}
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers=headers)
    return JSONResponse(result, headers=headers)


def _entry_listing(limit, cursor, organization_slug, q, language, modality,
                   min_hours, max_hours, sort):
    if q or language or modality or min_hours is not None or max_hours is not None or sort != "catalog":
        return editorial.search_public_entries, (limit, cursor, organization_slug,
                                                 q, language, modality, min_hours, max_hours, sort)
    return editorial.list_public_entries, (limit, cursor, organization_slug)


@router.get("/entries", response_model=SuccessEnvelope[dict], responses=ERROR_RESPONSES)
async def list_public_entries(
    request: Request,
    limit: Annotated[int, Query(ge=1, le=100)] = 24,
    cursor: Annotated[str, Query(max_length=1024)] = "",
    q: Annotated[str, Query(max_length=100)] = "",
    language: Annotated[str, Query(max_length=32)] = "",
    modality: Annotated[str, Query(max_length=40)] = "",
    min_hours: Annotated[float | None, Query(alias="minHours", ge=0, le=10000)] = None,
    max_hours: Annotated[float | None, Query(alias="maxHours", ge=0, le=10000)] = None,
    sort: Literal["catalog", "name", "newest", "relevance"] = "catalog",
):
    operation, args = _entry_listing(limit, cursor, "", q, language, modality,
                                     min_hours, max_hours, sort)
    return await _public_editorial_response(request, operation, *args)


@router.get("/institutions", response_model=SuccessEnvelope[dict], responses=ERROR_RESPONSES)
async def list_public_institutions(
    request: Request,
    limit: Annotated[int, Query(ge=1, le=100)] = 24,
    cursor: Annotated[str, Query(max_length=2048)] = "",
    q: Annotated[str, Query(max_length=100)] = "",
):
    return await _public_editorial_response(
        request, institutions.list_public_institutions, limit, cursor, q
    )


@router.get("/institutions/{organization_slug}/logo", response_class=Response)
async def public_institution_logo(request: Request, organization_slug: OrganizationSlug):
    try:
        mime_type, content = await run_in_threadpool(institutions.public_logo, organization_slug)
    except Exception as error:
        return JSONResponse(public_error(error), status_code=action_error_status(error),
                            headers={"Cache-Control": "no-store"})
    etag = '"' + hashlib.sha256(content).hexdigest() + '"'
    # Revalidate always, so hiding the institution also withdraws its logo.
    headers = {"Cache-Control": "public, max-age=0, must-revalidate", "ETag": etag,
               "X-Content-Type-Options": "nosniff"}
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers=headers)
    return Response(content, media_type=mime_type, headers=headers)


@router.get("/institutions/{organization_slug}/entries", response_model=SuccessEnvelope[dict], responses=ERROR_RESPONSES)
async def list_institution_entries(
    request: Request,
    organization_slug: OrganizationSlug,
    limit: Annotated[int, Query(ge=1, le=100)] = 24,
    cursor: Annotated[str, Query(max_length=1024)] = "",
    q: Annotated[str, Query(max_length=100)] = "",
    language: Annotated[str, Query(max_length=32)] = "",
    modality: Annotated[str, Query(max_length=40)] = "",
    min_hours: Annotated[float | None, Query(alias="minHours", ge=0, le=10000)] = None,
    max_hours: Annotated[float | None, Query(alias="maxHours", ge=0, le=10000)] = None,
    sort: Literal["catalog", "name", "newest", "relevance"] = "catalog",
):
    operation, args = _entry_listing(limit, cursor, organization_slug, q, language,
                                     modality, min_hours, max_hours, sort)
    return await _public_editorial_response(request, operation, *args)


@router.get("/institutions/{organization_slug}/entries/{entry_slug}", response_model=SuccessEnvelope[dict], responses=ERROR_RESPONSES)
async def get_public_entry(request: Request, organization_slug: OrganizationSlug, entry_slug: EntrySlug):
    return await _public_editorial_response(request, editorial.get_public_entry,
                                             organization_slug, entry_slug)


@router.get(
    "/institutions/{organization_slug}",
    response_model=SuccessEnvelope[PublicInstitutionProfileData],
    responses=ERROR_RESPONSES,
)
async def get_public_institution(organization_slug: OrganizationSlug):
    return await execute_action(
        "publicInstitutionProfile", {"organizationSlug": organization_slug}
    )


@router.get(
    "/institutions/{organization_slug}/courses",
    response_model=SuccessEnvelope[PublicInstitutionCatalogData],
    responses=ERROR_RESPONSES,
)
async def get_public_institution_catalog(organization_slug: OrganizationSlug):
    return await execute_action(
        "publicInstitutionCatalog", {"organizationSlug": organization_slug}
    )


@router.get(
    "/courses/{course_id}",
    response_model=SuccessEnvelope[CourseCatalogData],
    responses=ERROR_RESPONSES,
)
async def get_course_catalog(course_id: CourseId):
    return await execute_action("publicCourseConfig", {"courseId": course_id})


@router.get(
    "/courses/{course_id}/media",
    response_model=SuccessEnvelope[MediaConfigData],
    responses=ERROR_RESPONSES,
)
async def get_public_media(course_id: CourseId):
    return await execute_action("publicMediaConfig", {"courseId": course_id})
