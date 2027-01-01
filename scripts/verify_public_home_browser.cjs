const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.resolve(__dirname, '..');
const base = 'http://127.0.0.1:8782';
const entries = Array.from({ length: 6 }, (_, index) => ({
  organizationSlug: `instituicao-${index % 4 + 1}`,
  organizationName: `Instituição ${index % 4 + 1}`,
  slug: `curso-${index + 1}`,
  title: `Curso ${index + 1}`,
  summary: 'Formação técnica aplicada.',
  modality: 'Online',
  language: 'pt',
  totalHours: 20,
  area: 'Logística',
  accessType: 'FREE',
  nextOffering: { offeringId: `OFFER-${index + 1}`, startDate: '2027-01-15T00:00:00Z', seatsAvailable: 12 },
}));

async function main() {
  const browser = await chromium.launch({ headless: true,
    executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  try {
    for (const width of [320, 768, 1440]) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, locale: 'pt-PT' });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== base) return route.fulfill({ status: 200, body: '' });
        if (url.pathname === '/api/v1/catalog/entries') return route.fulfill({
          contentType: 'application/json', body: JSON.stringify({ success: true, data: { entries } }) });
        if (url.pathname === '/api/v1/catalog/areas') return route.fulfill({
          contentType: 'application/json', body: JSON.stringify({ success: true, data: { counts: { 'Logística': 6 } } }) });
        const file = path.join(root, 'public', url.pathname === '/' ? 'index.html'
          : url.pathname === '/entrar' ? 'entrar.html'
            : url.pathname === '/explorar' ? 'explorar.html' : url.pathname.slice(1));
        try {
          const body = await fs.readFile(file);
          const contentType = file.endsWith('.html') ? 'text/html'
            : file.endsWith('.css') ? 'text/css' : 'application/javascript';
          return route.fulfill({ contentType, body });
        } catch { return route.fulfill({ status: 404, body: '' }); }
      });
      await page.goto(base);
      await page.getByRole('heading', { name: 'Encontre o curso certo entre várias instituições' }).waitFor();
      await page.getByRole('heading', { name: 'Curso 1' }).waitFor();
      assert.equal(await page.locator('.home-course').count(), 6);
      assert.equal(await page.locator('.home-institution').count(), 4);
      assert.equal(await page.getByRole('banner').getByRole('link', { name: 'Entrar' }).getAttribute('href'), '/entrar');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false,
        `Scroll horizontal a ${width}px`);
      if (process.env.PUBLIC_SCREENSHOT_DIR) {
        await fs.mkdir(process.env.PUBLIC_SCREENSHOT_DIR, { recursive: true });
        await page.screenshot({ path: path.join(process.env.PUBLIC_SCREENSHOT_DIR, `home-${width}.png`), fullPage: true });
      }
      await page.getByLabel('O que quer aprender?').fill('Logística');
      await page.getByRole('button', { name: 'Pesquisar cursos' }).click();
      assert.equal(new URL(page.url()).searchParams.get('q'), 'Logística', page.url());
      await page.goto(`${base}/?returnTo=%2Finstituicoes%2Finstituicao-1%2Fcursos%2Fcurso-1`);
      await page.waitForURL(/\/entrar\?returnTo=/);
      await page.getByRole('heading', { name: 'Entrar na LMTWEB' }).waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false,
        `Scroll horizontal no login a ${width}px`);
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log('Inicial pública e acesso: 320/768/1440 px aprovados.');
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
