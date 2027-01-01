const segments = location.pathname.split('/').filter(Boolean);
const organizationSlug = segments[1] || '';
let entrySlug = segments[3] || '';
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

function formattedDate(value) {
  return value ? new Intl.DateTimeFormat('pt-PT', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(value)) : 'A anunciar';
}

function renderLines(sectionId, listId, value) {
  const lines = String(value || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const list = document.querySelector(listId);
  list.replaceChildren(...lines.map(line => {
    const item = document.createElement('li');
    item.textContent = line;
    return item;
  }));
  document.querySelector(sectionId).hidden = lines.length === 0;
}

function renderProgram(value) {
  const lines = String(value || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const list = document.querySelector('#courseProgramList');
  list.replaceChildren(...lines.map((line, index) => {
    const [title, ...description] = line.split('|');
    const details = document.createElement('details');
    details.open = index === 0;
    const summary = document.createElement('summary');
    summary.textContent = title.trim();
    details.append(summary);
    if (description.length) {
      const body = document.createElement('p');
      body.textContent = description.join('|').trim();
      details.append(body);
    }
    return details;
  }));
  document.querySelector('#courseProgramSection').hidden = lines.length === 0;
  const expand = document.querySelector('#courseProgramExpand');
  expand.addEventListener('click', () => {
    const details = [...list.querySelectorAll('details')];
    const open = details.some(item => !item.open);
    details.forEach(item => { item.open = open; });
    expand.textContent = open ? 'Fechar todos' : 'Abrir todos';
  });
}

function updateCourseTabs() {
  document.querySelectorAll('[data-section-link]').forEach(link => {
    link.hidden = document.getElementById(link.dataset.sectionLink).hidden;
  });
}

async function enrollFree(offeringId) {
  const token = localStorage.getItem('courseSessionToken');
  if (!token) {
    location.href = `/entrar?${new URLSearchParams({ returnTo: location.pathname, enrollOffering: offeringId })}`;
    return;
  }
  const status = document.querySelector('#enrollmentState');
  status.hidden = false;
  status.textContent = 'A verificar a sessão…';
  try {
    const sessionResponse = await fetch('/api/v1/auth/students/sessions/current', {
      headers: { 'X-Session-Token': token, Accept: 'application/json' },
    });
    const sessionPayload = await sessionResponse.json();
    if (!sessionResponse.ok || !sessionPayload.success) throw new Error('A sessão expirou. Entre novamente para se matricular.');
    const currentOrganization = sessionPayload.data?.organization;
    const crossInstitution = currentOrganization?.slug !== organizationSlug;
    if (crossInstitution && !window.confirm(`Vai associar a sua conta verificada à instituição deste curso. Confirma a matrícula e a associação?`)) {
      status.textContent = 'Matrícula cancelada. Nenhuma associação foi criada.';
      return;
    }
    status.textContent = 'A concluir a matrícula…';
    const response = await fetch(`/api/v1/catalog/institutions/${encodeURIComponent(organizationSlug)}/entries/${encodeURIComponent(entrySlug)}/enroll`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Session-Token': token },
      body: JSON.stringify({ offeringId, confirmInstitutionAssociation: crossInstitution }),
    });
    const payload = await response.json();
    if (!response.ok || !payload.success) throw new Error(payload.error?.message || 'Não foi possível concluir a matrícula.');
    let activeInstitution = !crossInstitution;
    if (crossInstitution && payload.data?.organizationId) {
      try {
        const switchResponse = await fetch('/api/v1/auth/students/sessions/current/organization', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Session-Token': token },
          body: JSON.stringify({ organizationId: payload.data.organizationId }),
        });
        const switched = await switchResponse.json();
        if (switchResponse.ok && switched.success && switched.data?.sessionToken) {
          activeInstitution = true;
          localStorage.setItem('courseSessionToken', switched.data.sessionToken);
          localStorage.setItem('courseOrganizationId', payload.data.organizationId);
          localStorage.setItem('courseSessionExpiresAt', switched.data.expiresAt || '');
        }
      } catch { /* The enrollment is complete even if the session switch is unavailable. */ }
    }
    status.textContent = activeInstitution
      ? 'Matrícula concluída. Já pode aceder ao curso na sua área de estudante.'
      : 'Matrícula concluída. Selecione a nova instituição na sua área de estudante para abrir o curso.';
    const link = document.createElement('a');
    link.href = '/entrar#/';
    link.textContent = 'Abrir área de estudante';
    status.append(' ', link);
  } catch (error) {
    status.textContent = error.message || 'Não foi possível concluir a matrícula.';
  }
}

function renderOfferings(entry) {
  const list = document.querySelector('#courseOfferings');
  const offers = entry.openOfferings || [];
  list.replaceChildren();
  document.querySelector('#courseOfferingsSection').hidden = !offers.length;
  for (const offer of offers) {
    const card = document.createElement('article');
    card.className = 'public-offering';
    const dateBlock = document.createElement('div');
    dateBlock.className = 'public-offering-date';
    const date = document.createElement('strong');
    date.textContent = formattedDate(offer.startDate);
    dateBlock.append(date);
    if (offer.registrationDeadline) {
      const deadline = document.createElement('small');
      deadline.textContent = `Inscrições até ${formattedDate(offer.registrationDeadline)}`;
      dateBlock.append(deadline);
    }
    const facts = document.createElement('dl');
    facts.className = 'public-offering-facts';
    const values = [['Modalidade', entry.modality || 'A confirmar'],
      ['Vagas', offer.seatsAvailable == null ? 'A confirmar' : `${offer.seatsAvailable} livres`],
      ['Acesso', entry.accessType === 'FREE' ? 'Gratuito' : entry.accessType === 'PAID' ? 'Pago' : 'Por convite']];
    for (const [label, value] of values) {
      const cell = document.createElement('div');
      const term = document.createElement('dt');
      term.textContent = label;
      const detail = document.createElement('dd');
      detail.textContent = value;
      cell.append(term, detail);
      facts.append(cell);
    }
    card.append(dateBlock, facts);
    if (entry.accessType === 'FREE' && offer.publicEnrollment && offer.seatsAvailable !== 0) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Inscrever-me';
      button.addEventListener('click', () => enrollFree(offer.offeringId));
      card.append(button);
    }
    list.append(card);
  }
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
        entrySlug = redirectedSlug;
        history.replaceState(null, '', `/instituicoes/${encodeURIComponent(organizationSlug)}/cursos/${redirectedSlug}`);
      }
    }
    showText('#courseTitle', entry.title || 'Curso');
    showText('#courseSummary', entry.summary, '#courseSummary');
    showText('#courseDescription', entry.description, '#courseDescriptionSection');
    showText('#courseAudience', entry.audience, '#courseAudienceSection');
    renderLines('#courseLearningSection', '#courseLearningList', entry.learningOutcomes);
    renderLines('#courseIncludesSection', '#courseIncludesList', entry.includedMaterials);
    renderProgram(entry.programOverview);
    document.title = `${entry.title || 'Curso'} · LMTWEB`;
    const institution = document.querySelector('#courseInstitution');
    institution.textContent = entry.organizationName || 'Instituição';
    institution.href = `/instituicoes/${encodeURIComponent(organizationSlug)}`;
    const institutionAbout = document.querySelector('#courseInstitutionAbout');
    institutionAbout.textContent = institution.textContent;
    institutionAbout.href = institution.href;
    document.querySelector('#backToInstitution').href = institution.href;
    const facts = [];
    if (entry.modality) facts.push(fact('Modalidade', entry.modality));
    if (entry.language) facts.push(fact('Idioma', entry.language.toUpperCase()));
    if (Number(entry.totalHours) > 0) facts.push(fact('Carga horária', `${Number(entry.totalHours)} horas`));
    if (entry.area) facts.push(fact('Área', entry.area));
    if (entry.accessType) facts.push(fact('Inscrição', { FREE: 'Gratuita', PAID: 'Paga', INVITE: 'Por convite' }[entry.accessType] || entry.accessType));
    document.querySelector('#courseFacts').replaceChildren(...facts);
    renderOfferings(entry);
    updateCourseTabs();
    const returnTo = location.pathname;
    document.querySelector('#courseLogin').href = `/entrar?${new URLSearchParams({ returnTo })}`;
    if (entry.accessType === 'PAID') {
      document.querySelector('#courseParticipation').textContent = 'Consulte as turmas abertas. A cobrança online não está disponível nesta fase.';
      document.querySelector('#courseLogin').textContent = 'Ver turmas';
      document.querySelector('#courseLogin').href = '#courseOfferingsSection';
    } else if (entry.accessType === 'FREE' && entry.openOfferings?.some(offer => offer.publicEnrollment)) {
      document.querySelector('#courseParticipation').textContent = 'Escolha uma turma aberta para se matricular gratuitamente.';
      document.querySelector('#courseLogin').textContent = 'Ver turmas';
      document.querySelector('#courseLogin').href = '#courseOfferingsSection';
    }
    state.hidden = true;
    content.hidden = false;
    const requestedOffering = new URLSearchParams(location.search).get('enroll');
    if (requestedOffering && entry.openOfferings?.some(offer => offer.offeringId === requestedOffering)) {
      history.replaceState(null, '', location.pathname);
      await enrollFree(requestedOffering);
    }
  } catch {
    content.hidden = true;
    state.hidden = false;
    state.textContent = 'Este curso não está disponível no catálogo público. Pode procurar outros cursos publicados.';
  }
}

loadCourse();
