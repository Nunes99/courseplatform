const slug = location.pathname.split('/').filter(Boolean)[1] || '';
const cursor = new URLSearchParams(location.search).get('cursor') || '';
const title = document.querySelector('#institution-title');
const headline = document.querySelector('#institutionHeadline');
const description = document.querySelector('#institutionDescription');
const website = document.querySelector('#institutionWebsite');
const logo = document.querySelector('#institutionLogo');
const state = document.querySelector('#resultState');
const count = document.querySelector('#resultCount');
const list = document.querySelector('#resultList');
const pages = document.querySelector('#resultPages');

function safeWebUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : '';
  } catch { return ''; }
}

function safeImageUrl(value) {
  try {
    const url = new URL(value, location.origin);
    return url.protocol === 'https:' || url.origin === location.origin ? url.href : '';
  } catch { return ''; }
}

function renderInstitution(institution) {
  title.textContent = institution.displayName;
  document.title = `${institution.displayName} · LMTWEB`;
  for (const [element, value] of [[headline, institution.headline], [description, institution.description]]) {
    element.textContent = value || '';
    element.hidden = !value;
  }
  const homepage = safeWebUrl(institution.websiteUrl);
  if (homepage) { website.href = homepage; website.hidden = false; }
  const image = safeImageUrl(institution.logoUrl);
  if (image) {
    const img = document.createElement('img');
    img.src = image;
    img.alt = '';
    img.addEventListener('error', () => { logo.textContent = institution.displayName.slice(0, 1).toUpperCase(); });
    logo.append(img);
  } else logo.textContent = institution.displayName.slice(0, 1).toUpperCase();
}

function renderEntry(entry, index) {
  const item = document.createElement('li');
  item.className = 'explore-entry';
  item.dataset.art = String(index % 4);
  const art = document.createElement('div');
  art.className = 'explore-entry-art';
  art.setAttribute('aria-hidden', 'true');
  art.innerHTML = '<span></span><span></span><span></span>';
  const main = document.createElement('div');
  main.className = 'explore-entry-main';
  const side = document.createElement('div');
  side.className = 'explore-entry-side';
  const heading = document.createElement('h3');
  const link = document.createElement('a');
  const courseHref = `/instituicoes/${encodeURIComponent(slug)}/cursos/${encodeURIComponent(entry.slug)}`;
  link.href = courseHref;
  link.textContent = entry.title || 'Curso';
  heading.append(link);
  const summary = document.createElement('p');
  summary.className = 'explore-summary';
  summary.textContent = entry.summary || entry.description || 'Informações adicionais disponíveis em breve.';
  const meta = document.createElement('p');
  meta.className = 'explore-meta';
  meta.textContent = [entry.modality, entry.language?.toUpperCase(),
    Number(entry.totalHours) > 0 ? `${Number(entry.totalHours)} horas` : ''].filter(Boolean).join(' · ');
  const action = document.createElement('a');
  action.className = 'explore-entry-action';
  action.href = courseHref;
  action.textContent = 'Ver curso';
  main.append(heading, summary);
  if (meta.textContent) side.append(meta);
  side.append(action);
  item.append(art, main, side);
  return item;
}

async function load() {
  try {
    const institutionResponse = await fetch(`/api/v1/catalog/institutions/${encodeURIComponent(slug)}`);
    const institutionData = await institutionResponse.json();
    if (!institutionResponse.ok || !institutionData.success || !institutionData.data?.institution) {
      throw new Error('NOT_FOUND');
    }
    renderInstitution(institutionData.data.institution);
    const query = new URLSearchParams({ limit: '12' });
    if (cursor) query.set('cursor', cursor);
    const entriesResponse = await fetch(`/api/v1/catalog/institutions/${encodeURIComponent(slug)}/entries?${query}`);
    const entriesData = await entriesResponse.json();
    if (!entriesResponse.ok || !entriesData.success || !Array.isArray(entriesData.data?.entries)) {
      throw new Error('ENTRIES_UNAVAILABLE');
    }
    const entries = entriesData.data.entries;
    list.replaceChildren(...entries.map(renderEntry));
    list.hidden = entries.length === 0;
    state.hidden = entries.length > 0;
    state.textContent = entries.length ? '' : 'Esta instituição ainda não tem cursos publicados.';
    count.textContent = `${entries.length} ${entries.length === 1 ? 'curso nesta página' : 'cursos nesta página'}`;
    if (entriesData.data.nextCursor) {
      const next = new URL(location.href);
      next.searchParams.set('cursor', entriesData.data.nextCursor);
      const link = document.createElement('a');
      link.href = next.pathname + next.search;
      link.textContent = 'Página seguinte';
      pages.replaceChildren(link);
      pages.hidden = false;
    } else pages.hidden = true;
  } catch (error) {
    if (error.message === 'NOT_FOUND') title.textContent = 'Instituição não encontrada';
    count.textContent = 'Indisponível';
    state.hidden = false;
    state.textContent = error.message === 'NOT_FOUND'
      ? 'Esta instituição não está disponível no catálogo público.'
      : 'Não foi possível carregar os cursos desta instituição. Atualize a página para tentar novamente.';
  }
}

load();
