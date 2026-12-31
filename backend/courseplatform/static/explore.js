import { countLabel, element, fetchCatalog, languageName, listingUrl, rememberListing, rememberOptions,
  renderCourse, renderPages, showItems, showLoading, showMessage } from './public-ui.js';

const params = new URLSearchParams(location.search);
const form = document.querySelector('#exploreForm');
const count = document.querySelector('#resultCount');
const view = {
  state: document.querySelector('#resultState'),
  list: document.querySelector('#resultList'),
  pages: document.querySelector('#resultPages')
};
const fields = ['q', 'language', 'modality', 'minHours', 'maxHours', 'sort'];
const filterLabels = {
  q: value => `Pesquisa: ${value}`,
  language: value => `Idioma: ${languageName(value)}`,
  modality: value => `Modalidade: ${value}`,
  minHours: value => `Mínimo: ${value} h`,
  maxHours: value => `Máximo: ${value} h`
};
const applied = name => params.get(name)?.trim() || '';
const query = applied('q');

const filtersPanel = document.querySelector('.explore-filters');
const filtersToggle = document.querySelector('#filtersToggle');
const activeFilterCount = Object.keys(filterLabels).filter(name => name !== 'q' && applied(name)).length;
filtersPanel.classList.add('has-js');
function setFiltersOpen(open) {
  filtersPanel.classList.toggle('is-open', open);
  filtersToggle.setAttribute('aria-expanded', String(open));
  filtersToggle.textContent = open ? 'Ocultar filtros'
    : activeFilterCount ? `Filtros (${activeFilterCount})` : 'Mostrar filtros';
}
setFiltersOpen(false);
filtersToggle.addEventListener('click', () => setFiltersOpen(!filtersPanel.classList.contains('is-open')));
filtersPanel.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !filtersPanel.classList.contains('is-open')) return;
  setFiltersOpen(false);
  filtersToggle.focus();
});

const language = document.querySelector('#language');
if (applied('language') && ![...language.options].some(option => option.value === applied('language'))) {
  language.add(new Option(languageName(applied('language')), applied('language')));
}
for (const name of fields) {
  const field = form.elements.namedItem(name);
  if (field && applied(name)) field.value = applied(name);
}

const minHours = document.querySelector('#minHours');
const maxHours = document.querySelector('#maxHours');
const hoursError = document.querySelector('#hoursError');
function validHours() {
  const invalid = Boolean(minHours.value && maxHours.value) && Number(minHours.value) > Number(maxHours.value);
  hoursError.hidden = !invalid;
  for (const field of [minHours, maxHours]) {
    if (invalid) field.setAttribute('aria-invalid', 'true');
    else field.removeAttribute('aria-invalid');
  }
  return !invalid;
}
for (const field of [minHours, maxHours]) {
  field.addEventListener('input', () => { if (!hoursError.hidden) validHours(); });
}

form.addEventListener('submit', event => {
  event.preventDefault();
  if (!validHours()) {
    setFiltersOpen(true);
    minHours.focus();
    return;
  }
  const changes = Object.fromEntries(fields.map(name => [name, form.elements.namedItem(name)?.value.trim() || '']));
  if (changes.sort === 'catalog') changes.sort = '';
  const target = listingUrl(changes);
  // Com a mesma pesquisa, o endereço não muda e o navegador não voltaria a pedir os dados.
  if (target === location.pathname + location.search + location.hash) load();
  else if (target.split('#')[0] === location.pathname + location.search) { location.hash = 'resultados'; load(); }
  else location.assign(target);
});
document.querySelector('#sort').addEventListener('change', event => {
  location.assign(listingUrl({ sort: event.target.value === 'catalog' ? '' : event.target.value }));
});

function renderActiveFilters() {
  const box = document.querySelector('#activeFilters');
  const active = Object.keys(filterLabels).filter(applied);
  box.hidden = !active.length;
  if (!active.length) return;
  const list = element('ul');
  for (const name of active) {
    const label = filterLabels[name](applied(name));
    const item = element('li');
    const chip = element('a', '', label);
    chip.href = listingUrl({ [name]: '' });
    chip.setAttribute('aria-label', `Remover ${label}`);
    const mark = element('span', '', '×');
    mark.setAttribute('aria-hidden', 'true');
    chip.append(mark);
    item.append(chip);
    list.append(item);
  }
  const clear = element('a', 'active-filters-clear', 'Limpar tudo');
  clear.href = '/explorar';
  box.replaceChildren(list, clear);
}

async function load() {
  const request = new URLSearchParams({ limit: '12' });
  for (const name of [...fields, 'cursor']) if (applied(name)) request.set(name, applied(name));
  count.textContent = 'A carregar…';
  showLoading(view, 'A procurar cursos publicados…');
  try {
    const { data } = await fetchCatalog(`entries?${request}`);
    if (!Array.isArray(data.entries)) throw new Error('CATALOG_UNAVAILABLE');
    // Os cursos desta página podem ter sido retirados entretanto.
    if (!data.entries.length && applied('cursor')) throw new Error('CATALOG_CURSOR_INVALID');
    count.textContent = countLabel(data.entries.length, 'curso', 'cursos', params, data.nextCursor);
    if (!data.entries.length) {
      const filtered = Object.keys(filterLabels).some(applied);
      showMessage(view, filtered ? 'Não há cursos publicados para esta pesquisa.' : 'Ainda não há cursos publicados.',
        filtered ? 'Remova um filtro ou experimente outro termo.' : 'Pode conhecer as instituições da plataforma.',
        [filtered && { label: 'Ver todos os cursos', href: '/explorar' },
          { label: 'Ver instituições', href: '/instituicoes' }].filter(Boolean));
      return;
    }
    showItems(view, data.entries.map((entry, index) => renderCourse(entry, index)));
    const modalities = rememberOptions('modality', data.entries.map(entry => entry.modality));
    document.querySelector('#modalityOptions').replaceChildren(...modalities.map(value => new Option(value, value)));
    renderPages(view.pages, params, data.nextCursor);
  } catch (error) {
    count.textContent = 'Resultados indisponíveis';
    if (error.message === 'CATALOG_CURSOR_INVALID') {
      showMessage(view, 'Esta página de resultados já não está disponível.', 'O catálogo pode ter mudado entretanto.',
        [{ label: 'Voltar à primeira página', href: listingUrl() }]);
    } else if (error.status === 400 || error.status === 422) {
      showMessage(view, 'Um dos filtros não é válido.', 'Limpe os filtros e tente de novo.',
        [{ label: 'Limpar filtros', href: '/explorar' }]);
    } else {
      showMessage(view, 'Não foi possível carregar os cursos.', 'Verifique a ligação à Internet e tente de novo.',
        [{ label: 'Tentar novamente', run: load }]);
    }
  }
}

if (query) {
  document.querySelector('#results-title').textContent = `Resultados para “${query}”`;
  document.title = `${query} · Cursos · LMTWEB`;
  document.querySelector('#institutionsTab').href = `/instituicoes?${new URLSearchParams({ q: query })}`;
}
if (location.hash === '#search') document.querySelector('#search').focus();
rememberListing();
renderActiveFilters();
load();
