const segments = location.pathname.split('/').filter(Boolean);
const organizationSlug = segments[1] || '';
const entrySlug = segments[3] || '';
const state = document.querySelector('#courseState');
const content = document.querySelector('#courseContent');

function showText(id, value, sectionId) {
  const element = document.querySelector(id);
  element.textContent = value || '';
  if (sectionId) document.querySelector(sectionId).hidden = !value;
}

function fact(label, value) {
  const box = document.createElement('div');
  const term = document.createElement('dt');
  term.textContent = label;
  const detail = document.createElement('dd');
  detail.textContent = value;
  box.append(term, detail);
  return box;
}

async function loadCourse() {
  try {
    const response = await fetch(`/api/v1/catalog/institutions/${encodeURIComponent(organizationSlug)}/entries/${encodeURIComponent(entrySlug)}`);
    const payload = await response.json();
    if (!response.ok || !payload.success || !payload.data?.entry) throw new Error('NOT_FOUND');
    const entry = payload.data.entry;
    if (response.redirected) {
      const finalUrl = new URL(response.url);
      const redirectedSlug = finalUrl.pathname.split('/').pop();
      if (finalUrl.origin === location.origin && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(redirectedSlug)) {
        history.replaceState(null, '', `/instituicoes/${encodeURIComponent(organizationSlug)}/cursos/${redirectedSlug}`);
      }
    }
    showText('#courseTitle', entry.title || 'Curso');
    showText('#courseSummary', entry.summary, '#courseSummary');
    showText('#courseDescription', entry.description, '#courseDescriptionSection');
    showText('#courseAudience', entry.audience, '#courseAudienceSection');
    document.title = `${entry.title || 'Curso'} · CoursePlatform`;
    const institution = document.querySelector('#courseInstitution');
    institution.textContent = entry.organizationName || 'Instituição';
    institution.href = `/instituicoes/${encodeURIComponent(organizationSlug)}`;
    document.querySelector('#backToInstitution').href = institution.href;
    const facts = [];
    if (entry.modality) facts.push(fact('Modalidade', entry.modality));
    if (entry.language) facts.push(fact('Idioma', entry.language.toUpperCase()));
    if (Number(entry.totalHours) > 0) facts.push(fact('Carga horária', `${Number(entry.totalHours)} horas`));
    document.querySelector('#courseFacts').replaceChildren(...facts);
    const returnTo = location.pathname;
    document.querySelector('#courseLogin').href = `/?${new URLSearchParams({ returnTo })}`;
    state.hidden = true;
    content.hidden = false;
  } catch {
    content.hidden = true;
    state.hidden = false;
    state.textContent = 'Este curso não está disponível no catálogo público. Pode procurar outros cursos publicados.';
  }
}

loadCourse();
