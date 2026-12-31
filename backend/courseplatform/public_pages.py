"""Server-rendered public metadata, limited to approved editorial projections."""

import hashlib
import html
import json
import os
import re
from pathlib import Path
from urllib.parse import urlencode, urlsplit
from xml.etree import ElementTree

from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse, RedirectResponse, Response
from starlette.concurrency import run_in_threadpool

from .actions import dispatch
from .contracts import ApiError
from .domains import editorial, institutions


router = APIRouter(include_in_schema=False)
PUBLIC_DIRS = (Path(__file__).resolve().parents[2] / "public",
               Path(__file__).resolve().parent / "static")
SLUG = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")


def catalog_origin() -> str:
    raw = os.getenv("PUBLIC_CATALOG_ORIGIN", "").strip().rstrip("/")
    parts = urlsplit(raw)
    if (parts.scheme != "https" or not parts.hostname or parts.username or parts.password
            or parts.path or parts.query or parts.fragment):
        return ""
    return raw


def _template(name: str) -> str:
    for directory in PUBLIC_DIRS:
        candidate = directory / name
        if candidate.is_file():
            return candidate.read_text(encoding="utf-8")
    raise FileNotFoundError(name)


def _page(name: str, title: str, description: str, path: str,
          replacements: dict[str, str] | None = None,
          structured: dict | None = None) -> HTMLResponse:
    body = _template(name)
    origin = catalog_origin()
    title = title[:120]
    description = description[:160]
    body = re.sub(r"<title>[^<]*</title>", lambda _: f"<title>{html.escape(title)}</title>", body, count=1)
    if origin:
        canonical = html.escape(origin + path, quote=True)
        tags = (f'<link rel="canonical" href="{canonical}">\n'
                f'  <meta name="description" content="{html.escape(description, quote=True)}">\n'
                f'  <meta property="og:type" content="website">\n'
                f'  <meta property="og:title" content="{html.escape(title, quote=True)}">\n'
                f'  <meta property="og:description" content="{html.escape(description, quote=True)}">\n'
                f'  <meta property="og:url" content="{canonical}">')
        body = body.replace('<meta name="robots" content="noindex, nofollow">',
                            '<meta name="robots" content="index, follow">\n  ' + tags, 1)
        if structured:
            data = json.dumps(structured, ensure_ascii=False, separators=(",", ":"))
            data = data.replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
            body = body.replace("</head>", f'<script type="application/ld+json">{data}</script>\n</head>', 1)
    if replacements:
        for marker, content in replacements.items():
            body = body.replace(marker, content, 1)
    headers = {"Cache-Control": "public, max-age=0, must-revalidate"}
    if not origin:
        headers["X-Robots-Tag"] = "noindex"
    return HTMLResponse(body, headers=headers)


def _unavailable(not_found: bool = True) -> HTMLResponse:
    title = "Página não encontrada" if not_found else "Catálogo indisponível"
    body = ("<!doctype html><html lang='pt'><meta charset='utf-8'>"
            "<meta name='robots' content='noindex,nofollow'>"
            f"<title>{title}</title><main><h1>{title}</h1>"
            "<a href='/explorar'>Explorar cursos</a></main></html>")
    return HTMLResponse(body, status_code=404 if not_found else 503,
                        headers={"Cache-Control": "no-store", "X-Robots-Tag": "noindex"})


@router.get("/explorar")
async def explore_page():
    return _page("explorar.html", "Explorar cursos · LMTWEB",
                 "Explore cursos publicados pelas instituições da plataforma.", "/explorar")


@router.get("/instituicoes")
async def institutions_page():
    return _page("instituicoes.html", "Instituições · LMTWEB",
                 "Conheça as instituições que publicam cursos na plataforma.", "/instituicoes")


@router.get("/instituicoes/{organization_slug}")
async def institution_page(organization_slug: str):
    if not SLUG.fullmatch(organization_slug):
        return _unavailable()
    try:
        result = await run_in_threadpool(dispatch, "publicInstitutionProfile",
                                         {"organizationSlug": organization_slug})
        institution = result["data"]["institution"]
    except ApiError as error:
        return _unavailable(error.code == "ORGANIZATION_NOT_FOUND")
    except Exception:
        return _unavailable(False)
    name = str(institution["displayName"])
    summary = str(institution.get("description") or institution.get("headline") or name)
    heading = f'<h1 id="institution-title">{html.escape(name)}</h1>'
    replacements = {'<h1 id="institution-title">A carregar instituição…</h1>': heading}
    for element_id, css_class, value in (("institutionHeadline", "institution-headline", institution.get("headline")),
                                         ("institutionDescription", "institution-description", institution.get("description"))):
        if value:
            marker = f'<p id="{element_id}" class="{css_class}" hidden></p>'
            replacements[marker] = f'<p id="{element_id}" class="{css_class}">{html.escape(str(value))}</p>'
    return _page("instituicao.html", f"{name} · LMTWEB", summary,
                 f"/instituicoes/{organization_slug}", replacements,
                 {"@context": "https://schema.org", "@type": "Organization", "name": name,
                  "description": summary, "url": catalog_origin() + f"/instituicoes/{organization_slug}"})


@router.get("/instituicoes/{organization_slug}/cursos/{entry_slug}")
async def course_page(organization_slug: str, entry_slug: str):
    if not SLUG.fullmatch(organization_slug) or not SLUG.fullmatch(entry_slug):
        return _unavailable()
    try:
        result = await run_in_threadpool(editorial.get_public_entry, organization_slug, entry_slug)
    except ApiError as error:
        return _unavailable(error.code == "CATALOG_ENTRY_NOT_FOUND")
    except Exception:
        return _unavailable(False)
    redirect = result["data"].get("redirectSlug")
    if redirect:
        return RedirectResponse(f"/instituicoes/{organization_slug}/cursos/{redirect}",
                                status_code=308,
                                headers={"Cache-Control": "public, max-age=0, must-revalidate"})
    entry = result["data"]["entry"]
    title = str(entry.get("title") or "Curso")
    summary = str(entry.get("summary") or entry.get("description") or title)
    path = f"/instituicoes/{organization_slug}/cursos/{entry_slug}"
    replacements = {
        '<div id="courseState" class="explore-state" role="status">A carregar o curso publicado…</div>':
            '<div id="courseState" class="explore-state" role="status" hidden></div>',
        '<article id="courseContent" class="public-course" hidden>':
            '<article id="courseContent" class="public-course">',
        '<h1 id="courseTitle"></h1>': f'<h1 id="courseTitle">{html.escape(title)}</h1>',
        '<a id="crumbInstitution" href="/instituicoes">Instituições</a>':
            f'<a id="crumbInstitution" href="/instituicoes/{organization_slug}">'
            f'{html.escape(str(entry.get("organizationName") or "Instituição"))}</a>',
        '<li id="crumbCourse" aria-current="page">Curso</li>':
            f'<li id="crumbCourse" aria-current="page">{html.escape(title)}</li>',
        '<a id="courseProfile" class="public-course-cta" href="/instituicoes">':
            f'<a id="courseProfile" class="public-course-cta" href="/instituicoes/{organization_slug}">',
        '<a id="courseInstitution" href="/explorar"></a>':
            f'<a id="courseInstitution" href="/instituicoes/{organization_slug}">'
            f'{html.escape(str(entry.get("organizationName") or "Instituição"))}</a>',
        '<a id="courseLogin" class="public-course-login" href="/">':
            f'<a id="courseLogin" class="public-course-login" href="/?{html.escape(urlencode({"returnTo": path}), quote=True)}">',
    }
    for element_id, css_class, value in (("courseSummary", "public-course-summary", entry.get("summary")),
                                         ("courseDescription", "", entry.get("description")),
                                         ("courseAudience", "", entry.get("audience"))):
        if value:
            if css_class:
                marker = f'<p id="{element_id}" class="{css_class}" hidden></p>'
                replacements[marker] = f'<p id="{element_id}" class="{css_class}">{html.escape(str(value))}</p>'
            else:
                replacements[f'<p id="{element_id}"></p>'] = f'<p id="{element_id}">{html.escape(str(value))}</p>'
                section = "courseDescriptionSection" if element_id == "courseDescription" else "courseAudienceSection"
                replacements[f'<section id="{section}" class="public-course-section" hidden>'] = (
                    f'<section id="{section}" class="public-course-section">')
    return _page("curso-publico.html", f"{title} · LMTWEB", summary,
                 path, replacements,
                 {"@context": "https://schema.org", "@type": "Course", "name": title,
                  "description": summary, "url": catalog_origin() + path,
                  "provider": {"@type": "Organization",
                               "name": str(entry.get("organizationName") or "Instituição")}})


@router.get("/robots.txt")
async def robots_txt():
    origin = catalog_origin()
    body = ("User-agent: *\nDisallow: /\n" if not origin else
            "User-agent: *\nDisallow: /api/\nDisallow: /admin\nDisallow: /platform\n"
            f"Sitemap: {origin}/sitemap.xml\n")
    return Response(body, media_type="text/plain", headers={"Cache-Control": "public, max-age=0, must-revalidate"})


@router.get("/sitemap.xml")
async def public_sitemap(request: Request):
    origin = catalog_origin()
    if not origin:
        return Response(status_code=503, headers={"Cache-Control": "no-store", "X-Robots-Tag": "noindex"})
    urls = {origin + "/explorar", origin + "/instituicoes"}
    cursor = ""
    try:
        for _ in range(1000):
            page = await run_in_threadpool(editorial.list_public_entries, 100, cursor, "")
            for entry in page["data"]["entries"]:
                organization_slug = str(entry.get("organizationSlug") or "")
                entry_slug = str(entry.get("slug") or "")
                if SLUG.fullmatch(organization_slug) and SLUG.fullmatch(entry_slug):
                    urls.add(f"{origin}/instituicoes/{organization_slug}")
                    urls.add(f"{origin}/instituicoes/{organization_slug}/cursos/{entry_slug}")
            next_cursor = page["data"].get("nextCursor")
            if not next_cursor:
                break
            cursor = next_cursor
        else:
            raise RuntimeError("Sitemap exceeds the configured page limit")
        cursor = ""
        for _ in range(1000):
            page = await run_in_threadpool(institutions.list_public_institutions, 100, cursor)
            for institution in page["data"]["institutions"]:
                if SLUG.fullmatch(institution["slug"]):
                    urls.add(f"{origin}/instituicoes/{institution['slug']}")
            cursor = page["data"].get("nextCursor")
            if not cursor:
                break
        else:
            raise RuntimeError("Sitemap exceeds the configured page limit")
    except Exception:
        return Response(status_code=503, headers={"Cache-Control": "no-store", "X-Robots-Tag": "noindex"})
    root = ElementTree.Element("urlset", xmlns="http://www.sitemaps.org/schemas/sitemap/0.9")
    for url in sorted(urls):
        ElementTree.SubElement(ElementTree.SubElement(root, "url"), "loc").text = url
    body = ElementTree.tostring(root, encoding="utf-8", xml_declaration=True)
    etag = '"' + hashlib.sha256(body).hexdigest() + '"'
    headers = {"Cache-Control": "public, max-age=0, must-revalidate", "ETag": etag}
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers=headers)
    return Response(body, media_type="application/xml", headers=headers)
