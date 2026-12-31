import { countLabel, element, fetchCatalog, fillLogo, rememberListing, renderPages,
  showItems, showLoading, showMessage } from './public-ui.js';

const params = new URLSearchParams(location.search);
const query = params.get('q')?.trim() || '';
const count = document.querySelector('#resultCount');
const view = {
  state: document.querySelector('#resultState'),
  list: document.querySelector('#resultList'),
  pages: document.querySelector('#resultPages')
};
const coursesHref = query ? `/explorar?${new URLSearchParams({ q: query })}` : '/explorar';
document.querySelector('#search').value = query;
document.querySelector('#coursesTab').href = coursesHref;

function renderInstitution(institution, index) {
  const item = element('li', 'explore-entry institution-entry');
  const logo = fillLogo(element('div', 'institution-logo'), institution);
  logo.setAttribute('aria-hidden', 'true');
  const href = `/instituicoes/${encodeURIComponent(institution.slug)}`;
  const main = element('div', 'explore-entry-main');
  const title = element('h2');
  title.id = `instituicao-${index}`;
  const link = element('a', '', institution.displayName);
  link.href = href;
  title.append(link);
  main.append(title);
  const summary = institution.headline || institution.description;
  if (summary) main.append(element('p', 'explore-summary', summary));
  const courses = Number(institution.courseCount) || 0;
  main.append(element('p', 'institution-course-count', courses
    ? `${courses} ${courses === 1 ? 'curso publicado' : 'cursos publicados'}`
    : 'Ainda sem cursos publicados'));
  const action = element('a', 'explore-entry-action', 'Conhecer a instituição');
  action.href = href;
  action.setAttribute('aria-describedby', title.id);
  item.append(logo, main, action);
  return item;
}

async function load() {
  const request = new URLSearchParams({ limit: '24' });
  if (query) request.set('q', query);
  if (params.get('cursor')) request.set('cursor', params.get('cursor'));
  count.textContent = 'A carregar…';
  showLoading(view, 'A procurar instituições…');
  try {
    const { data } = await fetchCatalog(`institutions?${request}`);
    if (!Array.isArray(data.institutions)) throw new Error('CATALOG_UNAVAILABLE');
    if (!data.institutions.length && params.get('cursor')) throw new Error('CATALOG_CURSOR_INVALID');
    count.textContent = countLabel(data.institutions.length, 'instituição', 'instituições', params, data.nextCursor);
    if (!data.institutions.length) {
      showMessage(view, query ? 'Nenhuma instituição corresponde a esta pesquisa.' : 'Ainda não há instituições publicadas.',
        query ? 'Experimente outro nome ou procure o mesmo termo nos cursos.' : 'Pode explorar os cursos do catálogo.',
        [{ label: query ? 'Procurar nos cursos' : 'Explorar cursos', href: coursesHref },
          query && { label: 'Ver todas as instituições', href: '/instituicoes' }].filter(Boolean));
      return;
    }
    showItems(view, data.institutions.map(renderInstitution));
    renderPages(view.pages, params, data.nextCursor);
  } catch (error) {
    count.textContent = 'Lista indisponível';
    const expired = error.message === 'CATALOG_CURSOR_INVALID';
    showMessage(view, expired ? 'Esta página da lista já não está disponível.' : 'Não foi possível carregar as instituições.',
      expired ? '' : 'Verifique a ligação à Internet e tente de novo.',
      [expired ? { label: 'Voltar à primeira página', href: '/instituicoes' } : { label: 'Tentar novamente', run: load }]);
  }
}

rememberListing();
load();
