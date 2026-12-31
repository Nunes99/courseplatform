const params = new URLSearchParams(location.search);
const form = document.querySelector('#exploreForm');
const count = document.querySelector('#resultCount');
const state = document.querySelector('#resultState');
const list = document.querySelector('#resultList');
const pages = document.querySelector('#resultPages');
const areaLinks = document.querySelector('#areaLinks');
const fields = ['q', 'area', 'language', 'modality', 'accessType', 'startMonth', 'minHours', 'maxHours', 'sort'];
const areas = ['Logística', 'Energia', 'Gestão', 'Idiomas', 'Tecnologia', 'Saúde'];
const hasDetailFilters = ['q', 'language', 'modality', 'accessType', 'startMonth', 'minHours', 'maxHours', 'sort']
  .some(name => params.get(name)?.trim() && !(name === 'sort' && params.get(name) === 'catalog'));
const isFiltered = hasDetailFilters || params.has('cursor');
const categoryHome = !isFiltered && !params.get('area');
document.body.classList.toggle('catalog-category-mode', !isFiltered);
list.classList.toggle('is-search-results', Boolean(isFiltered));
const monthField = form.elements.namedItem('startMonth');
for (let offset = 0; offset < 6; offset += 1) {
  const date = new Date();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + offset);
  const label = new Intl.DateTimeFormat('pt-PT', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date);
  monthField.add(new Option(label[0].toUpperCase() + label.slice(1), date.toISOString().slice(0, 7)));
}
const filtersPanel = document.querySelector('.explore-filters');
const filtersToggle = document.querySelector('#filtersToggle');
filtersPanel.classList.add('has-js');
const activeFilterCount = ['area', 'language', 'modality', 'accessType', 'startMonth', 'minHours', 'maxHours'].filter(name => params.get(name)?.trim()).length;
filtersToggle.textContent = `${activeFilterCount ? `Filtros (${activeFilterCount})` : 'Mostrar filtros'}`;
filtersToggle.addEventListener('click', () => {
  const isOpen = filtersPanel.classList.toggle('is-open');
  filtersToggle.setAttribute('aria-expanded', String(isOpen));
  filtersToggle.textContent = isOpen ? 'Ocultar filtros' : `${activeFilterCount ? `Filtros (${activeFilterCount})` : 'Mostrar filtros'}`;
});
filtersPanel.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !filtersPanel.classList.contains('is-open')) return;
  filtersPanel.classList.remove('is-open');
  filtersToggle.setAttribute('aria-expanded', 'false');
  filtersToggle.textContent = activeFilterCount ? `Filtros (${activeFilterCount})` : 'Mostrar filtros';
  filtersToggle.focus();
});

for (const name of fields) {
  const field = form.elements.namedItem(name);
  if (field && params.has(name)) field.value = params.get(name);
}

function renderEntry(entry, index) {
  const item = document.createElement('li');
  item.className = 'explore-entry';
  item.dataset.art = String(index % 4);
  if (entry.area) item.dataset.area = entry.area;
  const art = document.createElement('div');
  art.className = 'explore-entry-art';
  art.setAttribute('aria-hidden', 'true');
  art.innerHTML = '<span></span><span></span><span></span>';
  if (entry.area) {
    const areaLabel = document.createElement('b');
    areaLabel.className = 'explore-art-area';
    areaLabel.textContent = entry.area;
    art.append(areaLabel);
  }
  const main = document.createElement('div');
  main.className = 'explore-entry-main';
  const side = document.createElement('div');
  side.className = 'explore-entry-side';
  const institution = document.createElement('p');
  institution.className = 'explore-institution';
  if (entry.organizationSlug) {
    const institutionLink = document.createElement('a');
    institutionLink.href = `/instituicoes/${encodeURIComponent(entry.organizationSlug)}`;
    institutionLink.textContent = entry.organizationName || 'Instituição';
    institution.append(institutionLink);
  } else institution.textContent = entry.organizationName || 'Instituição';
  const title = document.createElement('h3');
  const courseHref = entry.organizationSlug && entry.slug
    ? `/instituicoes/${encodeURIComponent(entry.organizationSlug)}/cursos/${encodeURIComponent(entry.slug)}` : '';
  if (courseHref) {
    const courseLink = document.createElement('a');
    courseLink.href = courseHref;
    courseLink.textContent = entry.title || 'Curso';
    title.append(courseLink);
  } else title.textContent = entry.title || 'Curso';
  const description = document.createElement('p');
  description.className = 'explore-summary';
  description.textContent = entry.summary || entry.description || 'Informações adicionais disponíveis em breve.';
  const meta = document.createElement('p');
  meta.className = 'explore-meta';
  const details = [entry.modality, entry.language === 'pt' ? 'Português' : entry.language?.toUpperCase(),
    Number(entry.totalHours) > 0 ? `${Number(entry.totalHours)} horas` : ''].filter(Boolean);
  meta.textContent = details.join(' · ');
  const cohort = document.createElement('p');
  cohort.className = 'explore-cohort';
  if (entry.nextOffering?.startDate) {
    const date = new Intl.DateTimeFormat('pt-PT', { day: 'numeric', month: 'short' }).format(new Date(entry.nextOffering.startDate));
    cohort.textContent = `Próxima turma · ${date}`;
    if (entry.nextOffering.seatsAvailable != null) cohort.textContent += ` · ${entry.nextOffering.seatsAvailable} vagas livres`;
  }
  if (!isFiltered && !cohort.textContent) cohort.textContent = 'Por anunciar';
  const access = document.createElement('p');
  access.className = 'explore-access';
  access.textContent = { FREE: 'Gratuito', PAID: 'Pago', INVITE: 'Por convite' }[entry.accessType] || '';
  const mark = document.createElement('span');
  mark.className = 'explore-provider-mark';
  mark.setAttribute('aria-hidden', 'true');
  mark.textContent = (entry.organizationName || 'I').slice(0, 1).toUpperCase();
  if (!isFiltered) {
    main.append(institution);
  }
  main.append(title, meta);
  if (!isFiltered) {
    const facts = document.createElement('div');
    facts.className = 'catalog-card-facts';
    const start = document.createElement('div');
    const startLabel = document.createElement('span');
    startLabel.textContent = 'Próxima turma';
    start.append(startLabel, cohort);
    const condition = document.createElement('div');
    const conditionLabel = document.createElement('span');
    conditionLabel.textContent = 'Acesso';
    condition.append(conditionLabel, access);
    facts.append(start, condition);
    main.append(facts);
  } else {
    if (cohort.textContent) main.append(cohort);
    if (access.textContent) main.append(access);
  }
  main.append(description);
  if (isFiltered) side.append(mark, institution);
  if (courseHref) {
    const action = document.createElement('a');
    action.className = 'explore-entry-action';
    action.href = courseHref;
    action.textContent = 'Ver curso';
    side.append(action);
  }
  item.append(art);
  if (!isFiltered) item.append(mark);
  item.append(main, side);
  return item;
}

async function fetchCatalog(request) {
  const response = await fetch(`/api/v1/catalog/entries?${request}`, { headers: { Accept: 'application/json' } });
  const payload = await response.json();
  if (!response.ok || !payload.success || !Array.isArray(payload.data?.entries)) {
    throw new Error('Não foi possível consultar o catálogo.');
  }
  return payload.data;
}

async function loadAreaLinks() {
  try {
    const response = await fetch('/api/v1/catalog/areas', { headers: { Accept: 'application/json' } });
    const payload = await response.json();
    if (!response.ok || !payload.success) throw new Error('Áreas indisponíveis');
    const counts = payload.data?.counts || {};
    const total = Number(payload.data?.total) || Object.values(counts).reduce((sum, value) => sum + Number(value || 0), 0);
    const links = [['Todas as áreas', '', total], ...areas.map(area => [area, area, Number(counts[area] || 0)])];
    areaLinks.replaceChildren(...links.map(([label, area, amount]) => {
      const link = document.createElement('a');
      const href = new URL('/explorar', location.origin);
      for (const [key, value] of params) if (key !== 'area' && key !== 'cursor') href.searchParams.set(key, value);
      if (area) href.searchParams.set('area', area);
      link.href = href.pathname + href.search;
      if (area === (params.get('area') || '')) link.setAttribute('aria-current', 'page');
      const name = document.createElement('span');
      name.textContent = label;
      const number = document.createElement('span');
      number.textContent = String(amount);
      link.append(name, number);
      return link;
    }));
    return counts;
  } catch {
    areaLinks.replaceChildren(...[['Todas as áreas', ''], ...areas.map(area => [area, area])].map(([label, area]) => {
      const link = document.createElement('a');
      link.href = area ? `/explorar?area=${encodeURIComponent(area)}` : '/explorar';
      link.textContent = label;
      if (area === (params.get('area') || '')) link.setAttribute('aria-current', 'page');
      return link;
    }));
    return null;
  }
}

function categorySection(title, entries, href, total, linkLabel = '') {
  const group = document.createElement('li');
  group.className = 'catalog-group';
  const section = document.createElement('section');
  const heading = document.createElement('div');
  heading.className = 'catalog-group-heading';
  const name = document.createElement('h3');
  name.textContent = title;
  heading.append(name);
  if (href && (total > entries.length || linkLabel)) {
    const more = document.createElement('a');
    more.href = href;
    more.textContent = linkLabel || `Ver os ${total} cursos`;
    heading.append(more);
  }
  const cards = document.createElement('ul');
  cards.className = 'catalog-group-cards';
  cards.replaceChildren(...entries.map((entry, index) => renderEntry(entry, index)));
  section.append(heading, cards);
  group.append(section);
  return group;
}

async function loadCategoryHome(counts) {
  const available = areas.filter(area => !counts || Number(counts[area] || 0) > 0);
  const requests = available.map(async area => {
    const request = new URLSearchParams({ area, limit: '3' });
    const data = await fetchCatalog(request);
    return [area, data.entries];
  });
  const groups = new Map(await Promise.all(requests));
  const logistics = groups.get('Logística') || [];
  const management = groups.get('Gestão') || [];
  const otherAreas = areas.filter(area => area !== 'Logística' && area !== 'Gestão');
  const other = otherAreas.map(area => (groups.get(area) || [])[0]).filter(Boolean);
  for (const entry of otherAreas.flatMap(area => (groups.get(area) || []).slice(1))) {
    if (other.length === 3) break;
    other.push(entry);
  }
  other.splice(3);
  let sections = [
    ['Logística', logistics, '/explorar?area=Log%C3%ADstica', Number(counts?.['Logística'] || logistics.length)],
    ['Gestão', management, '/explorar?area=Gest%C3%A3o', Number(counts?.['Gestão'] || management.length)],
    ['Outras áreas', other, '/explorar?sort=name', Number(counts?.total || 0)
      - Number(counts?.['Logística'] || logistics.length)
      - Number(counts?.['Gestão'] || management.length), 'Ver todos os cursos'],
  ].filter(([, entries]) => entries.length);
  if (!sections.length) {
    const fallback = await fetchCatalog(new URLSearchParams({ limit: '3' }));
    if (fallback.entries.length) sections = [['Cursos publicados', fallback.entries,
      '/explorar?sort=name', Number(counts?.total || fallback.entries.length), 'Ver todos os cursos']];
  }
  list.replaceChildren(...sections.map(([title, entries, href, total, linkLabel]) =>
    categorySection(title, entries, href, total, linkLabel)));
  list.hidden = sections.length === 0;
  state.hidden = sections.length > 0;
  state.textContent = sections.length ? '' : 'Ainda não há cursos publicados. Volte em breve para conhecer as novas formações.';
  const shown = sections.reduce((sum, [, entries]) => sum + entries.length, 0);
  count.textContent = shown ? `${shown} ${shown === 1 ? 'curso em destaque' : 'cursos em destaque'}` : 'Sem cursos publicados';
  pages.hidden = true;
  document.querySelector('#results-title').textContent = 'Explore por área';
}

async function loadEntries() {
  const request = new URLSearchParams();
  for (const name of fields) {
    const value = params.get(name)?.trim();
    if (value && !(name === 'sort' && value === 'catalog')) request.set(name, value);
  }
  if (params.get('cursor')) request.set('cursor', params.get('cursor'));
  request.set('limit', '12');
  try {
    const payload = await fetchCatalog(request);
    const entries = payload.entries;
    list.replaceChildren(...entries.map(renderEntry));
    list.hidden = entries.length === 0;
    state.hidden = entries.length > 0;
    state.textContent = entries.length ? '' : 'Não há cursos publicados para esta pesquisa. Experimente outros filtros.';
    count.textContent = `${entries.length} ${entries.length === 1 ? 'curso nesta página' : 'cursos nesta página'}`;
    pages.replaceChildren();
    if (payload.nextCursor) {
      const next = new URL(location.href);
      next.searchParams.set('cursor', payload.nextCursor);
      const link = document.createElement('a');
      link.href = next.pathname + next.search;
      link.textContent = 'Página seguinte';
      pages.append(link);
      pages.hidden = false;
    } else pages.hidden = true;
  } catch {
    count.textContent = 'Resultados indisponíveis';
    state.hidden = false;
    state.replaceChildren(document.createTextNode('Não foi possível carregar os cursos. '));
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = 'Tentar novamente';
    retry.addEventListener('click', loadEntries);
    state.append(retry);
    list.hidden = true;
    pages.hidden = true;
  }
}

async function initialize() {
  const counts = await loadAreaLinks();
  if (categoryHome) {
    try { await loadCategoryHome(counts); }
    catch { await loadEntries(); }
  } else await loadEntries();
}

initialize();
