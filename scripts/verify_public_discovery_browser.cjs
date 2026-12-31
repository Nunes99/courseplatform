// Cenários da jornada de descoberta: filtros ativos, ordenação, paginação, menu e regresso.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.resolve(__dirname, '..');
const base = 'http://127.0.0.1:8782';
const shots = process.env.DISCOVERY_SCREENSHOT_DIR;
const course = (index, extra = {}) => ({ organizationSlug: 'escola-a', organizationName: 'Escola Técnica A',
  slug: `curso-${index}`, title: `Curso ${index}`, summary: 'Formação técnica aplicada ao trabalho em equipa.',
  modality: index % 2 ? 'Online' : 'Presencial', language: 'pt', totalHours: 12 * index, ...extra });
const longCourse = course(3, { title: 'Gestão de operações logísticas internacionais e planeamento de transportes multimodais',
  organizationName: 'Instituto Superior de Formação Profissional e Desenvolvimento Tecnológico', summary: '', totalHours: 0 });

async function serve(page, api) {
  await page.context().route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== base) return route.fulfill({ status: 200, body: '' });
    if (url.pathname.startsWith('/api/')) {
      const { status = 200, data, code } = api(url);
      return route.fulfill({ status, contentType: 'application/json',
        body: JSON.stringify(status === 200 ? { success: true, data } : { success: false, error: { code } }) });
    }
    const file = url.pathname === '/explorar' ? 'explorar.html' : url.pathname === '/instituicoes' ? 'instituicoes.html'
      : /^\/instituicoes\/[^/]+\/cursos\//.test(url.pathname) ? 'curso-publico.html'
        : url.pathname.startsWith('/instituicoes/') ? 'instituicao.html' : url.pathname.slice(1);
    try {
      return route.fulfill({ body: await fs.readFile(path.join(root, 'public', file)),
        contentType: file.endsWith('.html') ? 'text/html' : file.endsWith('.css') ? 'text/css' : 'application/javascript' });
    } catch { return route.fulfill({ status: 404, body: '' }); }
  });
}

async function main() {
  if (shots) await fs.mkdir(shots, { recursive: true });
  const browser = await chromium.launch({ headless: true,
    executablePath: process.env.CHROME_PATH || undefined });
  try {
    for (const width of [320, 1440]) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, locale: 'pt-PT', reducedMotion: 'reduce' });
      const mobile = width <= 760;
      const errors = [];
      const requests = [];
      let website = 'https://escola-a.example.test/cursos';
      let failCourse = 0;
      page.on('pageerror', error => errors.push(error.message));
      await serve(page, url => {
        requests.push(url);
        const cursor = url.searchParams.get('cursor');
        if (url.pathname === '/api/v1/catalog/entries') {
          if (cursor === 'expirado') return { status: 400, code: 'CATALOG_CURSOR_INVALID' };
          if (cursor === 'vazio') return { data: { entries: [], nextCursor: null } };
          if (url.searchParams.get('modality')) return { data: { entries: [course(1, { modality: 'Presencial' })], nextCursor: null } };
          if (url.searchParams.get('q') === 'unico') return { data: { entries: [longCourse], nextCursor: null } };
          const number = { c2: 2, c3: 3 }[cursor] || 1;
          return { data: { entries: [course(number), course(number + 1)], nextCursor: number < 3 ? `c${number + 1}` : null } };
        }
        if (url.pathname === '/api/v1/catalog/institutions') {
          if (cursor) return { data: { institutions: [], nextCursor: null } };
          return { data: { nextCursor: null, institutions: [{ slug: 'escola-a', displayName: 'Escola Técnica A',
            headline: 'Formação para o trabalho', courseCount: 4, logoUrl: '' }] } };
        }
        if (url.pathname.endsWith('/entries') && cursor) return { data: { entries: [], nextCursor: null } };
        if (url.pathname.endsWith('/entries')) return { data: { entries: [course(1), course(2)], nextCursor: null } };
        if (url.pathname.includes('/entries/')) {
          if (failCourse) return { status: failCourse, code: 'CATALOG_ENTRY_NOT_FOUND' };
          return { data: { entry: course(1, { description: 'Programa do curso.', audience: 'Profissionais.' }) } };
        }
        return { data: { institution: { slug: 'escola-a', displayName: 'Escola Técnica A', headline: 'Formação para o trabalho',
          description: 'Ensino aplicado.', websiteUrl: website, logoUrl: '' } } };
      });
      const params = () => new URL(page.url()).searchParams;
      const noOverflow = async name => assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${name} a ${width}px`);
      const shot = async name => { if (shots) await page.screenshot({ path: path.join(shots, `${name}-${width}.png`), fullPage: true }); };

      // Filtros ativos legíveis, removíveis um a um e refletidos na URL.
      await page.goto(`${base}/explorar?q=equipa&language=pt&minHours=5`);
      await page.getByRole('heading', { name: 'Resultados para “equipa”' }).waitFor();
      await page.getByRole('heading', { name: 'Curso 1' }).waitFor();
      await shot('catalogo');
      await noOverflow('Catálogo');
      assert.equal(await page.getByRole('link', { name: 'Remover Idioma: Português' }).count(), 1);
      if (mobile) assert.equal(await page.getByRole('button', { name: 'Filtros (2)' }).count(), 1);
      assert.equal(new URL(await page.locator('#institutionsTab').getAttribute('href'), base).searchParams.get('q'), 'equipa');
      await page.getByRole('link', { name: 'Remover Idioma: Português' }).click();
      await page.waitForURL(url => !url.searchParams.has('language'));
      assert.equal(params().get('q'), 'equipa');
      assert.equal(params().get('minHours'), '5');

      // Ordenar conserva os filtros.
      await page.getByLabel('Ordenar por').selectOption('name');
      await page.waitForURL(url => url.searchParams.get('sort') === 'name');
      assert.equal(params().get('minHours'), '5');
      await page.getByRole('heading', { name: 'Curso 1' }).waitFor();
      assert.equal(requests.at(-1).searchParams.get('sort'), 'name');

      // Avançar, recuar e manter os critérios.
      for (const number of [2, 3]) {
        await page.getByRole('link', { name: 'Página seguinte' }).click();
        await page.getByText(`Página ${number}`, { exact: true }).waitFor();
      }
      assert.equal(await page.getByRole('link', { name: 'Página seguinte' }).count(), 0);
      await page.getByRole('link', { name: 'Página anterior' }).click();
      await page.getByText('Página 2', { exact: true }).waitFor();
      assert.equal(requests.at(-1).searchParams.get('cursor'), 'c2');
      assert.equal(params().get('q'), 'equipa');

      // Abrir o detalhe e regressar à mesma página de resultados.
      const listing = new URL(page.url());
      await page.getByRole('link', { name: 'Ver curso' }).first().click();
      await page.getByRole('heading', { level: 1, name: 'Curso 1' }).waitFor();
      await page.getByRole('link', { name: 'Ir ao site da instituição' }).waitFor();
      assert.equal(await page.getByRole('link', { name: 'Ir ao site da instituição' }).getAttribute('href'), website);
      await shot('curso');
      await noOverflow('Curso');
      await page.getByRole('link', { name: 'Voltar aos resultados' }).click();
      await page.waitForURL(url => url.pathname === '/explorar');
      assert.equal(new URL(page.url()).search, listing.search);

      // Num separador novo não há histórico: o regresso segue o endereço guardado.
      const [tab] = await Promise.all([page.waitForEvent('popup'),
        page.evaluate(() => { window.open('/instituicoes/escola-a/cursos/curso-1'); })]);
      await tab.getByRole('heading', { level: 1, name: 'Curso 1' }).waitFor();
      await tab.getByRole('link', { name: 'Voltar aos resultados' }).click();
      await tab.waitForURL(url => url.pathname === '/explorar' && url.search === listing.search);
      await tab.close();

      // Uma página que ficou vazia ou um número absurdo no endereço têm saída.
      for (const address of ['/explorar', '/instituicoes', '/instituicoes/escola-a']) {
        await page.goto(`${base}${address}?cursor=vazio`);
        await page.getByRole('link', { name: 'Voltar à primeira página' }).waitFor();
      }
      await page.goto(`${base}/explorar?cursor=c2&page=4000000000`);
      await page.getByText('Página 2', { exact: true }).waitFor();

      // Filtrar por modalidade não apaga as sugestões já vistas.
      const suggestions = () => page.locator('#modalityOptions option').evaluateAll(items => items.map(item => item.value));
      const seen = await suggestions();
      await page.goto(`${base}/explorar?modality=Presencial`);
      await page.getByRole('heading', { name: 'Curso 1' }).waitFor();
      assert.ok(seen.length);
      assert.deepEqual(await suggestions(), [...new Set([...seen, 'Presencial'])]);

      // Horas incoerentes: erro junto ao campo, sem perder o que foi escrito.
      await page.goto(`${base}/explorar`);
      await page.getByRole('heading', { name: 'Curso 1' }).waitFor();
      if (mobile) await page.getByRole('button', { name: 'Mostrar filtros' }).click();
      await page.getByLabel('Horas mínimas').fill('20');
      await page.getByLabel('Horas máximas').fill('10');
      const before = requests.length;
      await page.getByRole('button', { name: 'Aplicar filtros' }).click();
      await page.getByText('As horas mínimas não podem ser superiores às máximas.').waitFor();
      assert.equal(requests.length, before);
      assert.equal(await page.getByLabel('Horas mínimas').inputValue(), '20');
      assert.equal(await page.evaluate(() => document.activeElement.id), 'minHours');

      // Página expirada, conteúdo longo e dados em falta.
      await page.goto(`${base}/explorar?cursor=expirado&page=4`);
      await page.getByRole('link', { name: 'Voltar à primeira página' }).waitFor();
      await page.goto(`${base}/explorar?q=unico`);
      await page.getByRole('heading', { name: /Gestão de operações/ }).waitFor();
      assert.equal(await page.getByText('Carga horária', { exact: true }).count(), 0);
      assert.equal(await page.locator('#resultCount').textContent(), '1 curso');
      await noOverflow('Conteúdo longo');

      // Menu do telemóvel: teclado, Escape e regresso do foco.
      if (mobile) {
        const toggle = page.locator('#menuToggle');
        assert.equal(await page.locator('#siteMenu').isVisible(), false);
        await toggle.focus();
        await page.keyboard.press('Enter');
        assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
        await shot('menu');
        await page.keyboard.press('Tab');
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('#siteMenu').isVisible(), false);
        assert.equal(await page.evaluate(() => document.activeElement.id), 'menuToggle');
        await toggle.click();
      }
      await page.locator('#siteMenu').getByRole('link', { name: 'Instituições' }).click();
      await page.getByRole('heading', { name: 'Escola Técnica A' }).waitFor();
      await shot('instituicoes');
      await noOverflow('Instituições');
      await page.getByRole('link', { name: 'Conhecer a instituição' }).click();
      await page.getByRole('heading', { level: 1, name: 'Escola Técnica A' }).waitFor();
      await page.getByRole('heading', { name: 'Curso 1' }).waitFor();
      await shot('perfil');
      await noOverflow('Perfil');
      await page.getByLabel('Pesquisar nos cursos desta instituição').fill('equipa');
      await page.locator('#institutionCourseSearch button').click();
      await page.waitForURL(url => url.searchParams.get('q') === 'equipa');
      await page.getByRole('heading', { name: 'Curso 1' }).waitFor();
      assert.equal(requests.at(-1).pathname, '/api/v1/catalog/institutions/escola-a/entries');
      assert.equal(requests.at(-1).searchParams.get('q'), 'equipa');
      assert.equal(await page.getByRole('link', { name: 'Voltar às instituições' }).count(), 1);

      // Sem site publicado, o próximo passo é o perfil; curso retirado e falha de rede têm saída.
      website = '';
      await page.goto(`${base}/instituicoes/escola-a/cursos/curso-1`);
      await page.getByRole('heading', { level: 1, name: 'Curso 1' }).waitFor();
      assert.equal(await page.locator('#courseWebsite').isVisible(), false);
      assert.equal(await page.getByRole('link', { name: 'Conhecer a instituição' }).getAttribute('href'), '/instituicoes/escola-a');
      failCourse = 404;
      await page.reload();
      await page.getByText('Este curso não está disponível no catálogo público.').waitFor();
      failCourse = 503;
      await page.reload();
      await page.getByRole('button', { name: 'Tentar novamente' }).waitFor();
      failCourse = 0;
      await page.getByRole('button', { name: 'Tentar novamente' }).click();
      await page.getByRole('heading', { level: 1, name: 'Curso 1' }).waitFor();
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log('Descoberta pública: filtros, ordenação, paginação, regresso, menu e estados aprovados.');
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
