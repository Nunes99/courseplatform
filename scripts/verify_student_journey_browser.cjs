// Jornada do estudante com dados simulados: painel, aulas, aula, submissões, notas e certificados.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const publicRoot = path.resolve(__dirname, '..', 'public');
const base = 'http://127.0.0.1:8783';
const shots = process.env.STUDENT_SCREENSHOT_DIR;
const types = { '.css': 'text/css', '.html': 'text/html', '.js': 'application/javascript', '.svg': 'image/svg+xml', '.png': 'image/png' };
const inDays = days => new Date(Date.now() + days * 86400000).toISOString();
const endOfToday = new Date(new Date().setHours(23, 59, 59, 0)).toISOString();

const lesson = (number, title, extra = {}) => ({ lessonId: `L${number}`, lessonNumber: number, title,
  prerequisiteLessonId: number > 1 ? `L${number - 1}` : '', summary: 'Conceitos essenciais e exercício aplicado.', theoryMinutes: 30, exerciseMinutes: 40, individualMinutes: 20,
  submissionDurationMinutes: 90, attemptLimit: 1, ...extra });
const lessons = [
  { lesson: lesson(1, 'Introdução à logística'), progress: { status: 'APPROVED', contentAccessStatus: 'AVAILABLE', evaluationStatus: 'APPROVED', score: 88 },
    activeAttempt: { attemptId: 'A1', status: 'APPROVED', reviewComments: 'Bom trabalho.', reviewedAt: inDays(-3) } },
  { lesson: lesson(2, 'Planeamento de transportes'), progress: { status: 'AVAILABLE', contentAccessStatus: 'AVAILABLE', evaluationStatus: 'NOT_STARTED', score: null }, activeAttempt: null },
  { lesson: lesson(3, 'Custos e prazos'), progress: { status: 'CORRECTION_REQUIRED', contentAccessStatus: 'LOCKED', evaluationStatus: 'CORRECTION_REQUIRED', score: 40 },
    activeAttempt: { attemptId: 'A3', status: 'CORRECTION_REQUIRED', reviewComments: 'Reveja o cálculo do custo total.', reviewedAt: inDays(-1), score: 40 } },
  { lesson: lesson(4, 'Projeto final de operações internacionais'), progress: { status: 'LOCKED', contentAccessStatus: 'LOCKED', evaluationStatus: 'NOT_STARTED', score: null }, activeAttempt: null },
  // Em avaliação: depende do avaliador, mesmo que a nova tentativa já tenha sido autorizada antes.
  { lesson: lesson(5, 'Gestão de armazéns'), progress: { status: 'UNDER_REVIEW', contentAccessStatus: 'AVAILABLE', evaluationStatus: 'UNDER_REVIEW', score: null },
    activeAttempt: { attemptId: 'A5', status: 'UNDER_REVIEW', retryAuthorized: true } }
];
const organization = { displayName: 'Instituto Horizonte' };
const student = { studentId: 'S1', fullName: 'Ana Teste', email: 'ana@example.test', publicStudentId: 'EST-0001' };
const course = { courseId: 'C1', courseCode: 'LOG-01', title: 'Gestão de operações logísticas', description: 'Curso sintético.', totalHours: 24, status: 'ACTIVE' };
const enrollment = { enrollmentId: 'E1', courseId: 'C1', status: 'ACTIVE', progressPercent: 25 };
const offering = { offeringId: 'O1', name: 'Turma de janeiro', endDate: inDays(60), calendar: [
  { startAt: inDays(20), title: 'Entrega do projeto', eventType: 'DEADLINE' },
  { startAt: endOfToday, title: 'Sessão de dúvidas', eventType: 'SESSION' },
  { startAt: inDays(-2), title: 'Evento passado', eventType: 'CLASS' }] };
const home = { student, courses: [
  { course, enrollment, offering, group: null, lessonCount: 4 },
  { course: { ...course, courseId: 'C2', title: 'Inglês técnico' }, enrollment: { enrollmentId: 'E2', status: 'COMPLETED', progressPercent: 100 }, offering: {}, group: null, lessonCount: 6 }],
  selectedCourseId: 'C1', selectedEnrollmentId: 'E1',
  dashboard: { student, course, enrollment, offering, lessons }, mediaConfig: { logoUrl: '', videos: [] } };
const questions = [{ questionId: 'Q1', questionOrder: 1, questionType: 'TEXT', prompt: 'Explique o conceito de prazo de entrega.', points: 10, options: [] }];

async function open(browser, viewport, theme = 'light') {
  const context = await browser.newContext({ viewport, locale: 'pt-PT', serviceWorkers: 'block', reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors = [];
  const calls = [];
  const fail = new Set();
  let attempt = null;
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(([origin, value]) => {
    window.COURSE_PLATFORM_API_URL = `${origin}/api/index`;
    localStorage.setItem('lssTheme', value);
  }, [base, theme]);
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const send = (data, status = 200) => route.fulfill({ status, contentType: 'application/json',
      body: JSON.stringify(status === 200 ? { success: true, data } : { success: false, error: { code: 'NOT_FOUND', message: 'Indisponível.' } }) });
    if (url.origin !== base) return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>' });
    if (url.pathname.startsWith('/api/v1/')) return send(null, 404);
    if (url.pathname === '/api/index') {
      const payload = request.method() === 'POST' ? request.postDataJSON() || {} : Object.fromEntries(url.searchParams);
      calls.push(payload);
      if (fail.has(payload.action)) return send(null, 503);
      const current = lessons.find(item => item.lesson.lessonId === payload.lessonId) || lessons[1];
      const attemptData = id => ({ attempt: id === 'NEW' ? attempt : { ...lessons.find(item => item.activeAttempt?.attemptId === id)?.activeAttempt, attemptNumber: 1 },
        answers: [], files: [], questions, latestReview: null });
      const data = {
        publicMediaConfig: () => ({ mediaConfig: { logoUrl: '', videos: [] } }),
        updatePresence: () => ({}),
        saveAnswer: () => ({}),
        getChatRooms: () => ({ rooms: [] }),
        login: () => ({ sessionToken: 'qa', student, organization }),
        currentStudentSession: () => ({ student, organization }),
        getStudentHome: () => home,
        getMyNotifications: () => ({ items: [], unreadCount: 0, total: 0 }),
        getPushConfiguration: () => ({ pushConfiguration: {}, subscriptionCount: 0 }),
        getChatUnreadCount: () => ({ unreadCount: 0 }),
        getLesson: () => ({ ...current, content: [
          { contentId: 'T1', sectionType: 'TEORIA', title: 'Conceitos', bodyHtml: '<p>Texto da aula.</p>' },
          { contentId: 'T2', sectionType: 'EXEMPLO', title: 'Exemplo prático', bodyHtml: '<p>Outro texto.</p>' }], questions }),
        startAttempt: () => { attempt = { attemptId: 'NEW', attemptNumber: 1, status: 'IN_PROGRESS', deadlineAt: inDays(0.06), remainingSeconds: 5000, score: null }; return { attempt }; },
        getAttemptStatus: () => attemptData(payload.attemptId),
        getMyCertifications: () => ({ completed: false, settings: {}, certificates: [], requests: [] })
      }[payload.action];
      if (!data) { errors.push(`Ação sem simulação: ${payload.action}`); return send(null, 404); }
      return send(data());
    }
    const file = path.join(publicRoot, url.pathname === '/' ? 'index.html' : url.pathname);
    try { return route.fulfill({ contentType: types[path.extname(file)] || 'application/octet-stream', body: await fs.readFile(file) }); }
    catch { return route.fulfill({ status: 404, body: '' }); }
  });
  await page.goto(`${base}/`);
  await page.getByLabel('Email').fill(student.email);
  await page.getByLabel('Palavra-passe de acesso').fill('sintetica');
  await page.getByRole('button', { name: 'Entrar na plataforma' }).click();
  await page.getByRole('heading', { name: course.title }).waitFor();
  return { context, page, errors, calls, fail };
}
module.exports = { open, base, shots, chromium };

async function shot(page, name) {
  if (!shots) return;
  await fs.mkdir(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true });
}

async function journey(browser, width, theme) {
  const { context, page, errors, calls, fail } = await open(browser, { width, height: 900 }, theme);
  const go = hash => page.evaluate(value => { location.hash = value; }, hash);
  const noOverflow = async label => assert.ok(await page.evaluate(() => (
    document.documentElement.scrollWidth <= document.documentElement.clientWidth)), `${label} sem deslocamento horizontal a ${width}px`);
  const name = view => `${view}-${width}-${theme}`;

  // Visão geral: instituição, próxima ação, correções e agenda.
  await page.locator('.student-topbar', { hasText: 'Instituto Horizonte' }).waitFor();
  await page.getByRole('button', { name: 'Abrir aula' }).waitFor();
  const attention = page.getByRole('region', { name: 'Correções pedidas' });
  assert.match(await attention.innerText(), /Custos e prazos\s+Reveja o cálculo do custo total/);
  assert.deepEqual(await page.locator('.student-calendar-group h3').allInnerTexts(), ['Hoje', 'Mais tarde']);
  assert.equal(await page.getByText('Evento passado').count(), 0);
  assert.equal(await page.locator('.video-panel').count(), 0);
  assert.match(await page.locator('.student-priority-grid').innerText(), /Atividades por fazer\s+1 · 1 em avaliação/);
  await noOverflow('Painel');
  await shot(page, name('painel'));

  // Pesquisa na barra superior ou, no telemóvel, menu com foco e Escape.
  const search = page.getByRole('searchbox', { name: 'Pesquisar aulas do curso' });
  if (await search.isVisible()) {
    await search.fill('custos');
    await search.press('Enter');
    await page.getByText('1 de 5 aulas').waitFor();
    await page.getByRole('button', { name: 'Limpar pesquisa' }).click();
    await page.getByRole('heading', { name: 'Projeto final de operações internacionais' }).waitFor();
  }
  const menu = page.getByRole('button', { name: 'Abrir menu' });
  if (await menu.isVisible()) {
    await menu.click();
    await page.getByRole('button', { name: 'Mensagens' }).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.mobile-menu').isHidden(), true);
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Abrir menu');
  }

  await go('#/lessons');
  await page.getByText('Disponível depois da aprovação em «Custos e prazos».').waitFor();
  await noOverflow('Aulas');
  await shot(page, name('aulas'));

  await go('#/grades');
  await page.getByText('Reveja o cálculo do custo total.').first().waitFor();
  await go('#/certifications');
  await page.getByRole('heading', { name: 'Falta aprovação em 4 módulos' }).waitFor();
  await noOverflow('Certificados');
  await shot(page, name('certificados'));

  // Uma aula lenta não substitui a página aberta depois dela.
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/api/index**', async route => {
    if ((route.request().postData() || route.request().url()).includes('getLesson')) await held;
    return route.fallback();
  });
  const requested = page.waitForRequest(request => (request.postData() || request.url()).includes('getLesson'));
  await go('#/lesson/L2');
  await requested;
  await go('#/courses');
  await page.getByRole('heading', { name: 'Os seus cursos' }).waitFor();
  const answered = page.waitForResponse(response => (response.request().postData() || response.url()).includes('getLesson'));
  release();
  await answered;
  await page.waitForTimeout(200);
  assert.equal(await page.getByRole('heading', { name: 'Os seus cursos' }).count(), 1);

  // Aula: percurso, gravação falhada, aviso ao sair e recuperação.
  await go('#/lesson/L2');
  const steps = page.getByRole('navigation', { name: 'Outras aulas' });
  await steps.getByRole('link', { name: /Introdução à logística/ }).waitFor();
  assert.equal(await page.locator('main main').count(), 0);
  await noOverflow('Aula');
  await shot(page, name('aula'));
  await page.getByRole('button', { name: 'Iniciar exercícios' }).click();
  const answer = page.getByLabel('Resposta à questão 1');
  fail.add('saveAnswer');
  await answer.fill('Prazo acordado com o cliente.');
  await page.getByText('Não foi possível guardar.').waitFor();
  const dialogText = new Promise(resolve => page.once('dialog', async dialog => { resolve(dialog.message()); await dialog.dismiss(); }));
  await go('#/');
  assert.match(await dialogText, /não foram guardadas/);
  await page.waitForFunction(() => location.hash === '#/lesson/L2');
  assert.equal(await answer.inputValue(), 'Prazo acordado com o cliente.');
  fail.delete('saveAnswer');
  await go('#/');
  await page.getByRole('heading', { name: course.title }).waitFor();
  assert.equal(calls.filter(call => call.action === 'saveAnswer').at(-1).answerText, 'Prazo acordado com o cliente.');

  assert.deepEqual(errors, []);
  await context.close();
}

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
  try {
    await Promise.all([journey(browser, 1440, 'light'), journey(browser, 1440, 'dark'), journey(browser, 320, 'light')]);
    console.log('Jornada do estudante verificada a 320 e 1440 px, com dados simulados.');
  } finally {
    await browser.close();
  }
}

if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
