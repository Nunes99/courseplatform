const params = new URLSearchParams(location.search);
const query = params.get('q')?.trim() || '';
const count = document.querySelector('#resultCount');
const state = document.querySelector('#resultState');
const list = document.querySelector('#resultList');
const pages = document.querySelector('#resultPages');
document.querySelector('#search').value = query;

function safeImageUrl(value) {
  if (!value) return '';
  try {
    const url = new URL(value, location.origin);
    return url.protocol === 'https:' || url.origin === location.origin ? url.href : '';
  } catch { return ''; }
}

function renderLogo(institution) {
  const frame = document.createElement('div');
  frame.className = 'institution-logo';
  frame.setAttribute('aria-hidden', 'true');
  const initial = institution.displayName.slice(0, 1).toUpperCase();
  const source = safeImageUrl(institution.logoUrl);
  if (!source) {
    frame.textContent = initial;
    return frame;
  }
  const image = document.createElement('img');
  image.src = source;
  image.alt = '';
  image.addEventListener('error', () => { frame.textContent = initial; });
  frame.append(image);
  return frame;
}

function renderInstitution(institution) {
  const item = document.createElement('li');
  item.className = 'explore-entry institution-entry';
  const title = document.createElement('h2');
  const link = document.createElement('a');
  link.href = `/instituicoes/${encodeURIComponent(institution.slug)}`;
  link.textContent = institution.displayName;
  title.append(link);
  const summary = document.createElement('p');
  summary.className = 'explore-summary';
  summary.textContent = institution.headline || institution.description;
  summary.hidden = !summary.textContent;
  const meta = document.createElement('p');
  meta.className = 'explore-meta';
  const courses = Number(institution.courseCount) || 0;
  meta.textContent = courses
    ? `${courses} ${courses === 1 ? 'curso publicado' : 'cursos publicados'}`
    : 'Ainda sem cursos publicados';
  item.append(renderLogo(institution), title, summary, meta);
  return item;
}

async function load() {
  const request = new URLSearchParams({ limit: '24' });
  if (query) request.set('q', query);
  if (params.get('cursor')) request.set('cursor', params.get('cursor'));
  try {
    const response = await fetch(`/api/v1/catalog/institutions?${request}`, {
      headers: { Accept: 'application/json' }
    });
    const payload = await response.json();
    if (!response.ok || !payload.success || !Array.isArray(payload.data?.institutions)) {
      throw new Error('INSTITUTIONS_UNAVAILABLE');
    }
    const { institutions, nextCursor } = payload.data;
    list.replaceChildren(...institutions.map(renderInstitution));
    list.hidden = institutions.length === 0;
    state.hidden = institutions.length > 0;
    state.textContent = query
      ? 'Nenhuma instituição corresponde a esta pesquisa.'
      : 'Ainda não há instituições publicadas.';
    count.textContent = `${institutions.length} ${institutions.length === 1
      ? 'instituição nesta página' : 'instituições nesta página'}`;
    pages.replaceChildren();
    pages.hidden = !nextCursor;
    if (nextCursor) {
      const next = new URL(location.href);
      next.searchParams.set('cursor', nextCursor);
      const link = document.createElement('a');
      link.href = next.pathname + next.search;
      link.textContent = 'Página seguinte';
      pages.append(link);
    }
  } catch {
    count.textContent = 'Lista indisponível';
    list.hidden = true;
    pages.hidden = true;
    state.hidden = false;
    state.replaceChildren(document.createTextNode('Não foi possível carregar as instituições. '));
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = 'Tentar novamente';
    retry.addEventListener('click', () => {
      retry.disabled = true;
      load();
    });
    state.append(retry);
  }
}

load();
