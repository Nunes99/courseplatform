const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.resolve(__dirname, '..');
const base = process.env.PREVIEW_URL || 'http://127.0.0.1:8765';
const baseOrigin = new URL(base).origin;
const publicRoot = path.join(root, 'public');

const CONTENT_TYPES = {
  '.css': 'text/css',
  '.html': 'text/html',
  '.ico': 'image/x-icon',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
};

function json(body, status = 200) {
  return {
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  };
}

function studentHome() {
  const student = {
    studentId: 'STU-QA',
    fullName: 'Synthetic Student',
    email: 'synthetic@example.test',
  };
  const course = {
    courseId: 'COURSE-EAPI-001',
    courseCode: 'QA-001',
    title: 'Curso de validação',
    description: 'Curso sintético para validar o dashboard.',
    totalHours: 12,
    status: 'ACTIVE',
  };
  const enrollment = {
    enrollmentId: 'ENR-QA',
    courseId: course.courseId,
    status: 'ACTIVE',
    progressPercent: 0,
  };
  const offering = {
    offeringId: 'OFF-QA',
    offeringCode: 'QA-2026',
    name: 'Edição encerrada',
    endDate: '2020-01-31',
    calendar: [],
  };
  const group = {
    groupId: 'GRP-QA',
    groupCode: 'QA-GROUP',
    name: 'Grupo encerrado',
    endDate: '2020-01-31',
  };
  return {
    student,
    courses: [{ course, enrollment, offering, group, lessons: [] }],
    selectedCourseId: course.courseId,
    selectedEnrollmentId: enrollment.enrollmentId,
    dashboard: { student, course, enrollment, offering, group, lessons: [] },
    mediaConfig: { logoUrl: '', videos: [] },
  };
}

async function configurePage(page) {
  const failures = [];
  page.on('pageerror', (error) => failures.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const locationUrl = message.location().url || '';
    const external = locationUrl && new URL(locationUrl).origin !== baseOrigin;
    const expectedFallback = locationUrl && [
      '/api/v1/auth/students/sessions',
      '/api/v1/students/me/home',
      '/favicon.ico',
    ].includes(new URL(locationUrl).pathname);
    if (!external && !expectedFallback) failures.push(`console: ${message.text()}`);
  });
  await page.addInitScript(({ origin }) => {
    window.COURSE_PLATFORM_API_URL = `${origin}/api/index`;
  }, { origin: base });
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== baseOrigin) return route.abort('blockedbyclient');

    if (url.pathname === '/api/v1/students/me/home') {
      return route.fulfill(json({
        success: false,
        error: { code: 'NOT_FOUND', message: 'Rota indisponível.' },
      }, 404));
    }
    if (/^\/api\/v1\/catalog\/courses\/[^/]+\/media$/.test(url.pathname)) {
      return route.fulfill(json({ success: true, data: { mediaConfig: { logoUrl: '', videos: [] } } }));
    }
    if (url.pathname === '/api/index') {
      const payload = request.method() === 'POST'
        ? (request.postDataJSON() || {})
        : { action: url.searchParams.get('action') || '' };
      const dataByAction = {
        login: { sessionToken: 'synthetic-session', student: studentHome().student },
        getStudentHome: studentHome(),
        getMyNotifications: { items: [], unreadCount: 0, total: 0 },
        getPushConfiguration: { pushConfiguration: {}, subscriptionCount: 0 },
        updateStudentPresence: { updated: true },
        getChatUnreadCount: { unreadCount: 0 },
        publicMediaConfig: { mediaConfig: { logoUrl: '', videos: [] } },
      };
      return route.fulfill(json({ success: true, data: dataByAction[payload.action] || {} }));
    }

    const pathname = decodeURIComponent(url.pathname === '/' ? '/entrar.html' : url.pathname);
    const localPath = path.resolve(publicRoot, `.${pathname}`);
    if (!localPath.startsWith(`${publicRoot}${path.sep}`)) {
      return route.fulfill({ status: 404, body: 'Not found' });
    }
    try {
      return route.fulfill({
        contentType: CONTENT_TYPES[path.extname(localPath).toLowerCase()] || 'application/octet-stream',
        body: await fs.readFile(localPath),
      });
    } catch (error) {
      if (error.code === 'ENOENT') return route.fulfill({ status: 404, body: 'Not found' });
      throw error;
    }
  });
  return failures;
}

async function validateViewport(browser, viewport) {
  const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
  const page = await context.newPage();
  const failures = await configurePage(page);
  await page.goto(`${base}/entrar.html`, { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Email').fill('synthetic@example.test');
  await page.getByLabel('Palavra-passe', { exact: true }).fill('synthetic-password');
  await page.getByRole('button', { name: 'Entrar e continuar' }).click();
  try {
    await page.getByRole('heading', { name: 'Curso de validação', exact: true }).waitFor({ timeout: 10000 });
  } catch (error) {
    const bodyText = await page.locator('body').innerText();
    throw new Error(`${error.message}\nEstado da página:\n${bodyText}\nErros:\n${failures.join('\n')}`);
  }
  await page.getByText('QA-001 · 12 horas', { exact: true }).waitFor();
  await page.locator('.student-learning-workspace .student-next-lesson').waitFor();
  assert.equal(await page.getByRole('progressbar', { name: 'Progresso do curso' }).getAttribute('aria-valuenow'), '0');
  await page.getByText('Sem prazo futuro', { exact: true }).waitFor();
  await page.waitForFunction(() => document.activeElement?.matches('.student-topbar h1'));
  assert.equal(await page.locator('.student-nav a[href="#/"]').getAttribute('aria-current'), 'page');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), true);
  if (process.env.WORKSPACE_SCREENSHOTS) {
    const output = path.join(root, 'tmp', 'ui', 'workspace-redesign');
    await fs.mkdir(output, { recursive: true });
    await page.screenshot({ path: path.join(output, `student-${viewport.width}.png`) });
  }
  if (viewport.width <= 1024) {
    const menuButton = page.getByRole('button', { name: 'Abrir menu' });
    await menuButton.focus();
    await menuButton.press('Enter');
    assert.equal(await menuButton.getAttribute('aria-expanded'), 'true');
  }
  assert.equal(failures.length, 0, failures.join('\n'));
  await context.close();
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  });
  try {
    await validateViewport(browser, { width: 320, height: 720 });
    await validateViewport(browser, { width: 768, height: 900 });
    await validateViewport(browser, { width: 1024, height: 900 });
    await validateViewport(browser, { width: 1440, height: 900 });
    await validateViewport(browser, { width: 390, height: 844 });
  } finally {
    await browser.close();
  }
  process.stdout.write('Dashboard validado em desktop/mobile, sem prazo expirado, overflow ou erros de consola.\n');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
