const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.resolve(__dirname, '..');
const base = 'http://127.0.0.1:8781';
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const shots = process.env.INSTITUTION_SCREENSHOT_DIR;

async function main() {
  if (shots) await fs.mkdir(shots, { recursive: true });
  const browser = await chromium.launch({ headless: true,
    executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  try {
    for (const width of [320, 768, 1440]) {
      const profile = { slug: 'escola-b', displayName: 'Escola B', headline: '', description: '',
        websiteUrl: '', listingStatus: 'HIDDEN', updatedAt: '1' };
      const page = await browser.newPage({ viewport: { width, height: 900 }, locale: 'pt-PT' });
      const errors = [];
      let failSave = false;
      page.on('pageerror', error => errors.push(error.message));
      page.on('dialog', dialog => dialog.accept());
      await page.addInitScript((origin) => {
        window.COURSE_PLATFORM_API_URL = `${origin}/api/index`;
        localStorage.setItem('lssLogoUrl', 'https://outra-instituicao.example.test/logo.png');
      }, base);
      await page.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());
        const json = (data, status = 200) => route.fulfill({ status, contentType: 'application/json',
          body: JSON.stringify(status === 200 ? { success: true, data } : { success: false, error: data }) });
        if (url.origin !== base) return route.fulfill({ status: 200,
          contentType: request.resourceType() === 'image' ? 'image/svg+xml' : 'text/css',
          body: request.resourceType() === 'image' ? '<svg xmlns="http://www.w3.org/2000/svg"/>' : '' });
        if (url.pathname === '/api/index') return json({ mediaConfig: { logoUrl: '', videos: [] }, rooms: [], unreadCount: 0 });
        if (url.pathname.endsWith('/logo')) return route.fulfill({ contentType: 'image/png', body: pixel });
        if (url.pathname === '/api/v1/catalog/institutions') {
          const query = url.searchParams.get('q') || '';
          if (query === 'erro') return json({ code: 'DATABASE_UNAVAILABLE', message: 'Erro' }, 503);
          return json({ nextCursor: query ? null : 'seguinte',
            institutions: query === 'nada' ? [] : [
              { slug: 'escola-a', displayName: 'Escola A', headline: 'Formação técnica', description: '', websiteUrl: '',
                logoUrl: '/api/v1/catalog/institutions/escola-a/logo', courseCount: 1 },
              { slug: 'escola-b', displayName: 'Escola <b>B</b>', headline: '', description: '', websiteUrl: '',
                logoUrl: '', courseCount: 0 }] });
        }
        if (url.pathname.startsWith('/api/v1/admin/institution-profile')) {
          if (request.method() !== 'GET') {
            const payload = JSON.parse(request.postData());
            if (failSave) return json({ code: 'INSTITUTION_PROFILE_CHANGED', message: 'O perfil mudou.' }, 409);
            assert.equal(payload.expectedUpdatedAt, profile.updatedAt);
            if (payload.action) profile.listingStatus = payload.action === 'PUBLISH' ? 'PUBLISHED' : 'HIDDEN';
            else for (const key of ['headline', 'description', 'websiteUrl']) profile[key] = payload[key];
            profile.updatedAt = String(Number(profile.updatedAt) + 1);
          }
          return json({ profile });
        }
        const file = path.join(root, 'public', url.pathname === '/admin' ? 'admin.html'
          : url.pathname === '/instituicoes' ? 'instituicoes.html' : url.pathname.slice(1));
        try {
          let body = await fs.readFile(file, 'utf8');
          if (url.pathname === '/admin.js') body += `\nwindow.__qa = async () => {
            sessionStorage.setItem('courseAdminToken', 'qa');
            sessionStorage.setItem('courseAdminOrganizationId', 'ORG-B');
            state.admin = { adminId: 'ADMIN-QA', fullName: 'Admin QA', role: 'OWNER' };
            renderAdminShell(); clearInterval(adminPresencePollId);
            location.hash = '#/brand'; await renderBrandSettings();
          };`;
          return route.fulfill({ body, contentType: file.endsWith('.html') ? 'text/html'
            : file.endsWith('.css') ? 'text/css' : 'application/javascript' });
        } catch { return route.fulfill({ status: 404, body: '' }); }
      });
      const noOverflow = async (name) => assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${name} a ${width}px`);

      await page.goto(`${base}/instituicoes`);
      await page.getByRole('heading', { name: 'Escola A' }).waitFor();
      assert.equal(await page.getByRole('link', { name: 'Escola A' }).getAttribute('href'), '/instituicoes/escola-a');
      assert.equal(await page.getByText('Escola <b>B</b>').count(), 1);
      assert.equal(await page.getByText('1 curso publicado', { exact: true }).count(), 1);
      assert.equal(await page.getByText('Ainda sem cursos publicados').count(), 1);
      assert.equal(await page.getByRole('link', { name: 'Página seguinte' }).count(), 1);
      await noOverflow('Lista');
      if (shots) await page.screenshot({ path: path.join(shots, `lista-${width}.png`), fullPage: true });
      await page.getByLabel('Procurar instituição').fill('nada');
      await page.getByRole('button', { name: 'Pesquisar' }).click();
      await page.getByText('Nenhuma instituição corresponde a esta pesquisa.').waitFor();
      await page.getByLabel('Procurar instituição').fill('erro');
      await page.getByRole('button', { name: 'Pesquisar' }).click();
      await page.getByRole('button', { name: 'Tentar novamente' }).waitFor();

      await page.goto(`${base}/admin`);
      await page.waitForFunction(() => window.__qa);
      await page.evaluate(() => window.__qa());
      await page.getByText('Não publicado', { exact: true }).waitFor();
      assert.equal(await page.locator('img[src*="outra-instituicao"]').count(), 0, 'Logótipo de outra instituição');
      await page.getByLabel('Descrição').fill('Texto por guardar');
      failSave = true;
      await page.getByRole('button', { name: 'Guardar perfil' }).click();
      await page.getByText('O perfil mudou.').waitFor();
      assert.equal(await page.getByLabel('Descrição').inputValue(), 'Texto por guardar');
      failSave = false;
      await page.getByLabel('Frase de apresentação').fill('Aprender a fazer');
      await page.getByLabel('Sítio da instituição').fill('https://escola-b.example.test');
      await page.getByRole('button', { name: 'Guardar e publicar' }).click();
      await page.getByText('Publicado', { exact: true }).waitFor();
      assert.equal(profile.headline, 'Aprender a fazer');
      assert.equal(await page.getByRole('link', { name: 'Ver perfil público' }).getAttribute('href'), '/instituicoes/escola-b');
      await noOverflow('Perfil');
      if (shots) await page.screenshot({ path: path.join(shots, `perfil-${width}.png`), fullPage: true });
      await page.getByLabel('Descrição').fill('Ainda por guardar');
      await page.getByRole('button', { name: 'Retirar da lista pública' }).click();
      await page.getByText('Não publicado', { exact: true }).waitFor();
      assert.equal(profile.listingStatus, 'HIDDEN');
      assert.equal(profile.description, 'Texto por guardar');
      assert.equal(await page.getByLabel('Descrição').inputValue(), 'Ainda por guardar');
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log('Perfil institucional e lista pública: 320/768/1440 px aprovados.');
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
