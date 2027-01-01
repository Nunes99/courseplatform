const themeButton = document.querySelector('#themeButton');
const courseList = document.querySelector('#featuredCourses');
const courseState = document.querySelector('#featuredState');
const institutionList = document.querySelector('#featuredInstitutions');
const institutionState = document.querySelector('#institutionState');
const featureButtons = [...document.querySelectorAll('[data-feature]')];
const monthField = document.querySelector('#heroDate');
const currentMonth = new Date().toISOString().slice(0, 7);
document.querySelector('#thisMonthLink').href = `/explorar?startMonth=${currentMonth}`;
for (let offset = 0; offset < 3; offset += 1) {
  const date = new Date();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + offset);
  const value = date.toISOString().slice(0, 7);
  const label = new Intl.DateTimeFormat('pt-PT', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date);
  monthField.add(new Option(label[0].toUpperCase() + label.slice(1), value));
}

function updateThemeLabel() {
  themeButton.setAttribute('aria-label', document.documentElement.dataset.theme === 'dark'
    ? 'Mudar para modo claro' : 'Mudar para modo escuro');
}

themeButton.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  localStorage.setItem('lssTheme', next);
  updateThemeLabel();
});
updateThemeLabel();

function linkFor(entry) {
  if (!entry.organizationSlug || !entry.slug) return '';
  return `/instituicoes/${encodeURIComponent(entry.organizationSlug)}/cursos/${encodeURIComponent(entry.slug)}`;
}

function institutionLink(entry) {
  return entry.organizationSlug ? `/instituicoes/${encodeURIComponent(entry.organizationSlug)}` : '';
}

function makeLink(href, label) {
  const link = document.createElement('a');
  link.href = href;
  link.textContent = label;
  return link;
}

function renderCourse(entry) {
  const card = document.createElement('article');
  card.className = 'home-course';
  const art = document.createElement('div');
  art.className = 'home-course-art';
  art.setAttribute('aria-hidden', 'true');
  if (entry.area) {
    const area = document.createElement('span');
    area.className = 'home-course-area';
    area.textContent = entry.area;
    art.append(area);
  }
  const body = document.createElement('div');
  body.className = 'home-course-body';
  const mark = document.createElement('span');
  mark.className = 'home-course-mark';
  mark.setAttribute('aria-hidden', 'true');
  mark.textContent = (entry.organizationName || 'I').slice(0, 1).toUpperCase();
  const institution = document.createElement('p');
  institution.className = 'home-course-institution';
  const organizationHref = institutionLink(entry);
  if (organizationHref) institution.append(makeLink(organizationHref, entry.organizationName || 'Instituição'));
  else institution.textContent = entry.organizationName || 'Instituição';
  const heading = document.createElement('h3');
  const courseHref = linkFor(entry);
  if (courseHref) heading.append(makeLink(courseHref, entry.title || 'Curso'));
  else heading.textContent = entry.title || 'Curso';
  const meta = document.createElement('p');
  meta.className = 'home-course-meta';
  meta.textContent = [entry.modality, Number(entry.totalHours) > 0 ? `${Number(entry.totalHours)} h` : '',
    entry.language === 'pt' ? 'Português' : entry.language?.toUpperCase()].filter(Boolean).join(' · ');
  const footer = document.createElement('div');
  footer.className = 'home-course-footer';
  const summary = document.createElement('span');
  const start = entry.nextOffering?.startDate;
  summary.textContent = start ? `Próxima turma · ${new Intl.DateTimeFormat('pt-PT', { day: 'numeric', month: 'short' }).format(new Date(start))}`
    : (entry.summary || 'Consulte os detalhes publicados.');
  footer.append(summary);
  if (courseHref) footer.append(makeLink(courseHref, 'Ver curso'));
  body.append(mark, institution, heading, meta, footer);
  card.append(art, body);
  return card;
}

function renderInstitution(entry) {
  const card = document.createElement('article');
  card.className = 'home-institution';
  const head = document.createElement('div');
  head.className = 'home-institution-head';
  const mark = document.createElement('span');
  mark.className = 'home-institution-mark';
  mark.setAttribute('aria-hidden', 'true');
  mark.textContent = (entry.organizationName || 'I').slice(0, 1).toUpperCase();
  const heading = document.createElement('h3');
  const href = institutionLink(entry);
  if (href) heading.append(makeLink(href, entry.organizationName || 'Instituição'));
  else heading.textContent = entry.organizationName || 'Instituição';
  head.append(mark, heading);
  const description = document.createElement('p');
  description.textContent = 'Conheça os cursos publicados por esta instituição.';
  card.append(head, description);
  if (href) card.append(makeLink(href, 'Ver instituição'));
  return card;
}

async function loadPublishedContent() {
  try {
    const response = await fetch('/api/v1/catalog/entries?limit=100', { headers: { Accept: 'application/json' } });
    const payload = await response.json();
    if (!response.ok || !payload.success || !Array.isArray(payload.data?.entries)) throw new Error('CATALOG_UNAVAILABLE');
    const entries = payload.data.entries;
    await renderFeatured('soon', entries);
    const institutions = [...new Map(entries.filter(item => item.organizationSlug)
      .map(item => [item.organizationSlug, item])).values()].slice(0, 4);
    if (institutions.length) {
      institutionList.replaceChildren(...institutions.map(renderInstitution));
      institutionList.hidden = false;
      institutionState.hidden = true;
    } else institutionState.textContent = 'As instituições com cursos publicados aparecerão aqui.';
  } catch {
    courseState.textContent = 'Não foi possível carregar os cursos. Tente novamente mais tarde.';
    institutionState.textContent = 'Não foi possível carregar as instituições. Tente novamente mais tarde.';
  }
}

async function renderFeatured(mode, initialEntries = null) {
  featureButtons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.feature === mode)));
  courseState.hidden = false;
  courseList.hidden = true;
  courseState.textContent = 'A carregar cursos publicados…';
  try {
    let entries = initialEntries;
    if (!entries || mode !== 'soon') {
      const filters = mode === 'free' ? 'accessType=FREE' : mode === 'short' ? 'maxHours=20' : '';
      const response = await fetch(`/api/v1/catalog/entries?limit=100${filters ? `&${filters}` : ''}`,
        { headers: { Accept: 'application/json' } });
      const payload = await response.json();
      if (!response.ok || !payload.success || !Array.isArray(payload.data?.entries)) throw new Error('CATALOG_UNAVAILABLE');
      entries = payload.data.entries;
    }
    if (mode === 'soon') entries = entries.filter(entry => entry.nextOffering?.startDate)
      .sort((a, b) => new Date(a.nextOffering.startDate) - new Date(b.nextOffering.startDate));
    if (entries.length) {
      courseList.replaceChildren(...entries.slice(0, 6).map(renderCourse));
      courseList.hidden = false;
      courseState.hidden = true;
    } else {
      courseState.textContent = mode === 'soon' ? 'Ainda não há turmas abertas com data publicada.'
        : mode === 'free' ? 'Ainda não há cursos com inscrição gratuita publicada.'
          : 'Ainda não há cursos publicados até 20 horas.';
    }
  } catch {
    courseState.textContent = 'Não foi possível carregar os cursos. Tente novamente mais tarde.';
  }
}

featureButtons.forEach(button => button.addEventListener('click', () => renderFeatured(button.dataset.feature)));

async function loadAreaCounts() {
  try {
    const response = await fetch('/api/v1/catalog/areas', { headers: { Accept: 'application/json' } });
    const payload = await response.json();
    if (!response.ok || !payload.success) return;
    document.querySelectorAll('[data-area-count]').forEach(label => {
      if (payload.data.counts?.[label.dataset.areaCount]) label.textContent = payload.data.counts[label.dataset.areaCount];
    });
  } catch { /* Counts are optional when the public API is unavailable. */ }
}

loadPublishedContent();
loadAreaCounts();
