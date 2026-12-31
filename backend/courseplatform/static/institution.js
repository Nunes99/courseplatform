import { countLabel, fetchCatalog, fillLogo, renderCourse, renderPages, safeWebUrl,
  setupReturnLink, showItems, showLoading, showMessage } from './public-ui.js';

const slug = location.pathname.split('/').filter(Boolean)[1] || '';
const path = `institutions/${encodeURIComponent(slug)}`;
const params = new URLSearchParams(location.search);
const query = params.get('q')?.trim() || '';
const title = document.querySelector('#institution-title');
const count = document.querySelector('#resultCount');
const search = document.querySelector('#institutionCourseSearch');
const view = {
  state: document.querySelector('#resultState'),
  list: document.querySelector('#resultList'),
  pages: document.querySelector('#resultPages')
};

function renderInstitution(institution) {
  title.textContent = institution.displayName;
  document.title = `${institution.displayName} · LMTWEB`;
  for (const [id, value] of [['#institutionHeadline', institution.headline],
    ['#institutionDescription', institution.description]]) {
    const target = document.querySelector(id);
    target.textContent = value || '';
    target.hidden = !value;
  }
  const website = document.querySelector('#institutionWebsite');
  const homepage = safeWebUrl(institution.websiteUrl);
  website.hidden = !homepage;
  if (homepage) {
    website.href = homepage;
    website.textContent = `Visitar ${new URL(homepage).hostname} (abre noutro separador)`;
  }
  document.querySelector('.institution-about').hidden = !institution.description && !homepage;
  document.querySelector('.institution-layout').classList.toggle('is-single', !institution.description && !homepage);
  fillLogo(document.querySelector('#institutionLogo'), institution);
}

async function load() {
  count.textContent = 'A carregar…';
  showLoading(view, 'A procurar cursos publicados…');
  try {
    renderInstitution((await fetchCatalog(path)).data.institution);
    const request = new URLSearchParams({ limit: '12' });
    if (query) request.set('q', query);
    if (params.get('cursor')) request.set('cursor', params.get('cursor'));
    const { data } = await fetchCatalog(`${path}/entries?${request}`);
    if (!Array.isArray(data.entries)) throw new Error('CATALOG_UNAVAILABLE');
    if (!data.entries.length && params.get('cursor')) throw new Error('CATALOG_CURSOR_INVALID');
    count.textContent = countLabel(data.entries.length, 'curso', 'cursos', params, data.nextCursor);
    search.hidden = !query && !data.nextCursor && !params.get('cursor') && data.entries.length < 2;
    if (!data.entries.length) {
      showMessage(view, query ? 'Nenhum curso desta instituição corresponde à pesquisa.'
        : 'Esta instituição ainda não tem cursos publicados.', '',
      [query ? { label: 'Ver todos os cursos da instituição', href: location.pathname }
        : { label: 'Explorar outros cursos', href: '/explorar' }]);
      return;
    }
    showItems(view, data.entries.map((entry, index) => renderCourse(entry, index,
      { organizationSlug: slug, showInstitution: false })));
    renderPages(view.pages, params, data.nextCursor);
  } catch (error) {
    count.textContent = 'Indisponível';
    if (error.status === 404) {
      title.textContent = 'Instituição não encontrada';
      search.hidden = true;
      document.querySelector('.institution-about').hidden = true;
      showMessage(view, 'Esta instituição não está disponível no catálogo público.', '',
        [{ label: 'Ver instituições', href: '/instituicoes' }]);
    } else if (error.message === 'CATALOG_CURSOR_INVALID') {
      showMessage(view, 'Esta página de resultados já não está disponível.', '',
        [{ label: 'Voltar à primeira página', href: location.pathname }]);
    } else {
      showMessage(view, 'Não foi possível carregar os cursos desta instituição.',
        'Verifique a ligação à Internet e tente de novo.', [{ label: 'Tentar novamente', run: load }]);
    }
  }
}

search.action = location.pathname;
document.querySelector('#institutionQuery').value = query;
setupReturnLink(document.querySelector('#backToCatalog'));
load();
