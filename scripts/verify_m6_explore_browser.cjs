const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.resolve(__dirname, '..');
const base = 'http://127.0.0.1:8779';
const sample = { organizationSlug: 'instituicao-a', organizationName: 'Instituição A',
  slug: 'curso-a', title: 'Curso de Operações', summary: 'Formação técnica aplicada.',
  modality: 'Online', language: 'pt', totalHours: 12 };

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
        if (url.pathname === '/api/v1/catalog/entries') {
          if (url.searchParams.get('q') === 'erro') return route.fulfill({ status: 503,
            contentType: 'application/json', body: JSON.stringify({ success: false }) });
          const entries = url.searchParams.get('q') === 'sem-resultados' ? [] : [sample];
          return route.fulfill({ contentType: 'application/json', body: JSON.stringify({
            success: true, data: { entries, nextCursor: entries.length ? 'proxima-pagina' : null }
          }) });
        }
        if (url.pathname === '/api/v1/catalog/institutions/instituicao-a') {
          return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ success: true,
            data: { institution: { slug: 'instituicao-a', displayName: 'Instituição A',
              headline: 'Formação técnica', description: 'Ensino aplicado.', logoUrl: '', websiteUrl: '' } } }) });
        }
        if (url.pathname === '/api/v1/catalog/institutions/instituicao-a/entries') {
          return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ success: true,
            data: { entries: [sample], nextCursor: null } }) });
        }
        if (url.pathname === '/api/v1/catalog/institutions/instituicao-a/entries/curso-antigo') {
          return route.fulfill({ status: 308, headers: { Location: `${base}/api/v1/catalog/institutions/instituicao-a/entries/curso-a` } });
        }
        if (url.pathname === '/api/v1/catalog/institutions/instituicao-a/entries/curso-a') {
          return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ success: true,
            data: { entry: { ...sample, description: 'Conteúdo público.', audience: 'Profissionais.', privateEmail: 'segredo@example.test' } } }) });
        }
        const file = path.join(root, 'public', url.pathname === '/explorar' ? 'explorar.html'
          : /^\/instituicoes\/[^/]+\/cursos\//.test(url.pathname) ? 'curso-publico.html'
          : url.pathname.startsWith('/instituicoes/') ? 'instituicao.html' : url.pathname.slice(1));
        try {
          const body = await fs.readFile(file);
          const contentType = file.endsWith('.html') ? 'text/html' : file.endsWith('.css') ? 'text/css' : 'application/javascript';
          return route.fulfill({ contentType, body });
        } catch { return route.fulfill({ status: 404, body: '' }); }
      });
      await page.goto(`${base}/explorar`);
      await page.getByRole('heading', { name: 'Cursos para o seu próximo passo' }).waitFor();
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()),
        'Saltar para o conteúdo');
      await page.getByRole('heading', { name: 'Curso de Operações' }).waitFor();
      assert.equal(await page.locator('.explore-entry-main').count(), 1);
      assert.equal(await page.getByRole('link', { name: 'Ver curso' }).count(), 1);
      if (width <= 760) {
        const rowStyle = await page.locator('.explore-entry').evaluate(element => ({
          radius: getComputedStyle(element).borderTopLeftRadius,
          top: getComputedStyle(element).borderTopWidth,
        }));
        assert.deepEqual(rowStyle, { radius: '0px', top: '0px' });
        const [headLeft, titleLeft] = await page.evaluate(() => ['.explore-results-head', '#results-title']
          .map(selector => document.querySelector(selector).getBoundingClientRect().left));
        assert.equal(titleLeft, headLeft, 'Título dos resultados desalinhado no telemóvel');
      }
      assert.equal(await page.getByText('1 curso nesta página').count(), 1);
      assert.equal(await page.getByRole('link', { name: 'Página seguinte' }).count(), 1);
      if (width <= 760) {
        await page.getByRole('button', { name: 'Mostrar filtros' }).click();
        assert.equal(await page.getByRole('button', { name: 'Ocultar filtros' }).getAttribute('aria-expanded'), 'true');
      }
      assert.ok((await page.getByRole('button', { name: 'Aplicar filtros' }).boundingBox()).height >= 44);
      await page.locator('#language').focus();
      assert.equal(await page.locator('#language').evaluate(element => getComputedStyle(element).outlineStyle), 'solid',
        'Filtro sem contorno de foco');
      assert.equal(await page.evaluate(() => document.querySelector('#search').form?.id), 'exploreForm');
      assert.ok((await page.getByRole('button', { name: 'Pesquisar' }).boundingBox()).height >= 44);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      assert.equal(overflow, false, `Scroll horizontal a ${width}px`);
      await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
      assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()), '#071f31');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false,
        `Scroll horizontal em modo escuro a ${width}px`);
      await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
      if (width === 1440) {
        await page.evaluate(() => { document.documentElement.style.zoom = '2'; });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false,
          'Scroll horizontal com zoom a 200%');
        await page.evaluate(() => { document.documentElement.style.zoom = ''; });
      }
      if (process.env.M6_SCREENSHOT_DIR) {
        await fs.mkdir(process.env.M6_SCREENSHOT_DIR, { recursive: true });
        if (width <= 760) await page.getByRole('button', { name: 'Ocultar filtros' }).click();
        await page.screenshot({ path: path.join(process.env.M6_SCREENSHOT_DIR, `m6-public-results-${width}.png`), fullPage: true });
      }
      await page.getByLabel('Pesquise por curso, tema ou instituição').fill('operações');
      await page.getByRole('button', { name: 'Pesquisar' }).click();
      assert.equal(new URL(page.url()).searchParams.get('q'), 'operações');
      await page.getByRole('heading', { name: 'Curso de Operações' }).waitFor();
      await page.getByLabel('Pesquise por curso, tema ou instituição').fill('sem-resultados');
      if (width <= 760) await page.getByRole('button', { name: 'Mostrar filtros' }).click();
      await page.getByRole('button', { name: 'Aplicar filtros' }).click();
      await page.getByText('Não há cursos publicados para esta pesquisa.').waitFor();
      assert.equal(new URL(page.url()).searchParams.get('q'), 'sem-resultados');
      if (process.env.M6_SCREENSHOT_DIR) {
        await fs.mkdir(process.env.M6_SCREENSHOT_DIR, { recursive: true });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.screenshot({ path: path.join(process.env.M6_SCREENSHOT_DIR, `m6-public-after-${width}.png`), fullPage: true });
        await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
        await page.screenshot({ path: path.join(process.env.M6_SCREENSHOT_DIR, `m6-public-dark-${width}.png`), fullPage: true });
        await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
      }
      await page.getByLabel('Pesquise por curso, tema ou instituição').fill('erro');
      if (width <= 760) await page.getByRole('button', { name: 'Mostrar filtros' }).click();
      await page.getByRole('button', { name: 'Aplicar filtros' }).click();
      await page.getByRole('button', { name: 'Tentar novamente' }).waitFor();
      await page.goto(`${base}/instituicoes/instituicao-a`);
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()),
        'Saltar para o conteúdo');
      await page.getByRole('heading', { name: 'Instituição A' }).waitFor();
      await page.getByRole('heading', { name: 'Curso de Operações' }).waitFor();
      assert.equal(await page.locator('.institution-layout .institution-about').count(), 1);
      assert.equal(await page.getByText('Formação técnica', { exact: true }).count(), 1);
      if (process.env.M6_SCREENSHOT_DIR) {
        await page.screenshot({ path: path.join(process.env.M6_SCREENSHOT_DIR, `m6-institution-after-${width}.png`), fullPage: true });
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false,
        `Scroll horizontal no perfil a ${width}px`);
      if (width === 1440) {
        await page.evaluate(() => { document.documentElement.style.zoom = '2'; });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false,
          'Scroll horizontal no perfil com zoom a 200%');
      }
      await page.goto(`${base}/instituicoes/instituicao-a/cursos/curso-a`);
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()),
        'Saltar para o conteúdo');
      await page.getByRole('heading', { name: 'Curso de Operações' }).waitFor();
      assert.equal(await page.locator('.course-masthead .course-provider a').textContent(), 'Instituição A');
      assert.equal(await page.locator('.course-detail-layout .public-course-aside').count(), 1);
      if (process.env.M6_SCREENSHOT_DIR) {
        await page.screenshot({ path: path.join(process.env.M6_SCREENSHOT_DIR, `m6-course-after-${width}.png`), fullPage: true });
      }
      assert.equal(await page.getByText('segredo@example.test').count(), 0);
      const loginHref = await page.getByRole('link', { name: 'Entrar na plataforma' }).getAttribute('href');
      assert.equal(new URL(loginHref, base).searchParams.get('returnTo'), '/instituicoes/instituicao-a/cursos/curso-a');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false,
        `Scroll horizontal no curso a ${width}px`);
      if (width === 1440) {
        await page.evaluate(() => { document.documentElement.style.zoom = '2'; });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false,
          'Scroll horizontal no curso com zoom a 200%');
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log('M6 público: catálogo, instituição, curso e 320/768/1440 px aprovados.');
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
