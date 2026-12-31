const root = document.querySelector('#platformApp');
const toast = document.querySelector('#platformToast');
const TOKEN_KEY = 'coursePlatformGlobalToken';
let platformData = null;

const escapeHtml = (value) => String(value ?? '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#039;');

const statusLabels = {
  ACTIVE: 'Ativa', SUSPENDED: 'Suspensa', ARCHIVED: 'Arquivada',
  SUBMITTED: 'Submetido', UNDER_REVIEW: 'Em análise',
  NEEDS_INFORMATION: 'Aguarda informação', READY_FOR_PROVISIONING: 'Pronto para provisionar',
  PROVISIONED: 'Provisionada',
  REJECTED: 'Rejeitado', CANCELLED: 'Cancelado'
};
const reviewChecklistLabels = {
  institutionIdentity: 'Identidade e existência legal verificadas',
  contactAuthority: 'Responsável e autoridade de contacto confirmados',
  slugAvailability: 'Identificador público e conflitos verificados',
  dataProtection: 'Responsabilidades de dados e privacidade revistas',
  commercialApproval: 'Plano, limites e condições comerciais aprovados'
};

function showToast(message) {
  toast.textContent = message;
  toast.hidden = false;
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => { toast.hidden = true; }, 4500);
}

function syncPlatformNav() {
  const active = ['#overview', '#organizations', '#onboarding', '#editorial-audit'].includes(location.hash)
    ? location.hash : '#overview';
  root.querySelectorAll('.platform-nav a').forEach(link => {
    if (link.getAttribute('href') === active) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  });
}

window.addEventListener('hashchange', syncPlatformNav);

async function request(path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  const token = sessionStorage.getItem(TOKEN_KEY);
  if (token) headers['X-Platform-Token'] = token;
  const response = await fetch(path, { ...options, headers });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.success === false) {
    const error = new Error(payload?.error?.message || `Erro HTTP ${response.status}.`);
    error.code = payload?.error?.code || 'HTTP_ERROR';
    throw error;
  }
  return payload.data;
}

function renderEntry() {
  root.innerHTML = `
    <div class="auth-shell">
      <section class="auth-panel" aria-labelledby="platformLoginTitle">
        <div class="brand"><span class="brand-mark">CP</span><div><strong>CoursePlatform</strong><small>Administração global</small></div></div>
        <p class="eyebrow">Acesso restrito</p>
        <h1 id="platformLoginTitle">Operações da plataforma</h1>
        <p>Área independente da administração académica de cada instituição.</p>
        <form class="auth-form" id="platformLoginForm">
          <div class="field"><label for="platformEmail">Email</label><input id="platformEmail" name="email" type="email" autocomplete="username" required></div>
          <div class="field"><label for="platformPassword">Palavra-passe</label><input id="platformPassword" name="password" type="password" autocomplete="current-password" required></div>
          <button class="primary-button" type="submit">Entrar na administração global</button>
          <p class="form-error" id="platformLoginError" hidden></p>
        </form>
      </section>
      <section class="onboarding-panel" aria-labelledby="onboardingTitle">
        <div class="onboarding-inner">
          <div class="onboarding-intro">
            <p class="eyebrow">Adesão institucional</p>
            <h2 id="onboardingTitle">Solicitar entrada na plataforma</h2>
            <p>Registe os dados iniciais da instituição. A candidatura será analisada antes de qualquer ambiente ser criado ou ativado.</p>
          </div>
          <form class="onboarding-form" id="onboardingForm">
            <div class="field"><label for="onboardingDisplayName">Nome da instituição</label><input id="onboardingDisplayName" name="displayName" maxlength="160" required></div>
            <div class="field"><label for="onboardingRequestedSlug">Identificador público</label><input id="onboardingRequestedSlug" name="requestedSlug" pattern="[a-z0-9]+(?:-[a-z0-9]+)*" placeholder="nome-da-instituicao" maxlength="80" required></div>
            <div class="field"><label for="onboardingLegalName">Nome legal</label><input id="onboardingLegalName" name="legalName" maxlength="200"></div>
            <div class="field"><label for="onboardingCountryCode">País</label><input id="onboardingCountryCode" name="countryCode" maxlength="3" placeholder="MZ"></div>
            <div class="field"><label for="onboardingContactName">Responsável</label><input id="onboardingContactName" name="contactName" maxlength="160" required></div>
            <div class="field"><label for="onboardingContactEmail">Email institucional</label><input id="onboardingContactEmail" name="contactEmail" type="email" maxlength="320" required></div>
            <div class="field"><label for="onboardingContactPhone">Telefone</label><input id="onboardingContactPhone" name="contactPhone" maxlength="40"></div>
            <div class="field"><label for="onboardingWebsiteUrl">Website</label><input id="onboardingWebsiteUrl" name="websiteUrl" type="url" maxlength="500" placeholder="https://"></div>
            <div class="field field-wide"><label for="onboardingApplicantNotes">Contexto e necessidades</label><textarea id="onboardingApplicantNotes" name="applicantNotes" maxlength="2000"></textarea></div>
            <div class="form-actions"><button class="primary-button" type="submit">Submeter candidatura</button><span id="onboardingResult" class="form-success" role="status"></span></div>
          </form>
        </div>
      </section>
    </div>`;
  document.querySelector('#platformLoginForm').addEventListener('submit', login);
  document.querySelector('#onboardingForm').addEventListener('submit', submitOnboarding);
}

async function login(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const errorBox = document.querySelector('#platformLoginError');
  errorBox.hidden = true;
  const button = form.querySelector('button');
  button.disabled = true;
  try {
    const data = new FormData(form);
    const result = await request('/api/v1/platform/auth/sessions', {
      method: 'POST', body: JSON.stringify({ email: data.get('email'), password: data.get('password') })
    });
    sessionStorage.setItem(TOKEN_KEY, result.platformToken);
    await loadDashboard();
  } catch (error) {
    errorBox.textContent = error.message;
    errorBox.hidden = false;
  } finally { button.disabled = false; }
}

async function submitOnboarding(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button');
  const resultBox = document.querySelector('#onboardingResult');
  button.disabled = true;
  resultBox.textContent = '';
  try {
    const values = Object.fromEntries(new FormData(form).entries());
    const idempotencyKey = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
    const result = await request('/api/v1/platform/onboarding-requests', {
      method: 'POST', body: JSON.stringify({ ...values, idempotencyKey, planCode: 'STANDARD', requestedFeatures: {} })
    });
    form.reset();
    resultBox.textContent = `Pedido ${result.request.requestId} recebido.`;
  } catch (error) { resultBox.textContent = error.message; }
  finally { button.disabled = false; }
}

function statusBadge(status) {
  const normalized = String(status || '').toLowerCase().replaceAll('_', '-');
  return `<span class="status status-${escapeHtml(normalized)}">${escapeHtml(statusLabels[status] || status)}</span>`;
}

function reviewOptions(current) {
  const transitions = {
    SUBMITTED: ['UNDER_REVIEW', 'CANCELLED'],
    UNDER_REVIEW: ['NEEDS_INFORMATION', 'READY_FOR_PROVISIONING', 'REJECTED', 'CANCELLED'],
    NEEDS_INFORMATION: ['UNDER_REVIEW', 'CANCELLED'],
    READY_FOR_PROVISIONING: ['UNDER_REVIEW', 'CANCELLED']
  }[current] || [];
  return [current, ...transitions].map(value => `<option value="${value}">${escapeHtml(statusLabels[value] || value)}</option>`).join('');
}

function renderDashboard(data) {
  platformData = data;
  const operator = data.operator;
  const canReview = ['GLOBAL_OWNER', 'PLATFORM_ADMIN'].includes(operator.role);
  const canOperate = canReview && Boolean(data.provisioningEnabled);
  const editorialAudit = data.editorialAudit || { enabled: false, counts: [], events: [] };
  const editorialActions = { CREATED: 'Criada', UPDATED: 'Atualizada', SUBMITTED: 'Submetida',
    PUBLISHED: 'Publicada', WITHDRAWN: 'Retirada', SLUG_CHANGED: 'Identificador alterado' };
  const editorialStatuses = { DRAFT: 'Rascunho', IN_REVIEW: 'Em análise',
    PUBLISHED: 'Publicada', WITHDRAWN: 'Retirada' };
  root.innerHTML = `
    <div class="platform-shell">
      <aside class="platform-sidebar">
        <div class="brand"><span class="brand-mark">CP</span><div><strong>CoursePlatform</strong><small>Administração global</small></div></div>
        <p class="nav-label">Plataforma</p>
        <nav class="platform-nav" aria-label="Administração global">
          <a href="#overview" aria-current="location"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/></svg><span>Visão geral</span></a>
          <a href="#organizations"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18M6 12H4a2 2 0 0 0-2 2v8h20v-8a2 2 0 0 0-2-2h-2M10 6h4M10 10h4M10 14h4M10 18h4"/></svg><span>Instituições</span></a>
          <a href="#onboarding"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="18" rx="2"/><path d="M9 4.5h6M8 11h8M8 15h8M8 19h5"/></svg><span>Onboarding</span></a>
          <a href="#editorial-audit"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h10l4 4v14H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"/><path d="M15 3v5h5M8 13h8M8 17h6"/></svg><span>Publicação</span></a>
        </nav>
        <div class="sidebar-account"><strong>${escapeHtml(operator.fullName)}</strong><small>${escapeHtml(operator.role)}</small><button class="quiet-button" id="platformLogout" type="button">Terminar sessão</button></div>
      </aside>
      <header class="platform-header"><strong>Administração global</strong><span class="environment-badge">${data.provisioningEnabled ? 'Ativação manual e auditada' : 'Atualização da base de dados pendente'}</span></header>
      <main class="platform-main"><div class="content-width">
        <header class="page-heading" id="overview"><div><p class="eyebrow">Operações SaaS</p><h1>Organizações e onboarding</h1><p>Supervisão global sem acesso implícito aos dados académicos dos tenants.</p></div><button class="secondary-button" id="refreshPlatform" type="button">Atualizar</button></header>
        <section class="metric-grid" aria-label="Resumo global">
          <div class="metric"><span>Instituições</span><strong>${data.summary.organizations}</strong><small>Total registado</small></div>
          <div class="metric"><span>Ativas</span><strong>${data.summary.activeOrganizations}</strong><small>Estado operacional</small></div>
          <div class="metric"><span>Em onboarding</span><strong>${data.summary.pendingOnboarding}</strong><small>Aguardam decisão</small></div>
          <div class="metric"><span>Prontas</span><strong>${data.summary.readyForProvisioning}</strong><small>Sem ativação automática</small></div>
        </section>
        <section class="section" id="organizations"><div class="section-heading"><div><h2>Instituições</h2><p>Inventário operacional; dados académicos permanecem isolados.</p></div></div><div class="table-wrap"><table><thead><tr><th>Instituição</th><th>Estado</th><th>Responsável</th><th>Membros</th><th>Cursos</th><th>Gestão</th></tr></thead><tbody>${data.organizations.map(org => `<tr><td><strong>${escapeHtml(org.displayName)}</strong><small>${escapeHtml(org.slug)} · ${escapeHtml(org.organizationId)}</small></td><td>${statusBadge(org.status)}</td><td>${org.ownerCount ? 'Associado' : 'Em falta'}</td><td>${org.memberCount}</td><td>${org.courseCount}</td><td><button class="secondary-button" type="button" data-open-organization="${escapeHtml(org.organizationId)}">${canOperate ? 'Gerir' : 'Consultar'}</button></td></tr>`).join('') || '<tr><td colspan="6" class="empty-state">Nenhuma instituição registada.</td></tr>'}</tbody></table></div></section>
        <section class="section" id="onboarding"><div class="section-heading"><div><h2>Pedidos de onboarding</h2><p>Revisão, provisionamento e ativação são operações separadas.</p></div></div><div class="table-wrap"><table><thead><tr><th>Instituição</th><th>Contacto</th><th>Submissão</th><th>Estado</th><th>Ações</th></tr></thead><tbody>${data.onboardingRequests.map(item => `<tr><td><strong>${escapeHtml(item.displayName)}</strong><small>${escapeHtml(item.requestedSlug)} · ${escapeHtml(item.requestId)}</small></td><td><strong>${escapeHtml(item.contactName)}</strong><small>${escapeHtml(item.contactEmail)}</small></td><td>${escapeHtml(new Date(item.submittedAt).toLocaleDateString('pt-PT'))}</td><td>${statusBadge(item.status)}</td><td class="table-actions"><button class="secondary-button" type="button" data-open-review="${escapeHtml(item.requestId)}">${canReview && item.status !== 'PROVISIONED' ? 'Rever pedido' : 'Consultar'}</button>${canOperate && item.status === 'READY_FOR_PROVISIONING' ? `<button class="primary-button" type="button" data-provision="${escapeHtml(item.requestId)}">Provisionar</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="empty-state">Nenhum pedido recebido.</td></tr>'}</tbody></table></div></section>
        <section class="section" id="editorial-audit"><div class="section-heading"><div><h2>Auditoria editorial</h2><p>Consulta global de estados e decisões. A publicação continua reservada à instituição.</p></div></div>${editorialAudit.enabled ? `<div class="table-wrap"><table><thead><tr><th>Instituição</th><th>Estado</th><th>Entradas</th></tr></thead><tbody>${editorialAudit.counts.map(item => `<tr><td>${escapeHtml(item.organizationSlug)}</td><td>${escapeHtml(editorialStatuses[item.status] || item.status)}</td><td>${Number(item.total) || 0}</td></tr>`).join('') || '<tr><td colspan="3" class="empty-state">Nenhuma entrada editorial.</td></tr>'}</tbody></table></div><h3>Últimos eventos</h3><div class="table-wrap"><table><thead><tr><th>Instituição</th><th>Entrada</th><th>Decisão</th><th>Publicação</th><th>Data</th></tr></thead><tbody>${editorialAudit.events.map(item => `<tr><td>${escapeHtml(item.organizationSlug)}</td><td>${escapeHtml(item.entrySlug)}</td><td>${escapeHtml(editorialActions[item.action] || item.action)}</td><td>${Number(item.publicationNumber) || 0}</td><td>${escapeHtml(new Date(item.createdAt).toLocaleString('pt-PT'))}</td></tr>`).join('') || '<tr><td colspan="5" class="empty-state">Nenhum evento editorial.</td></tr>'}</tbody></table></div>` : '<p class="empty-state">A projeção editorial ainda não foi instalada neste ambiente.</p>'}</section>
      </div></main>
    </div>`;
  document.querySelector('#platformLogout').addEventListener('click', logout);
  syncPlatformNav();
  document.querySelector('#refreshPlatform').addEventListener('click', loadDashboard);
  document.querySelectorAll('[data-open-review]').forEach(button => button.addEventListener('click', () => {
    openOnboardingReview(button.dataset.openReview);
  }));
  document.querySelectorAll('[data-provision]').forEach(button => button.addEventListener('click', () => {
    openProvisionDialog(button.dataset.provision);
  }));
  document.querySelectorAll('[data-open-organization]').forEach(button => button.addEventListener('click', () => {
    openOrganizationDialog(button.dataset.openOrganization);
  }));
}

function managementDialog(title, subtitle, content) {
  const overlay = document.createElement('div');
  overlay.className = 'dialog-overlay';
  overlay.innerHTML = `
    <section class="review-dialog management-dialog" role="dialog" aria-modal="true" aria-labelledby="managementDialogTitle">
      <header class="review-dialog-header"><div><p class="eyebrow">Administração global</p><h2 id="managementDialogTitle">${escapeHtml(title)}</h2><p>${escapeHtml(subtitle)}</p></div><button class="icon-button" type="button" data-close-management aria-label="Fechar">×</button></header>
      <div class="review-dialog-body">${content}</div>
    </section>`;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.querySelectorAll('[data-close-management]').forEach(button => button.addEventListener('click', close));
  overlay.addEventListener('click', event => { if (event.target === overlay) close(); });
  overlay.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
  overlay.querySelector('[data-close-management]')?.focus();
  return overlay;
}

function bindManagementForm(overlay, form, path, method, extra = {}) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const values = Object.fromEntries(new FormData(form).entries());
      await request(path, { method, body: JSON.stringify({ ...values, ...extra }) });
      overlay.remove();
      showToast('Operação concluída e registada na auditoria.');
      await loadDashboard();
    } catch (error) {
      showToast(error.message);
      if (error.code === 'PLATFORM_RECORD_CHANGED') { overlay.remove(); await loadDashboard(); }
    } finally { button.disabled = false; }
  });
}

function openProvisionDialog(requestId) {
  const item = platformData?.onboardingRequests?.find(request => request.requestId === requestId);
  if (!item || item.status !== 'READY_FOR_PROVISIONING') return;
  const overlay = managementDialog('Provisionar instituição', item.displayName, `
    <p class="management-note">Cria uma instituição <strong>suspensa e não publicada</strong>. Não ativa acessos, cursos ou domínios. O primeiro responsável e a ativação exigem ações posteriores.</p>
    <form class="management-form" id="provisionForm">
      <div class="field"><label for="provisionReason">Motivo da decisão</label><textarea id="provisionReason" name="reason" minlength="10" maxlength="2000" required></textarea></div>
      <div class="field"><label for="provisionConfirmation">Confirme o identificador ${escapeHtml(item.requestedSlug)}</label><input id="provisionConfirmation" name="confirmation" autocomplete="off" required></div>
      <div class="review-dialog-actions"><button class="secondary-button" type="button" data-close-management>Cancelar</button><button class="primary-button" type="submit">Criar instituição suspensa</button></div>
    </form>`);
  bindManagementForm(overlay, overlay.querySelector('#provisionForm'),
    `/api/v1/platform/onboarding-requests/${encodeURIComponent(requestId)}/provision`, 'POST',
    { expectedUpdatedAt: item.updatedAt });
}

function openOrganizationDialog(organizationId) {
  const org = platformData?.organizations?.find(item => item.organizationId === organizationId);
  if (!org) return;
  const canManage = Boolean(platformData.provisioningEnabled) && ['GLOBAL_OWNER', 'PLATFORM_ADMIN'].includes(platformData.operator.role);
  const draft = org.draftConfiguration || { features: {}, limits: {}, branding: {}, domains: [] };
  const transitions = {
    ACTIVE: ['SUSPENDED'],
    SUSPENDED: [...(org.ownerCount ? ['ACTIVE'] : []), ...(organizationId === 'ORG-LMTWEBNAIRS' ? [] : ['ARCHIVED'])],
    ARCHIVED: []
  }[org.status] || [];
  const overlay = managementDialog('Gerir instituição', org.displayName, `
    <div class="management-summary"><span>Identificador: <strong>${escapeHtml(org.slug)}</strong></span><span>Estado: ${statusBadge(org.status)}</span><span>Responsáveis ativos: <strong>${Number(org.ownerCount) || 0}</strong></span></div>
    ${canManage && org.status !== 'ARCHIVED' ? `
      <form class="management-form" id="draftConfigurationForm">
        <h3>Configuração em rascunho</h3>
        <p>Esta configuração fica registada para revisão. Não altera acessos, limites reais, domínios públicos nem cobrança.</p>
        <div class="field"><label for="draftFeatures">Funcionalidades (JSON: código e verdadeiro/falso)</label><textarea id="draftFeatures" name="features" spellcheck="false" required>${escapeHtml(JSON.stringify(draft.features || {}, null, 2))}</textarea></div>
        <div class="field"><label for="draftLimits">Limites propostos (JSON: código e número inteiro)</label><textarea id="draftLimits" name="limits" spellcheck="false" required>${escapeHtml(JSON.stringify(draft.limits || {}, null, 2))}</textarea></div>
        <div class="field"><label for="draftBrandName">Nome visual</label><input id="draftBrandName" name="displayName" maxlength="160" value="${escapeHtml(draft.branding?.displayName || '')}"></div>
        <div class="field"><label for="draftLogoUrl">URL HTTPS do logótipo</label><input id="draftLogoUrl" name="logoUrl" type="url" maxlength="500" value="${escapeHtml(draft.branding?.logoUrl || '')}"></div>
        <div class="field"><label for="draftColor">Cor principal (hexadecimal)</label><input id="draftColor" name="primaryColor" pattern="#[0-9A-Fa-f]{6}" placeholder="#00365B" value="${escapeHtml(draft.branding?.primaryColor || '')}"></div>
        <div class="field"><label for="draftDomains">Domínios pretendidos (um por linha, sem protocolo)</label><textarea id="draftDomains" name="domains" spellcheck="false">${escapeHtml((draft.domains || []).join('\n'))}</textarea></div>
        <div class="field"><label for="draftReason">Motivo da alteração</label><textarea id="draftReason" name="reason" minlength="10" maxlength="2000" required></textarea></div>
        <div class="field"><label for="draftConfirmation">Confirme ${escapeHtml(org.slug)}</label><input id="draftConfirmation" name="confirmation" autocomplete="off" required></div>
        <div class="review-dialog-actions"><button class="primary-button" type="submit">Guardar rascunho</button></div>
      </form>` : ''}
    ${canManage && org.status === 'SUSPENDED' && !org.ownerCount ? `
      <form class="management-form" id="firstOwnerForm">
        <h3>Associar primeiro responsável</h3><p>Utilize apenas uma conta ativa cujo email já foi verificado. Nenhuma conta nova será criada para a pessoa.</p>
        <div class="field"><label for="ownerEmail">Email da conta verificada</label><input id="ownerEmail" name="email" type="email" autocomplete="off" required></div>
        <div class="field"><label for="ownerReason">Motivo</label><textarea id="ownerReason" name="reason" minlength="10" maxlength="2000" required></textarea></div>
        <div class="field"><label for="ownerConfirmation">Confirme ${escapeHtml(org.slug)}</label><input id="ownerConfirmation" name="confirmation" autocomplete="off" required></div>
        <div class="review-dialog-actions"><button class="primary-button" type="submit">Associar responsável</button></div>
      </form>` : ''}
    ${canManage && transitions.length ? `
      <form class="management-form" id="organizationStatusForm">
        <h3>Alterar estado operacional</h3><p>Suspender ou arquivar revoga as sessões institucionais. Os dados e históricos são preservados. Reativar não publica a instituição no catálogo.</p>
        <div class="field"><label for="organizationTargetStatus">Novo estado</label><select id="organizationTargetStatus" name="status" required>${transitions.map(status => `<option value="${status}">${escapeHtml(statusLabels[status])}</option>`).join('')}</select></div>
        <div class="field"><label for="organizationReason">Motivo</label><textarea id="organizationReason" name="reason" minlength="10" maxlength="2000" required></textarea></div>
        <div class="field"><label for="organizationConfirmation">Confirme ${escapeHtml(org.slug)}</label><input id="organizationConfirmation" name="confirmation" autocomplete="off" required></div>
        <div class="review-dialog-actions"><button class="primary-button" type="submit">Guardar novo estado</button></div>
      </form>` : ''}
    ${!canManage || (!transitions.length && (org.ownerCount || org.status !== 'SUSPENDED')) ? '<p class="management-note">Não existem ações disponíveis para esta instituição no estado atual.</p>' : ''}`);
  const path = `/api/v1/platform/organizations/${encodeURIComponent(organizationId)}`;
  const extra = { expectedUpdatedAt: org.updatedAt };
  const ownerForm = overlay.querySelector('#firstOwnerForm');
  const statusForm = overlay.querySelector('#organizationStatusForm');
  const draftForm = overlay.querySelector('#draftConfigurationForm');
  if (ownerForm) bindManagementForm(overlay, ownerForm, `${path}/first-owner`, 'POST', extra);
  if (statusForm) bindManagementForm(overlay, statusForm, `${path}/status`, 'PATCH', extra);
  if (draftForm) draftForm.addEventListener('submit', async event => {
    event.preventDefault();
    const button = draftForm.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const values = Object.fromEntries(new FormData(draftForm).entries());
      const features = JSON.parse(values.features);
      const limits = JSON.parse(values.limits);
      if (!features || Array.isArray(features) || typeof features !== 'object' ||
          !limits || Array.isArray(limits) || typeof limits !== 'object') {
        throw new Error('Funcionalidades e limites devem ser objetos JSON.');
      }
      const branding = Object.fromEntries(['displayName', 'logoUrl', 'primaryColor']
        .filter(key => values[key]?.trim()).map(key => [key, values[key].trim()]));
      const domains = values.domains.split(/\r?\n/).map(value => value.trim()).filter(Boolean);
      await request(`${path}/draft-configuration`, {
        method: 'PATCH', body: JSON.stringify({ features, limits, branding, domains,
          reason: values.reason, confirmation: values.confirmation, ...extra })
      });
      overlay.remove();
      showToast('Rascunho guardado e registado na auditoria.');
      await loadDashboard();
    } catch (error) {
      showToast(error instanceof SyntaxError ? 'Verifique a sintaxe JSON das funcionalidades e dos limites.' : error.message);
      if (error.code === 'PLATFORM_RECORD_CHANGED') { overlay.remove(); await loadDashboard(); }
    } finally { button.disabled = false; }
  });
}

function detailValue(value, fallback = 'Não informado') {
  return escapeHtml(value || fallback);
}

function openOnboardingReview(requestId) {
  const item = platformData?.onboardingRequests?.find(request => request.requestId === requestId);
  if (!item) return;
  const canReview = ['GLOBAL_OWNER', 'PLATFORM_ADMIN'].includes(platformData.operator.role);
  const terminal = ['REJECTED', 'CANCELLED', 'PROVISIONED'].includes(item.status);
  const overlay = document.createElement('div');
  overlay.className = 'dialog-overlay';
  overlay.innerHTML = `
    <section class="review-dialog" role="dialog" aria-modal="true" aria-labelledby="reviewDialogTitle">
      <header class="review-dialog-header">
        <div><p class="eyebrow">Pedido ${escapeHtml(item.requestId)}</p><h2 id="reviewDialogTitle">${escapeHtml(item.displayName)}</h2><p>${escapeHtml(item.requestedSlug)}</p></div>
        <button class="icon-button" type="button" data-close-review aria-label="Fechar revisão">×</button>
      </header>
      <div class="review-dialog-body">
        <section class="review-summary" aria-label="Dados da candidatura">
          <div><span>Nome legal</span><strong>${detailValue(item.legalName)}</strong></div>
          <div><span>País</span><strong>${detailValue(item.countryCode)}</strong></div>
          <div><span>Responsável</span><strong>${detailValue(item.contactName)}</strong></div>
          <div><span>Email</span><strong>${detailValue(item.contactEmail)}</strong></div>
          <div><span>Telefone</span><strong>${detailValue(item.contactPhone)}</strong></div>
          <div><span>Website</span><strong>${detailValue(item.websiteUrl)}</strong></div>
          <div><span>Plano</span><strong>${detailValue(item.planCode)}</strong></div>
          <div><span>Submissão</span><strong>${escapeHtml(new Date(item.submittedAt).toLocaleString('pt-PT'))}</strong></div>
        </section>
        <section class="applicant-notes"><span>Contexto apresentado</span><p>${detailValue(item.applicantNotes, 'Sem observações adicionais.')}</p></section>
        <form id="onboardingReviewForm" class="review-form">
          <div class="field"><label for="reviewStatus">Decisão</label><select id="reviewStatus" name="status" ${!canReview || terminal ? 'disabled' : ''}>${reviewOptions(item.status)}</select></div>
          <fieldset class="review-checklist" ${!canReview || terminal ? 'disabled' : ''}>
            <legend>Checklist de prontidão</legend>
            ${Object.entries(reviewChecklistLabels).map(([key, label]) => `<label><input type="checkbox" name="${key}" ${item.reviewChecklist?.[key] ? 'checked' : ''}><span>${escapeHtml(label)}</span></label>`).join('')}
          </fieldset>
          <div class="field field-wide"><label for="reviewNotes">Notas da revisão</label><textarea id="reviewNotes" name="reviewNotes" maxlength="4000" ${!canReview || terminal ? 'readonly' : ''}>${escapeHtml(item.reviewNotes || '')}</textarea><small>Obrigatórias ao pedir informação, rejeitar ou cancelar.</small></div>
          <div class="readiness-confirmation" id="readinessConfirmation" hidden>
            <strong>Separação de responsabilidades</strong>
            <p>Esta decisão apenas prepara o pedido. Não cria instituição, utilizadores, domínios ou convites.</p>
            <label class="field"><span>Confirme o identificador <b>${escapeHtml(item.requestedSlug)}</b></span><input name="readinessConfirmation" autocomplete="off"></label>
          </div>
          <div class="review-dialog-actions">
            <button class="secondary-button" type="button" data-close-review>Fechar</button>
            ${canReview && !terminal ? '<button class="primary-button" type="submit">Guardar decisão</button>' : ''}
          </div>
        </form>
      </div>
    </section>`;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.querySelectorAll('[data-close-review]').forEach(button => button.addEventListener('click', close));
  overlay.addEventListener('click', event => { if (event.target === overlay) close(); });
  overlay.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
  const form = overlay.querySelector('#onboardingReviewForm');
  const status = overlay.querySelector('#reviewStatus');
  const confirmation = overlay.querySelector('#readinessConfirmation');
  const syncDecision = () => { confirmation.hidden = status?.value !== 'READY_FOR_PROVISIONING'; };
  status?.addEventListener('change', syncDecision);
  syncDecision();
  form?.addEventListener('submit', event => reviewOnboarding(event, item, overlay));
  overlay.querySelector('[data-close-review]')?.focus();
}

async function reviewOnboarding(event, item, overlay) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const values = new FormData(form);
    const reviewChecklist = Object.fromEntries(Object.keys(reviewChecklistLabels).map(key => [key, values.has(key)]));
    await request(`/api/v1/platform/onboarding-requests/${encodeURIComponent(item.requestId)}`, {
      method: 'PATCH', body: JSON.stringify({
        status: values.get('status'),
        reviewNotes: values.get('reviewNotes'),
        reviewChecklist,
        expectedUpdatedAt: item.updatedAt,
        readinessConfirmation: values.get('readinessConfirmation') || ''
      })
    });
    overlay.remove();
    showToast('Decisão de onboarding guardada.');
    await loadDashboard();
  } catch (error) {
    showToast(error.message);
    if (error.code === 'ONBOARDING_REQUEST_CHANGED') {
      overlay.remove();
      await loadDashboard();
    }
  }
  finally { button.disabled = false; }
}

async function loadDashboard() {
  try {
    const data = await request('/api/v1/platform/dashboard');
    renderDashboard(data);
  } catch (error) {
    if (['INVALID_PLATFORM_SESSION', 'PLATFORM_SESSION_EXPIRED', 'PLATFORM_ACCESS_REVOKED'].includes(error.code)) {
      sessionStorage.removeItem(TOKEN_KEY);
      renderEntry();
      showToast(error.message);
      return;
    }
    throw error;
  }
}

async function logout() {
  try { await request('/api/v1/platform/auth/sessions/current', { method: 'DELETE' }); } catch (_) {}
  sessionStorage.removeItem(TOKEN_KEY);
  renderEntry();
}

if (sessionStorage.getItem(TOKEN_KEY)) loadDashboard().catch(error => { renderEntry(); showToast(error.message); });
else renderEntry();
