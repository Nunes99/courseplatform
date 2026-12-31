import { escapeHtml, setBusy, showToast } from '../utils.js';


function template(profile) {
  const published = profile.listingStatus === 'PUBLISHED';
  return `
    <section class="brand-settings-panel institution-profile-panel" aria-labelledby="institutionProfileTitle">
      <div class="institution-profile-head">
        <div>
          <h2 id="institutionProfileTitle">${escapeHtml(profile.displayName)}</h2>
          <p>${published
            ? 'As alterações guardadas ficam logo visíveis no perfil público.'
            : 'O perfil só fica visível depois de ser publicado.'}</p>
        </div>
        <span class="status-pill ${published ? 'status-active' : 'status-inactive'}">${published ? 'Publicado' : 'Não publicado'}</span>
      </div>
      <form id="institutionProfileForm" class="form-stack">
        <label><span>Frase de apresentação</span>
          <input name="headline" maxlength="160" value="${escapeHtml(profile.headline)}"></label>
        <label><span>Descrição</span>
          <textarea name="description" rows="6" maxlength="2000">${escapeHtml(profile.description)}</textarea>
          <small>Obrigatória para publicar.</small></label>
        <label><span>Sítio da instituição</span>
          <input name="websiteUrl" type="url" maxlength="500" placeholder="https://" value="${escapeHtml(profile.websiteUrl)}"></label>
        <div class="brand-logo-actions">
          <button class="button button-primary" type="submit">Guardar perfil</button>
          <button class="button button-secondary" type="button" data-listing>${published ? 'Retirar da lista pública' : 'Guardar e publicar'}</button>
          ${published ? `<a class="button button-secondary" href="/instituicoes/${encodeURIComponent(profile.slug)}" target="_blank" rel="noopener">Ver perfil público</a>` : ''}
        </div>
      </form>
    </section>
  `;
}


export async function renderInstitutionProfile(container, api) {
  if (!container) return;
  container.innerHTML = '<p class="empty-note" role="status">A carregar o perfil…</p>';
  try {
    const result = await api.institutionProfile();
    show(container, api, result.profile);
  } catch (error) {
    container.innerHTML = `<div class="brand-settings-panel" role="alert"><p>${escapeHtml(error.message)}</p>
      <button class="button button-secondary" type="button">Tentar novamente</button></div>`;
    container.querySelector('button').addEventListener('click', () => renderInstitutionProfile(container, api));
  }
}


function show(container, api, initialProfile, unsaved = {}) {
  let profile = initialProfile;
  let busy = false;
  container.innerHTML = template(profile);
  const form = container.querySelector('form');
  Object.entries(unsaved).forEach(([name, value]) => { form.elements[name].value = value; });

  const save = async () => {
    const values = Object.fromEntries(new FormData(form));
    ({ profile } = await api.institutionUpdateProfile({ ...values, expectedUpdatedAt: profile.updatedAt }));
  };
  // Em caso de erro o formulário mantém-se, para não perder o texto escrito.
  const run = async (button, operation, message, keepUnsaved = false) => {
    if (busy || (!keepUnsaved && !form.reportValidity())) return;
    busy = true;
    setBusy(button, true, 'A guardar…');
    try {
      await operation();
      show(container, api, profile, keepUnsaved ? Object.fromEntries(new FormData(form)) : {});
      showToast(message, 'success');
    } catch (error) {
      showToast(error.message, 'error');
      setBusy(button, false);
      busy = false;
    }
  };

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    run(form.querySelector('[type="submit"]'), save, 'Perfil guardado.');
  });
  const listing = form.querySelector('[data-listing]');
  listing.addEventListener('click', () => {
    if (profile.listingStatus === 'PUBLISHED') {
      if (!window.confirm('Retirar a instituição? O perfil e os cursos deixam de aparecer no catálogo público.')) return;
      run(listing, async () => {
        ({ profile } = await api.institutionSetListing('HIDE', profile.updatedAt));
      }, 'Instituição retirada da lista pública.', true);
      return;
    }
    run(listing, async () => {
      await save();
      ({ profile } = await api.institutionSetListing('PUBLISH', profile.updatedAt));
    }, 'Perfil publicado.');
  });
}
