import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.courseplatform.app import app
from backend.courseplatform.contracts import ApiError
from backend.courseplatform import public_pages


class PublicPageTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def test_unconfigured_origin_keeps_catalog_noindex(self):
        with patch.dict("os.environ", {"PUBLIC_CATALOG_ORIGIN": ""}):
            response = self.client.get("/explorar")
        self.assertEqual(200, response.status_code)
        self.assertEqual("noindex", response.headers["x-robots-tag"])
        self.assertNotIn('rel="canonical"', response.text)

    def test_institution_metadata_is_escaped_and_not_found_is_not_indexed(self):
        institution = {"success": True, "data": {"institution": {
            "displayName": 'Escola <Teste>', "headline": "Formação",
            "description": 'Resumo com "aspas"', "slug": "escola-teste",
        }}}
        with patch.dict("os.environ", {"PUBLIC_CATALOG_ORIGIN": "https://catalogo.example.test"}), \
             patch.object(public_pages, "dispatch", return_value=institution):
            response = self.client.get("/instituicoes/escola-teste")
        self.assertEqual(200, response.status_code)
        self.assertIn('rel="canonical" href="https://catalogo.example.test/instituicoes/escola-teste"', response.text)
        self.assertIn("Escola &lt;Teste&gt;", response.text)
        self.assertIn('type="application/ld+json"', response.text)
        self.assertIn('Escola \\u003cTeste\\u003e', response.text)
        self.assertNotIn("<h1 id=\"institution-title\">Escola <Teste>", response.text)
        with patch.object(public_pages, "dispatch", side_effect=ApiError("ORGANIZATION_NOT_FOUND", "Não encontrada")):
            missing = self.client.get("/instituicoes/inexistente")
        self.assertEqual(404, missing.status_code)
        self.assertEqual("noindex", missing.headers["x-robots-tag"])

    def test_course_withdrawal_and_old_slug(self):
        with patch.object(public_pages.editorial, "get_public_entry", side_effect=ApiError(
            "CATALOG_ENTRY_NOT_FOUND", "Retirado")):
            withdrawn = self.client.get("/instituicoes/escola-teste/cursos/curso-antigo")
        self.assertEqual(404, withdrawn.status_code)
        with patch.object(public_pages.editorial, "get_public_entry", return_value={
            "data": {"redirectSlug": "curso-novo"}
        }):
            redirect = self.client.get("/instituicoes/escola-teste/cursos/curso-antigo",
                                       follow_redirects=False)
        self.assertEqual(308, redirect.status_code)
        self.assertEqual("/instituicoes/escola-teste/cursos/curso-novo", redirect.headers["location"])

    def test_published_course_is_readable_without_javascript_and_escaped(self):
        entry = {"data": {"entry": {"title": "Curso <Seguro>",
                  "summary": "Resumo público", "description": "Descrição visível",
                  "audience": "Profissionais", "organizationName": "Escola <Teste>",
                  "privateEmail": "segredo@example.test"}}}
        with patch.dict("os.environ", {"PUBLIC_CATALOG_ORIGIN": "https://catalogo.example.test"}), \
             patch.object(public_pages.editorial, "get_public_entry", return_value=entry):
            response = self.client.get("/instituicoes/escola-teste/cursos/curso-a")
        self.assertEqual(200, response.status_code)
        self.assertIn('<article id="courseContent" class="public-course">', response.text)
        self.assertIn("Curso &lt;Seguro&gt;", response.text)
        self.assertIn("Descrição visível", response.text)
        self.assertIn('"@type":"Course"', response.text)
        self.assertIn("<title>Curso &lt;Seguro&gt; · LMTWEB</title>", response.text)
        self.assertIn('<a id="crumbInstitution" href="/instituicoes/escola-teste">Escola &lt;Teste&gt;</a>', response.text)
        self.assertIn('<li id="crumbCourse" aria-current="page">Curso &lt;Seguro&gt;</li>', response.text)
        self.assertIn('<a id="courseProfile" class="public-course-cta" href="/instituicoes/escola-teste">', response.text)
        self.assertIn('href="/?returnTo=%2Finstituicoes%2Fescola-teste%2Fcursos%2Fcurso-a"', response.text)
        self.assertIn('rel="canonical" href="https://catalogo.example.test/instituicoes/escola-teste/cursos/curso-a"', response.text)
        self.assertNotIn("<h1 id=\"courseTitle\">Curso <Seguro>", response.text)
        self.assertNotIn("segredo@example.test", response.text)

    def test_sitemap_tracks_only_current_publications(self):
        published = {"data": {"entries": [
            {"organizationSlug": "escola-teste", "slug": "curso-a"}], "nextCursor": None}}
        withdrawn = {"data": {"entries": [], "nextCursor": None}}
        with patch.dict("os.environ", {"PUBLIC_CATALOG_ORIGIN": "https://catalogo.example.test"}), \
             patch.object(public_pages.institutions, "list_public_institutions", return_value={
                 "data": {"institutions": [{"slug": "escola-sem-cursos"}], "nextCursor": None}}), \
             patch.object(public_pages.editorial, "list_public_entries", side_effect=[published, published, withdrawn]):
            first = self.client.get("/sitemap.xml")
            self.assertEqual(200, first.status_code)
            self.assertIn("/instituicoes/escola-teste/cursos/curso-a", first.text)
            self.assertIn("/instituicoes/escola-sem-cursos<", first.text)
            cached = self.client.get("/sitemap.xml", headers={"If-None-Match": first.headers["etag"]})
            self.assertEqual(304, cached.status_code)
            after = self.client.get("/sitemap.xml", headers={"If-None-Match": first.headers["etag"]})
            self.assertEqual(200, after.status_code)
            self.assertNotIn("curso-a", after.text)
            self.assertNotEqual(first.headers["etag"], after.headers["etag"])
            robots = self.client.get("/robots.txt")
            self.assertIn("https://catalogo.example.test/sitemap.xml", robots.text)

    def test_unconfigured_sitemap_is_not_public(self):
        with patch.dict("os.environ", {"PUBLIC_CATALOG_ORIGIN": ""}):
            self.assertEqual(503, self.client.get("/sitemap.xml").status_code)
            self.assertIn("Disallow: /", self.client.get("/robots.txt").text)


if __name__ == "__main__":
    unittest.main()
