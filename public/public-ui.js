// Comportamento e componentes comuns às páginas públicas da LMTWEB.
const RETURN_KEY = 'lmtwebCatalogReturn';
// O número vem do endereço e dimensiona a lista de cursores guardada.
const MAX_PAGE = 1000;
const LANGUAGES = { pt: 'Português', en: 'Inglês', fr: 'Francês', es: 'Espanhol' };

export function languageName(code) {
  const value = String(code || '').trim();
  return LANGUAGES[value.toLowerCase()] || value.toUpperCase();
}

export function element(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function readSession(key) {
  try { return sessionStorage.getItem(key) || ''; } catch { return ''; }
}

// Junta sugestões vistas nesta visita, para um filtro ativo não esconder as restantes.
export function rememberOptions(name, values) {
  const key = `lmtwebOptions:${name}`;
  let known = [];
  try { known = JSON.parse(readSession(key)); } catch { known = []; }
  const all = [...new Set([...(Array.isArray(known) ? known : []), ...values])].filter(Boolean);
  writeSession(key, JSON.stringify(all));
  return all;
}

function writeSession(key, value) {
  try { sessionStorage.setItem(key, value); } catch { /* A navegação funciona sem armazenamento. */ }
}

export function safeWebUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : '';
  } catch { return ''; }
}

function safeImageUrl(value) {
  if (!value) return '';
  try {
    const url = new URL(value, location.origin);
    return url.protocol === 'https:' || url.origin === location.origin ? url.href : '';
  } catch { return ''; }
}

export function fillLogo(frame, institution) {
  const initial = String(institution.displayName || 'I').slice(0, 1).toUpperCase();
  const source = safeImageUrl(institution.logoUrl);
  if (!source) { frame.textContent = initial; return frame; }
  const image = element('img');
  image.alt = '';
  image.addEventListener('error', () => { frame.textContent = initial; });
  image.src = source;
  frame.replaceChildren(image);
  return frame;
}

export async function fetchCatalog(path) {
  const response = await fetch(`/api/v1/catalog/${path}`, { headers: { Accept: 'application/json' } });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.success || !payload.data) {
    const error = new Error(payload?.error?.code || 'CATALOG_UNAVAILABLE');
    error.status = response.status;
    throw error;
  }
  return { data: payload.data, response };
}

export function setupHeader() {
  const toggle = document.querySelector('#menuToggle');
  const menu = document.querySelector('#siteMenu');
  if (!toggle || !menu) return;
  const setOpen = (open, restoreFocus = false) => {
    menu.classList.toggle('is-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.textContent = open ? 'Fechar' : 'Menu';
    if (restoreFocus) toggle.focus();
  };
  const isOpen = () => menu.classList.contains('is-open');
  toggle.addEventListener('click', () => setOpen(!isOpen()));
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && isOpen()) setOpen(false, true);
  });
  document.addEventListener('click', event => {
    if (isOpen() && !menu.contains(event.target) && !toggle.contains(event.target)) setOpen(false);
  });
  menu.addEventListener('click', event => { if (event.target.closest('a')) setOpen(false); });
  // Ao recuperar a página do histórico, o menu não deve reaparecer aberto.
  window.addEventListener('pageshow', event => { if (event.persisted) setOpen(false); });
}

export function rememberListing() {
  writeSession(RETURN_KEY, location.pathname + location.search);
}

export function setupReturnLink(link) {
  const stored = readSession(RETURN_KEY);
  if (!/^\/(?:explorar|instituicoes)(?:\?|$)/.test(stored)) return;
  link.href = stored;
  const label = link.querySelector('span');
  if (stored.includes('?')) label.textContent = 'Voltar aos resultados';
  else if (stored.startsWith('/instituicoes')) label.textContent = 'Voltar às instituições';
  link.addEventListener('click', event => {
    if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !document.referrer) return;
    // Num separador novo não há para onde recuar: segue-se o endereço guardado.
    if (history.length < 2) return;
    const previous = new URL(document.referrer);
    if (previous.origin !== location.origin || previous.pathname + previous.search !== stored) return;
    // Recuar no histórico conserva também a posição na lista.
    event.preventDefault();
    history.back();
  });
}

export function courseFacts(entry) {
  const hours = Number(entry.totalHours);
  return [
    ['Modalidade', entry.modality],
    ['Idioma', entry.language && languageName(entry.language)],
    ['Carga horária', hours > 0 ? `${hours.toLocaleString('pt-PT')} ${hours === 1 ? 'hora' : 'horas'}` : '']
  ].filter(([, value]) => value);
}

export function factList(facts, className) {
  const list = element('dl', className);
  for (const [label, value] of facts) {
    const group = element('div');
    group.append(element('dt', '', label), element('dd', '', value));
    list.append(group);
  }
  return list;
}

export function renderCourse(entry, index, { organizationSlug = entry.organizationSlug, showInstitution = true } = {}) {
  const item = element('li', 'explore-entry');
  const main = element('div', 'explore-entry-main');
  const side = element('div', 'explore-entry-side');
  const institutionHref = organizationSlug ? `/instituicoes/${encodeURIComponent(organizationSlug)}` : '';
  const courseHref = institutionHref && entry.slug
    ? `${institutionHref}/cursos/${encodeURIComponent(entry.slug)}` : '';
  if (showInstitution) {
    const institution = element('p', 'explore-institution');
    const name = element(institutionHref ? 'a' : 'span', '', entry.organizationName || 'Instituição');
    if (institutionHref) name.href = institutionHref;
    institution.append(name);
    main.append(institution);
  }
  const title = element('h3');
  title.id = `curso-${index}`;
  const titleText = element(courseHref ? 'a' : 'span', '', entry.title || 'Curso');
  if (courseHref) titleText.href = courseHref;
  title.append(titleText);
  main.append(title);
  const summary = entry.summary || entry.description;
  if (summary) main.append(element('p', 'explore-summary', summary));
  const facts = courseFacts(entry);
  if (facts.length) side.append(factList(facts, 'explore-meta'));
  if (courseHref) {
    const action = element('a', 'explore-entry-action', 'Ver curso');
    action.href = courseHref;
    action.setAttribute('aria-describedby', title.id);
    side.append(action);
  }
  item.append(main, side);
  return item;
}

export function showLoading({ list, state, pages }, message) {
  state.hidden = false;
  state.className = 'explore-state is-loading';
  state.textContent = message;
  pages.hidden = true;
  list.setAttribute('aria-busy', 'true');
  list.replaceChildren(...Array.from({ length: 3 }, () => {
    const item = element('li', 'explore-entry explore-skeleton');
    item.setAttribute('aria-hidden', 'true');
    const main = element('div', 'explore-entry-main');
    main.append(element('span'), element('span'), element('span'));
    item.append(main);
    return item;
  }));
  list.hidden = false;
}

// Ações: { label, href } para navegar ou { label, run } para repetir o pedido.
export function showMessage({ list, state, pages }, title, detail = '', actions = []) {
  list.replaceChildren();
  list.hidden = true;
  list.removeAttribute('aria-busy');
  pages.hidden = true;
  state.className = 'explore-state';
  state.hidden = false;
  state.replaceChildren(element('strong', '', title));
  if (detail) state.append(element('p', '', detail));
  if (!actions.length) return;
  const row = element('div', 'explore-state-actions');
  for (const { label, href, run } of actions) {
    const control = element(href ? 'a' : 'button', '', label);
    if (href) control.href = href;
    else { control.type = 'button'; control.addEventListener('click', run); }
    row.append(control);
  }
  state.append(row);
}

export function showItems({ list, state }, items) {
  list.replaceChildren(...items);
  list.removeAttribute('aria-busy');
  list.hidden = false;
  state.hidden = true;
  state.textContent = '';
}

export function pageNumber(params) {
  const page = Number(params.get('page'));
  return params.get('cursor') ? (Number.isInteger(page) && page > 1 && page <= MAX_PAGE ? page : 2) : 1;
}

export function countLabel(total, singular, plural, params, nextCursor) {
  const partial = Boolean(nextCursor) || Boolean(params.get('cursor'));
  const noun = total === 1 ? singular : plural;
  return partial ? `${total} ${noun} nesta página` : `${total} ${noun}`;
}

export function listingUrl(changes = {}, hash = '#resultados') {
  const next = new URLSearchParams(location.search);
  next.delete('cursor');
  next.delete('page');
  for (const [name, value] of Object.entries(changes)) {
    if (value === '' || value === null) next.delete(name);
    else next.set(name, value);
  }
  for (const [name, value] of [...next]) if (!value.trim()) next.delete(name);
  const query = next.toString();
  return `${location.pathname}${query ? `?${query}` : ''}${hash}`;
}

// A API só fornece o cursor seguinte; os anteriores ficam guardados neste separador.
export function renderPages(pages, params, nextCursor) {
  const current = pageNumber(params);
  const key = `lmtwebPages:${listingUrl({}, '')}`;
  let cursors = [];
  try { cursors = JSON.parse(readSession(key)) || []; } catch { cursors = []; }
  if (!Array.isArray(cursors)) cursors = [];
  cursors[current - 1] = params.get('cursor') || '';
  writeSession(key, JSON.stringify(cursors));
  pages.replaceChildren();
  pages.hidden = current === 1 && !nextCursor;
  if (pages.hidden) return;
  const link = (label, href, rel) => {
    const anchor = element('a', '', label);
    anchor.href = href;
    if (rel) anchor.rel = rel;
    return anchor;
  };
  if (current > 1) {
    const previous = cursors[current - 2];
    if (current === 2 || !previous) {
      pages.append(link(current === 2 ? 'Página anterior' : 'Primeira página', listingUrl(), 'prev'));
    } else pages.append(link('Página anterior', listingUrl({ cursor: previous, page: String(current - 1) }), 'prev'));
  }
  const position = element('span', 'explore-page-current', `Página ${current}`);
  position.setAttribute('aria-current', 'page');
  pages.append(position);
  if (nextCursor) {
    pages.append(link('Página seguinte', listingUrl({ cursor: nextCursor, page: String(current + 1) }), 'next'));
  }
}

setupHeader();
