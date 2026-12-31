import { courseFacts, element, fetchCatalog, safeWebUrl, setupReturnLink } from './public-ui.js';

const segments = location.pathname.split('/').filter(Boolean);
const organizationSlug = segments[1] || '';
const entrySlug = segments[3] || '';
const institutionPath = `institutions/${encodeURIComponent(organizationSlug)}`;
const institutionHref = `/instituicoes/${encodeURIComponent(organizationSlug)}`;
const state = document.querySelector('#courseState');
const content = document.querySelector('#courseContent');

function showText(id, value, sectionId) {
  const target = document.querySelector(id);
  target.textContent = value || '';
  if (sectionId) document.querySelector(sectionId).hidden = !value;
}

function showUnavailable(notFound) {
  content.hidden = true;
  state.hidden = false;
  const actions = element('div', 'explore-state-actions');
  if (!notFound) {
    const retry = element('button', '', 'Tentar novamente');
    retry.type = 'button';
    retry.addEventListener('click', loadCourse);
    actions.append(retry);
  }
  const browse = element('a', '', 'Explorar cursos');
  browse.href = '/explorar';
  actions.append(browse);
  state.replaceChildren(
    element('strong', '', notFound ? 'Este curso não está disponível no catálogo público.' : 'Não foi possível carregar o curso.'),
    element('p', '', notFound ? 'Pode ter sido retirado pela instituição.' : 'Verifique a ligação à Internet e tente de novo.'),
    actions
  );
}

// O próximo passo só aponta para o site quando a instituição o publicou.
async function loadNextStep(institutionName) {
  const website = document.querySelector('#courseWebsite');
  const profile = document.querySelector('#courseProfile');
  profile.href = institutionHref;
  try {
    const { data } = await fetchCatalog(institutionPath);
    const homepage = safeWebUrl(data.institution?.websiteUrl);
    if (!homepage) return;
    website.href = homepage;
    website.textContent = 'Ir ao site da instituição';
    document.querySelector('#courseWebsiteNote').textContent = `Abre ${new URL(homepage).hostname} noutro separador.`;
    document.querySelector('#courseWebsiteNote').hidden = false;
    website.hidden = false;
    profile.hidden = true;
    document.querySelector('#courseNextStep').textContent =
      `A inscrição online ainda não está disponível. Contacte ${institutionName} através do site para saber como participar.`;
  } catch { /* A ligação ao perfil da instituição continua disponível. */ }
}

async function loadCourse() {
  try {
    const { data, response } = await fetchCatalog(`${institutionPath}/entries/${encodeURIComponent(entrySlug)}`);
    const entry = data.entry;
    if (!entry) { showUnavailable(true); return; }
    if (response.redirected) {
      const finalUrl = new URL(response.url);
      const redirectedSlug = finalUrl.pathname.split('/').pop();
      if (finalUrl.origin === location.origin && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(redirectedSlug)) {
        history.replaceState(null, '', `${institutionHref}/cursos/${redirectedSlug}`);
      }
    }
    const title = entry.title || 'Curso';
    const institutionName = entry.organizationName || 'a instituição';
    showText('#courseTitle', title);
    showText('#courseSummary', entry.summary, '#courseSummary');
    showText('#courseDescription', entry.description, '#courseDescriptionSection');
    showText('#courseAudience', entry.audience, '#courseAudienceSection');
    document.title = `${title} · LMTWEB`;
    for (const id of ['#courseInstitution', '#crumbInstitution']) {
      const link = document.querySelector(id);
      link.textContent = entry.organizationName || 'Instituição';
      link.href = institutionHref;
    }
    document.querySelector('#crumbCourse').textContent = title;
    const facts = courseFacts(entry);
    document.querySelector('.course-facts-heading').hidden = !facts.length;
    document.querySelector('#courseFacts').replaceChildren(...facts.map(([label, value]) => {
      const group = element('div');
      group.append(element('dt', '', label), element('dd', '', value));
      return group;
    }));
    document.querySelector('#courseLogin').href = `/?${new URLSearchParams({ returnTo: location.pathname })}`;
    state.hidden = true;
    content.hidden = false;
    await loadNextStep(institutionName);
  } catch (error) {
    showUnavailable(error.status === 404);
  }
}

setupReturnLink(document.querySelector('#backToCatalog'));
loadCourse();
