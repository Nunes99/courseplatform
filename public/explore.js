const params = new URLSearchParams(location.search);
const form = document.querySelector('#exploreForm');
const count = document.querySelector('#resultCount');
const state = document.querySelector('#resultState');
const list = document.querySelector('#resultList');
const pages = document.querySelector('#resultPages');
const fields = ['q', 'language', 'modality', 'minHours', 'maxHours', 'sort'];
const filtersPanel = document.querySelector('.explore-filters');
const filtersToggle = document.querySelector('#filtersToggle');
filtersPanel.classList.add('has-js');
const activeFilterCount = ['language', 'modality', 'minHours', 'maxHours'].filter(name => params.get(name)?.trim()).length;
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

function renderEntry(entry) {
  const item = document.createElement('li');
  item.className = 'explore-entry';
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
  const details = [entry.modality, entry.language?.toUpperCase(),
    Number(entry.totalHours) > 0 ? `${Number(entry.totalHours)} horas` : ''].filter(Boolean);
  meta.textContent = details.join(' · ');
  main.append(institution, title, description);
  if (details.length) side.append(meta);
  if (courseHref) {
    const action = document.createElement('a');
    action.className = 'explore-entry-action';
    action.href = courseHref;
    action.textContent = 'Ver curso';
    side.append(action);
  }
  item.append(main, side);
  return item;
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
    const response = await fetch(`/api/v1/catalog/entries?${request}`, {
      headers: { Accept: 'application/json' }
    });
    const payload = await response.json();
    if (!response.ok || !payload.success || !Array.isArray(payload.data?.entries)) {
      throw new Error('Não foi possível consultar o catálogo.');
    }
    const entries = payload.data.entries;
    list.replaceChildren(...entries.map(renderEntry));
    list.hidden = entries.length === 0;
    state.hidden = entries.length > 0;
    state.textContent = entries.length ? '' : 'Não há cursos publicados para esta pesquisa. Experimente outros filtros.';
    count.textContent = `${entries.length} ${entries.length === 1 ? 'curso nesta página' : 'cursos nesta página'}`;
    pages.replaceChildren();
    if (payload.data.nextCursor) {
      const next = new URL(location.href);
      next.searchParams.set('cursor', payload.data.nextCursor);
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

loadEntries();
