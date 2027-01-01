const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.resolve(__dirname, '..');
const base = 'http://127.0.0.1:8769';
const entries = [];
const actions = [];

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'pt-PT' });
  const errors = [];
  try {
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    await page.addInitScript((origin) => { window.COURSE_PLATFORM_API_URL = `${origin}/api/index`; }, base);
    await page.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== new URL(base).origin) {
        const type = request.resourceType();
        return route.fulfill({ contentType: type === 'stylesheet' ? 'text/css' : type === 'image' ? 'image/svg+xml' : 'application/javascript',
          body: type === 'image' ? '<svg xmlns="http://www.w3.org/2000/svg"/>' : '' });
      }
      if (url.pathname === '/api/index') {
        const payload = JSON.parse(request.postData() || '{}');
        if (payload.action === 'adminListCourses') return route.fulfill({ contentType: 'application/json',
          body: JSON.stringify({ success: true, data: { courses: [{ course: { courseId: 'COURSE-QA', title: 'Curso de validação', status: 'ACTIVE' } }],
            pagination: { hasMore: false, nextCursor: '' } } }) });
        if (payload.action === 'adminGetCourseStructure') return route.fulfill({ contentType: 'application/json',
          body: JSON.stringify({ success: true, data: { course: { courseId: 'COURSE-QA' }, versions: [
            { courseVersionId: 'VERSION-QA', versionNumber: 1, title: 'Curso de validação', status: 'PUBLISHED' }
          ] } }) });
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ success: true, data: { mediaConfig: { logoUrl: '' }, rooms: [], unreadCount: 0 } }) });
      }
      if (url.pathname === '/api/v1/admin/catalog-entries') {
        if (request.method() === 'GET') return route.fulfill({ contentType: 'application/json',
          body: JSON.stringify({ success: true, data: { entries, nextCursor: null } }) });
        const payload = JSON.parse(request.postData());
        actions.push({ method: request.method(), payload });
        entries.push({ entryId: 'CAT-QA', courseId: payload.courseId, courseVersionId: payload.courseVersionId,
          slug: payload.slug, status: 'DRAFT', draft: { summary: payload.summary, audience: payload.audience,
            language: payload.language, modality: payload.modality }, publicationNumber: 0,
          updatedAt: '2026-01-01T10:00:00Z' });
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ success: true, data: { entry: entries[0] } }) });
      }
      if (url.pathname === '/api/v1/admin/catalog-entries/CAT-QA/preview') return route.fulfill({ contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { entry: entries[0], preview: {
          organizationSlug: 'instituicao-qa', organizationName: 'Instituição QA', slug: entries[0].slug,
          title: 'Curso de validação', description: 'Descrição pública', summary: entries[0].draft.summary,
          audience: entries[0].draft.audience, language: 'pt', modality: entries[0].draft.modality, totalHours: 12
        } } }) });
      if (url.pathname === '/api/v1/admin/catalog-entries/CAT-QA' && request.method() === 'PATCH') {
        const payload = JSON.parse(request.postData());
        assert.equal(payload.expectedUpdatedAt, entries[0].updatedAt);
        actions.push({ method: request.method(), payload });
        entries[0].slug = payload.slug;
        entries[0].draft = { ...entries[0].draft, summary: payload.summary, audience: payload.audience,
          language: payload.language, modality: payload.modality };
        entries[0].updatedAt = `2026-01-01T10:0${actions.length}:00Z`;
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ success: true, data: { entry: entries[0] } }) });
      }
      if (url.pathname === '/api/v1/admin/catalog-entries/CAT-QA/transitions') {
        const payload = JSON.parse(request.postData());
        actions.push({ method: request.method(), payload });
        assert.equal(payload.expectedUpdatedAt, entries[0].updatedAt);
        entries[0].status = { SUBMIT: 'IN_REVIEW', PUBLISH: 'PUBLISHED', WITHDRAW: 'WITHDRAWN', REOPEN: 'DRAFT' }[payload.action];
        entries[0].updatedAt = `2026-01-01T10:0${actions.length}:00Z`;
        if (payload.action === 'PUBLISH') entries[0].publicationNumber += 1;
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ success: true, data: { entry: entries[0] } }) });
      }
      const file = path.join(root, 'public', url.pathname === '/' ? 'admin.html' : url.pathname.slice(1));
      try {
        let body = await fs.readFile(file, 'utf8');
        if (url.pathname === '/admin.js') body += `\nwindow.__qaM5 = async () => {
          sessionStorage.setItem('courseAdminToken', 'qa');
          state.admin = { adminId: 'ADMIN-QA', fullName: 'Admin QA', role: 'OWNER' };
          renderAdminShell(); clearInterval(adminPresencePollId);
          location.hash = '#/editorial'; await loadEditorialManagement();
        };
        window.__qaStatistics = (data) => { state.statistics = data; renderPlatformStatistics(); };`;
        const contentType = file.endsWith('.html') ? 'text/html' : file.endsWith('.css') ? 'text/css' : 'application/javascript';
        return route.fulfill({ contentType, body });
      } catch {
        return route.fulfill({ status: 404, body: '' });
      }
    });
    await page.goto(`${base}/admin.html`);
    await page.waitForFunction(() => Boolean(window.__qaM5));
    await page.evaluate(() => window.__qaM5());
    await page.getByRole('heading', { name: 'Publicação editorial' }).waitFor();
    await page.getByRole('button', { name: 'Nova entrada' }).click();
    const form = page.locator('#editorialEntryForm');
    await form.locator('select[name="courseId"]').selectOption('COURSE-QA');
    await form.locator('select[name="courseVersionId"]').selectOption('VERSION-QA');
    await form.locator('select[name="area"]').selectOption('Tecnologia');
    await form.locator('select[name="accessType"]').selectOption('FREE');
    await form.getByLabel('Slug público').fill('curso-validacao');
    await form.getByLabel('Resumo').fill('Resumo público aprovado');
    await form.getByRole('button', { name: 'Criar rascunho' }).click();
    await page.getByText('Rascunho criado.').waitFor();
    assert.equal(entries[0].status, 'DRAFT');
    await page.getByRole('button', { name: 'Submeter' }).click();
    await page.getByText('Entrada submetida para revisão.').waitFor();
    await page.getByRole('button', { name: 'Pré-visualizar' }).click();
    const preview = page.getByRole('dialog', { name: 'Curso de validação' });
    await preview.getByText('Resumo público aprovado').waitFor();
    await preview.getByRole('button', { name: 'Publicar entrada' }).click();
    await page.getByText('Entrada publicada.').waitFor();
    assert.equal(entries[0].status, 'PUBLISHED');
    await page.setViewportSize({ width: 390, height: 844 });
    const mobile = await page.evaluate(() => ({ document: document.documentElement.scrollWidth,
      viewport: window.innerWidth, table: document.querySelector('.editorial-panel .table-scroll').scrollWidth }));
    assert.ok(mobile.document <= mobile.viewport, JSON.stringify(mobile));
    await page.getByRole('button', { name: 'Retirar' }).click();
    await page.getByText('Entrada retirada do catálogo público.').waitFor();
    assert.equal(entries[0].status, 'WITHDRAWN');
    await page.getByRole('button', { name: 'Reabrir rascunho' }).click();
    await page.getByText('Entrada reaberta como rascunho.').waitFor();
    await page.getByRole('button', { name: 'Editar' }).click();
    const revision = page.locator('#editorialEntryForm');
    await revision.getByLabel('Slug público').fill('curso-atualizado');
    await revision.locator('select[name="area"]').selectOption('Gestão');
    await revision.locator('select[name="accessType"]').selectOption('PAID');
    await revision.getByRole('button', { name: 'Guardar rascunho' }).click();
    await page.getByText('Rascunho atualizado.').waitFor();
    assert.equal(entries[0].slug, 'curso-atualizado');
    assert.deepEqual(actions.filter(item => item.payload.action).map(item => item.payload.action), ['SUBMIT', 'PUBLISH', 'WITHDRAW', 'REOPEN']);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() => window.__qaStatistics({
      summary: { activeStudents: 27, onlineStudents: 4, activeCourses: 2, enrollments: 31, pendingReviews: 8, issuedCertificates: 12 },
      engagement: { active30Days: 23, messages7Days: 15 },
      operations: { failedDeliveries: 2, pendingCertificates: 3, openChatReports: 1, expiredAttempts: 0, inactiveStudents: 4 },
      performance: {}, courses: [], activity: []
    }));
    assert.ok(await page.locator('.admin-command-layout').isVisible());
    assert.equal(await page.locator('.admin-command-layout .admin-review-focus > strong').innerText(), '8');
    assert.equal(await page.locator('.admin-command-layout a[href="#/pending"]').count(), 1);
    const sectionGap = await page.evaluate(() => document.querySelector('.platform-stat-grid').getBoundingClientRect().top
      - document.querySelector('.admin-command-layout').getBoundingClientRect().bottom);
    assert.ok(sectionGap >= 16 && sectionGap <= 32, `Espaçamento inconsistente: ${sectionGap}px`);
    if (process.env.WORKSPACE_SCREENSHOTS) {
      const output = path.join(root, 'tmp', 'ui', 'workspace-redesign');
      await fs.mkdir(output, { recursive: true });
      await page.screenshot({ path: path.join(output, 'admin-1440.png') });
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.querySelector('.admin-sidebar')?.getBoundingClientRect().right <= 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.ok(await page.locator('.admin-sidebar').evaluate(element => {
      const box = element.getBoundingClientRect();
      return box.width > 0 && box.right <= 0;
    }));
    if (process.env.WORKSPACE_SCREENSHOTS) await page.screenshot({ path: path.join(root, 'tmp', 'ui', 'workspace-redesign', 'admin-390.png') });
    for (const width of [320, 768, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Deslocamento horizontal a ${width}px`);
    }
    assert.deepEqual(errors, []);
    console.log('M5 editorial browser QA: desktop, mobile, publicação, retirada e revisão aprovados.');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
