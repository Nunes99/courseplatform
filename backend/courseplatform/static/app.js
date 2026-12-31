import { CoursePlatformApi, ApiError } from './api.js';
import { ChatWorkspace } from './chat.js';
import { certificateWorkloadLabel, professionalCertificateTemplate } from './professional-certificate.js';
import { isDashboardRoute, parseStudentRoute } from './student/routes.js';
import { focusPageHeading, installAccessibility } from './accessibility.js';
import {
  applyBrandFavicon,
  debounce,
  escapeHtml,
  formatBytes,
  formatDate,
  formatDuration,
  parseSelectedOptions,
  renderMath,
  reportHeight,
  safeHtml,
  setBusy,
  showToast,
  statusClass,
  statusLabel
} from './utils.js';

const config = window.COURSE_PLATFORM_CONFIG;
const root = document.querySelector('#app');
const headerUser = document.querySelector('#headerUser');
const logoutButton = document.querySelector('#logoutButton');
const themeToggle = document.querySelector('#themeToggle');
const mobileMenuButton = document.querySelector('#mobileMenuButton');
const mobileMenu = document.querySelector('#mobileMenu');
const mobileThemeButton = document.querySelector('#mobileThemeButton');
const mobileLogoutButton = document.querySelector('#mobileLogoutButton');
const mobileNotificationButton = document.querySelector('#mobileNotificationButton');
const mobileChatButton = document.querySelector('#mobileChatButton');
const platformName = config.appName || 'LMTWEBNAIRS Summer School 2026';
installAccessibility();
const lucideIconsBase = 'https://api.iconify.design/lucide';
const lucideIconAliases = Object.freeze({
  'admin-settings-male': 'settings',
  'bar-chart': 'chart-no-axes-combined',
  'book-shelf': 'book-open',
  'cancel': 'circle-x',
  'certificate': 'award',
  'checked-checkbox': 'check-square',
  'classroom': 'layout-dashboard',
  'combo-chart': 'chart-no-axes-combined',
  'conference-call': 'user-round-check',
  'diploma': 'award',
  'documents': 'file-text',
  'graduation-cap': 'graduation-cap',
  'help': 'circle-help',
  'inbox': 'clipboard-list',
  'inspection': 'clipboard-check',
  'key': 'key-round',
  'lock': 'lock-keyhole',
  'ok': 'circle-check',
  'open-book': 'book-open',
  'picture': 'image',
  'reading': 'play-circle',
  'student-male': 'users',
  'survey': 'clipboard-list',
  'task-completed': 'clipboard-check',
  'time': 'clock-3',
  'time-machine': 'history',
  'upload-to-cloud': 'upload',
  'user-male-circle': 'circle-user-round',
  'video-playlist': 'video'
});
const blueIcon = '00365b';
const accentIcon = '1473c8';
const sidebarIcon = '82c8ff';

function deadlineTimestamp(value) {
  if (!value) return Number.NaN;
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(String(value))
    ? `${value}T23:59:59.999`
    : value;
  return new Date(normalized).getTime();
}

function firstFutureDate(...values) {
  const now = Date.now();
  return values.find((value) => {
    const timestamp = deadlineTimestamp(value);
    return Number.isFinite(timestamp) && timestamp >= now;
  }) || '';
}

let api;
const state = {
  dashboard: null,
  organizationName: '',
  myCourses: [],
  selectedCourseId: localStorage.getItem('courseSelectedCourseId') || config.courseId || '',
  selectedEnrollmentId: localStorage.getItem('courseSelectedEnrollmentId') || '',
  lesson: null,
  attempt: null,
  attemptData: null,
  media: {
    logoUrl: '',
    videos: []
  },
  certifications: null,
  notifications: {
    items: [],
    unreadCount: 0,
    total: 0
  },
  chat: {
    unreadCount: 0
  },
  notificationChannelInfo: null,
  push: {
    configuration: null,
    subscriptionCount: 0,
    subscribedOnDevice: false
  },
  telegramLinkToken: '',
  telegramLinkUrl: '',
  timerId: null,
  pollId: null,
  lessonQuery: '',
  notificationPollId: null,
  presencePollId: null
};

function resetStudentAccountState({ clearSelection = false } = {}) {
  clearTimers();
  api?.clearCache?.();
  state.dashboard = null;
  state.organizationName = '';
  state.myCourses = [];
  state.lesson = null;
  state.attempt = null;
  state.attemptData = null;
  state.certifications = null;
  state.notifications = { items: [], unreadCount: 0, total: 0 };
  state.chat.unreadCount = 0;
  state.notificationChannelInfo = null;

  if (clearSelection) {
    state.selectedCourseId = config.courseId || '';
    state.selectedEnrollmentId = '';
    localStorage.removeItem('courseSelectedCourseId');
    localStorage.removeItem('courseSelectedEnrollmentId');
  }
}

// Uma resposta lenta não pode substituir a página que a pessoa abriu entretanto.
let currentView = 0;
function beginView() {
  currentView += 1;
  const view = currentView;
  return () => view === currentView;
}

let deferredInstallPrompt = null;
let activeChatWorkspace = null;
let pwaRegistration = null;
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  if (document.querySelector('#installAppDialog')) {
    document.querySelector('#installAppDialog .dialog-close')?.click();
    window.setTimeout(showInstallAppDialog, 0);
  }
});
window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  localStorage.setItem('coursePlatformAppInstalled', 'true');
  document.querySelector('#pushRecommendation')?.remove();
  document.querySelector('#installAppDialog .dialog-close')?.click();
  window.setTimeout(() => {
    if (api?.hasStudentSession() && !state.push.subscribedOnDevice) {
      showPushActivationDialog({ afterInstall: true });
    }
  }, 350);
});

initialize().catch((error) => {
  console.error(error);
  renderConfigurationError(error);
});

async function initialize() {
  initializeThemeToggle();

  try {
    api = new CoursePlatformApi(config);
  } catch (error) {
    renderConfigurationError(error);
    return;
  }

  await initializePwa();

  setMediaConfig(localMediaConfig());
  applyBrandLogo();

  headerUser.addEventListener('click', openProfileFromHeader);
  document.addEventListener('error', handleProfilePhotoError, true);
  initializeMobileMenu();
  document.body.classList.toggle('sidebar-collapsed', localStorage.getItem('lssSidebarCollapsed') === 'true');
  root.addEventListener('click', (event) => {
    const toggle = event.target.closest('[data-sidebar-toggle]');
    if (!toggle) return;
    const collapsed = document.body.classList.toggle('sidebar-collapsed');
    localStorage.setItem('lssSidebarCollapsed', String(collapsed));
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.setAttribute('aria-label', collapsed ? 'Expandir menu lateral' : 'Recolher menu lateral');
    toggle.title = collapsed ? 'Expandir menu lateral' : 'Recolher menu lateral';
    const label = toggle.querySelector('span');
    if (label) label.textContent = collapsed ? 'Expandir menu' : 'Recolher menu';
  });
  root.addEventListener('submit', (event) => {
    if (!event.target.matches('[data-lesson-search]')) return;
    event.preventDefault();
    state.lessonQuery = new FormData(event.target).get('q').trim();
    if (location.hash === '#/lessons') route();
    else location.hash = '#/lessons';
  });
  window.addEventListener('beforeunload', (event) => {
    if (!unsavedAnswers.size) return;
    event.preventDefault();
    event.returnValue = '';
  });
  logoutButton.addEventListener('click', logout);
  mobileLogoutButton?.addEventListener('click', logout);
  window.addEventListener('hashchange', route);
  window.addEventListener('storage', (event) => {
    if (event.key === 'courseSessionToken' && event.oldValue !== event.newValue) {
      window.location.reload();
    }
  });
  window.addEventListener('message', (event) => {
    if (event.data?.source === 'tilda-parent' && event.data?.type === 'request-resize') {
      reportHeight();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && api?.hasStudentSession()) {
      refreshAllUnreadIndicators();
    }
  });
  if (window.ResizeObserver) {
    new ResizeObserver(reportHeight).observe(document.body);
  }

  if (!api.hasStudentSession()) {
    await route();
    loadPublicMediaConfig().then(applyBrandLogo);
    return;
  }

  try {
    const session = await api.currentStudentSession();
    state.organizationName = session.organization?.displayName || '';
  } catch (error) {
    if (
      error instanceof ApiError
      && ['INVALID_SESSION', 'SESSION_EXPIRED', 'SESSION_REQUIRED', 'ORGANIZATION_ACCESS_REVOKED'].includes(error.code)
    ) {
      api.clearStudentSession();
      resetStudentAccountState({ clearSelection: true });
      await route();
      loadPublicMediaConfig().then(applyBrandLogo);
      return;
    }
    throw error;
  }

  startPresenceHeartbeat();
  await route();
}

function showCatalogReturnLink() {
  const returnTo = new URLSearchParams(location.search).get('returnTo') || '';
  if (!/^\/instituicoes\/[a-z0-9]+(?:-[a-z0-9]+)*\/cursos\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(returnTo)) return;
  root.querySelector('.catalog-return-banner')?.remove();
  const banner = document.createElement('div');
  banner.className = 'catalog-return-banner';
  banner.setAttribute('role', 'status');
  const label = document.createElement('span');
  label.textContent = 'A sua sessão está ativa. Pode voltar ao curso que estava a consultar.';
  const link = document.createElement('a');
  link.href = returnTo;
  link.textContent = 'Voltar ao curso';
  banner.append(label, link);
  root.prepend(banner);
}

function startPresenceHeartbeat() {
  window.clearInterval(state.presencePollId);
  const heartbeat = () => {
    if (document.hidden || !api?.hasStudentSession()) return;
    api.updatePresence(activeChatWorkspace?.activeRoom?.roomId || '').catch(() => {});
  };
  heartbeat();
  state.presencePollId = window.setInterval(heartbeat, 30000);
}

function isStandaloneApp() {
  return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

function setMobileHeaderActionsVisible(visible) {
  if (mobileNotificationButton) mobileNotificationButton.hidden = !visible;
  if (mobileChatButton) mobileChatButton.hidden = !visible;
}

function unifiedUnreadCount() {
  return Math.max(0, Number(state.notifications.unreadCount || 0))
    + Math.max(0, Number(state.chat.unreadCount || 0));
}

async function syncApplicationBadge() {
  const count = unifiedUnreadCount();
  try {
    if (count && 'setAppBadge' in navigator) await navigator.setAppBadge(Math.min(count, 999));
    else if (!count && 'clearAppBadge' in navigator) await navigator.clearAppBadge();
  } catch {
    // Some systems expose the API before the application is installed.
  }
  try {
    navigator.serviceWorker?.controller?.postMessage({ type: 'SET_APP_BADGE', count });
  } catch {
    // The page-level API above remains the primary path.
  }
}

function isAppInstallationKnown() {
  return isStandaloneApp() || localStorage.getItem('coursePlatformAppInstalled') === 'true';
}

function isIosDevice() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent) || (
    navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1
  );
}

function supportsWebPush() {
  return window.isSecureContext
    && 'serviceWorker' in navigator
    && 'PushManager' in window
    && 'Notification' in window;
}

async function initializePwa() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return null;
  try {
    const registration = await navigator.serviceWorker.register('./sw.js', { scope: './' });
    pwaRegistration = registration;
    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data?.type === 'PUSH_RECEIVED' && api?.hasStudentSession()) {
        refreshAllUnreadIndicators();
      }
    });
    return registration;
  } catch (error) {
    console.warn('Não foi possível registar o service worker.', error);
    return null;
  }
}

async function availableServiceWorkerRegistration(timeoutMs = 2500) {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return null;
  if (pwaRegistration?.active) return pwaRegistration;

  try {
    const existing = await navigator.serviceWorker.getRegistration('./');
    if (existing?.active) {
      pwaRegistration = existing;
      return existing;
    }
  } catch {
    return null;
  }

  let timeoutId;
  try {
    const registration = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((resolve) => {
        timeoutId = window.setTimeout(() => resolve(null), timeoutMs);
      })
    ]);
    if (registration) pwaRegistration = registration;
    return registration || null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

function urlBase64ToUint8Array(value) {
  const padding = '='.repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  return Uint8Array.from([...raw].map((character) => character.charCodeAt(0)));
}

async function refreshPushState(serverState = null) {
  if (!api?.hasStudentSession()) return state.push;
  const result = serverState || await api.pushConfiguration();
  state.push.configuration = result.pushConfiguration || {};
  state.push.subscriptionCount = Number(result.subscriptionCount || 0);
  state.push.subscribedOnDevice = false;
  if (supportsWebPush()) {
    try {
      const registration = await availableServiceWorkerRegistration();
      state.push.subscribedOnDevice = Boolean(
        registration && await registration.pushManager.getSubscription()
      );
    } catch {
      state.push.subscribedOnDevice = false;
    }
  }
  return state.push;
}

function pushDeviceLabel() {
  const platform = navigator.userAgentData?.platform || navigator.platform || 'Dispositivo';
  return `${platform} · navegador web`.slice(0, 120);
}

async function enablePushNotifications(button = null) {
  if (!supportsWebPush()) {
    showToast('Este navegador não suporta notificações Push ou a página não utiliza HTTPS.', 'error');
    return false;
  }
  if (isIosDevice() && !isStandaloneApp()) {
    showToast('No iPhone ou iPad, guarde primeiro a aplicação no ecrã principal e abra-a pelo novo ícone.', 'error');
    maybeShowPushRecommendation(true);
    return false;
  }
  const configuration = state.push.configuration || (await refreshPushState()).configuration || {};
  if (!configuration.configured || !configuration.publicKey) {
    showToast('As notificações Push ainda não estão configuradas pela administração.', 'error');
    return false;
  }
  if (Notification.permission === 'denied') {
    showToast('As notificações estão bloqueadas nas definições do navegador deste dispositivo.', 'error');
    return false;
  }
  setBusy(button, true, 'A ativar...');
  try {
    const permission = Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission();
    if (permission !== 'granted') {
      showToast('A autorização para notificações não foi concedida.', 'error');
      return false;
    }
    const registration = await navigator.serviceWorker.ready;
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(configuration.publicKey)
      });
    }
    await api.subscribePush(subscription.toJSON(), pushDeviceLabel());
    state.push.subscribedOnDevice = true;
    state.push.subscriptionCount = Math.max(1, state.push.subscriptionCount + 1);
    localStorage.setItem('coursePlatformPushEnabled', 'true');
    document.querySelector('#pushRecommendation')?.remove();
    showToast('Notificações Push ativadas neste dispositivo.', 'success');
    return true;
  } catch (error) {
    handleError(error);
    return false;
  } finally {
    setBusy(button, false);
  }
}

async function disablePushNotifications(button = null) {
  if (!supportsWebPush()) return false;
  setBusy(button, true, 'A desativar...');
  try {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    if (subscription) {
      await api.unsubscribePush(subscription.endpoint);
      await subscription.unsubscribe();
    }
    state.push.subscribedOnDevice = false;
    state.push.subscriptionCount = Math.max(0, state.push.subscriptionCount - 1);
    localStorage.removeItem('coursePlatformPushEnabled');
    showToast('Notificações Push desativadas neste dispositivo.', 'success');
    return true;
  } catch (error) {
    handleError(error);
    return false;
  } finally {
    setBusy(button, false);
  }
}

function installGuidanceSteps(hasNativePrompt, iosDevice) {
  if (hasNativePrompt) {
    return [
      ['shield-check', 'Confirme a instalação', 'Toque em “Continuar e instalar” e confirme na janela segura do navegador.'],
      ['panel-top-open', 'Abra pelo novo ícone', 'A aplicação ficará disponível no ecrã principal ou no menu de aplicações.'],
      ['bell-ring', 'Ative as notificações', 'Depois de abrir a aplicação, autorize avisos de módulos, prazos e avaliações.']
    ];
  }
  if (iosDevice) {
    return [
      ['share-2', 'Abra o menu Partilhar', 'No Safari, toque no ícone de partilha da barra do navegador.'],
      ['square-plus', 'Adicione ao ecrã principal', 'Deslize as opções e escolha “Adicionar ao ecrã principal”.'],
      ['app-window', 'Confirme e abra', 'Toque em “Adicionar” e depois abra a plataforma pelo novo ícone.']
    ];
  }
  return [
    ['menu', 'Abra o menu do navegador', 'Toque no menu ⋮ ou no ícone de instalação junto à barra de endereço.'],
    ['download', 'Escolha instalar', 'Selecione “Instalar aplicação” ou “Adicionar ao ecrã principal”.'],
    ['app-window', 'Confirme e abra', 'Conclua a confirmação do navegador e use o novo ícone da plataforma.']
  ];
}

function showInstallAppDialog() {
  document.querySelector('#installAppDialog .dialog-close')?.click();
  const previousFocus = document.activeElement;
  const hasNativePrompt = Boolean(deferredInstallPrompt);
  const iosDevice = isIosDevice();
  const steps = installGuidanceSteps(hasNativePrompt, iosDevice);
  const overlay = document.createElement('div');
  overlay.id = 'installAppDialog';
  overlay.className = 'dialog-overlay dialog-overlay-elevated install-app-dialog-overlay';
  overlay.innerHTML = `
    <section class="dialog-card install-app-dialog" role="dialog" aria-modal="true" aria-labelledby="installAppDialogTitle" aria-describedby="installAppDialogDescription">
      <button class="dialog-close install-app-dialog-close" type="button" aria-label="Fechar instruções">Fechar</button>
      <header class="install-app-dialog-header">
        <span class="install-app-dialog-mark" aria-hidden="true"><img src="./assets/app-icon-192.png" alt=""></span>
        <div>
          <p class="eyebrow">Aplicação web</p>
          <h2 id="installAppDialogTitle">Guarde a plataforma no ecrã principal</h2>
          <p id="installAppDialogDescription">Tenha acesso rápido aos cursos e prepare este dispositivo para receber notificações importantes.</p>
        </div>
      </header>
      <div class="install-app-benefits" aria-label="Vantagens da instalação">
        <span><img src="${iconUrl('zap', blueIcon)}" alt=""> Acesso rápido</span>
        <span><img src="${iconUrl('maximize-2', blueIcon)}" alt=""> Experiência em ecrã completo</span>
        <span><img src="${iconUrl('bell-ring', blueIcon)}" alt=""> Avisos no dispositivo</span>
      </div>
      <ol class="install-app-steps">
        ${steps.map(([icon, title, description], index) => `
          <li>
            <span class="install-app-step-number">${index + 1}</span>
            <span class="install-app-step-icon" aria-hidden="true"><img src="${iconUrl(icon, accentIcon)}" alt=""></span>
            <span><strong>${escapeHtml(title)}</strong><small>${escapeHtml(description)}</small></span>
          </li>
        `).join('')}
      </ol>
      <div class="install-app-dialog-note">
        <img src="${iconUrl(hasNativePrompt ? 'shield-check' : 'info', accentIcon)}" alt="">
        <span>${hasNativePrompt
          ? 'A instalação só começa depois da sua confirmação e utiliza a janela oficial do navegador.'
          : iosDevice
            ? 'Por segurança, o iPhone e o iPad exigem estes passos no menu do Safari; uma página não pode executá-los automaticamente.'
            : 'Se a opção não aparecer, confirme que está a utilizar HTTPS e procure o ícone de instalação na barra de endereço.'}</span>
      </div>
      <p class="install-app-dialog-status" role="status" aria-live="polite" hidden></p>
      <div class="dialog-actions install-app-dialog-actions">
        <button class="button button-secondary" type="button" data-install-app-cancel>Agora não</button>
        <button class="button button-primary" type="button" data-install-app-confirm>
          ${hasNativePrompt ? 'Continuar e instalar' : 'Entendi como instalar'}
        </button>
      </div>
    </section>
  `;
  document.body.appendChild(overlay);

  const closeDialog = () => {
    document.removeEventListener('keydown', handleDialogKeydown);
    overlay.remove();
    if (previousFocus?.isConnected && typeof previousFocus.focus === 'function') previousFocus.focus();
  };
  const handleDialogKeydown = (event) => {
    if (event.key === 'Escape') closeDialog();
    if (event.key !== 'Tab') return;
    const focusable = [...overlay.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])')];
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  document.addEventListener('keydown', handleDialogKeydown);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) closeDialog();
  });
  overlay.querySelector('.dialog-close')?.addEventListener('click', closeDialog);
  overlay.querySelector('[data-install-app-cancel]')?.addEventListener('click', closeDialog);
  const confirmButton = overlay.querySelector('[data-install-app-confirm]');
  confirmButton?.addEventListener('click', async () => {
    if (!hasNativePrompt || !deferredInstallPrompt) {
      closeDialog();
      return;
    }
    const status = overlay.querySelector('.install-app-dialog-status');
    setBusy(confirmButton, true, 'A abrir confirmação...');
    try {
      const prompt = deferredInstallPrompt;
      await prompt.prompt();
      const choice = await prompt.userChoice;
      deferredInstallPrompt = null;
      if (choice.outcome === 'accepted') {
        localStorage.setItem('coursePlatformAppInstalled', 'true');
        closeDialog();
        showToast('Aplicação instalada. Abra-a pelo novo ícone e ative as notificações.', 'success');
        return;
      }
      if (status) {
        status.hidden = false;
        status.textContent = 'A instalação foi cancelada. Pode tentar novamente através do menu do navegador.';
      }
    } catch (error) {
      if (status) {
        status.hidden = false;
        status.textContent = 'O navegador não conseguiu abrir a instalação automática. Utilize os passos apresentados acima.';
      }
    } finally {
      if (confirmButton.isConnected) setBusy(confirmButton, false);
    }
  });
  requestAnimationFrame(() => confirmButton?.focus());
}

function showPushActivationDialog({ afterInstall = false } = {}) {
  document.querySelector('#pushActivationDialog .dialog-close')?.click();
  if (!supportsWebPush() || !state.push.configuration?.configured || state.push.subscribedOnDevice) return;

  const previousFocus = document.activeElement;
  const permissionBlocked = Notification.permission === 'denied';
  const overlay = document.createElement('div');
  overlay.id = 'pushActivationDialog';
  overlay.className = 'dialog-overlay dialog-overlay-elevated push-activation-dialog-overlay';
  overlay.innerHTML = `
    <section class="dialog-card push-activation-dialog" role="dialog" aria-modal="true" aria-labelledby="pushActivationDialogTitle" aria-describedby="pushActivationDialogDescription">
      <button class="dialog-close push-activation-dialog-close" type="button" aria-label="Fechar recomendação">Fechar</button>
      <header class="push-activation-dialog-header">
        <span class="push-activation-dialog-icon" aria-hidden="true"><img src="${iconUrl(permissionBlocked ? 'bell-off' : 'bell-ring', accentIcon)}" alt=""></span>
        <div>
          <p class="eyebrow">${afterInstall ? 'Aplicação instalada' : 'Não perca atualizações'}</p>
          <h2 id="pushActivationDialogTitle">${permissionBlocked ? 'Desbloqueie as notificações' : 'Ative notificações neste dispositivo'}</h2>
          <p id="pushActivationDialogDescription">${permissionBlocked
            ? 'Este navegador bloqueou os avisos. Altere a permissão do site nas definições do dispositivo para voltar a recebê-los.'
            : 'Receba avisos importantes mesmo quando não estiver com a plataforma aberta.'}</p>
        </div>
      </header>
      <div class="push-activation-topics" aria-label="Atualizações incluídas">
        <span><img src="${iconUrl('book-open', blueIcon)}" alt=""><strong>Novos módulos</strong><small>Conteúdos e exercícios disponíveis.</small></span>
        <span><img src="${iconUrl('clock-3', blueIcon)}" alt=""><strong>Prazos</strong><small>Alterações nos tempos de submissão.</small></span>
        <span><img src="${iconUrl('clipboard-check', blueIcon)}" alt=""><strong>Avaliações</strong><small>Estados, resultados e comentários.</small></span>
      </div>
      <div class="push-activation-privacy">
        <img src="${iconUrl('shield-check', accentIcon)}" alt="">
        <span>${permissionBlocked
          ? 'Abra as definições do navegador ou da aplicação, localize as permissões deste site e selecione “Permitir notificações”. Depois, volte ao perfil.'
          : 'A autorização é válida apenas para este dispositivo. Pode desativá-la a qualquer momento no perfil ou nas definições do navegador.'}</span>
      </div>
      <div class="dialog-actions push-activation-dialog-actions">
        <button class="button button-secondary" type="button" data-push-dialog-later>${permissionBlocked ? 'Fechar' : 'Agora não'}</button>
        ${permissionBlocked ? '' : '<button class="button button-primary" type="button" data-push-dialog-enable>Ativar notificações</button>'}
      </div>
    </section>
  `;
  document.body.appendChild(overlay);

  const closeDialog = () => {
    document.removeEventListener('keydown', handleDialogKeydown);
    overlay.remove();
    if (previousFocus?.isConnected && typeof previousFocus.focus === 'function') previousFocus.focus();
  };
  const handleDialogKeydown = (event) => {
    if (event.key === 'Escape') closeDialog();
    if (event.key !== 'Tab') return;
    const focusable = [...overlay.querySelectorAll('button:not([disabled]), a[href]')];
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  document.addEventListener('keydown', handleDialogKeydown);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) closeDialog();
  });
  overlay.querySelector('.dialog-close')?.addEventListener('click', closeDialog);
  overlay.querySelector('[data-push-dialog-later]')?.addEventListener('click', closeDialog);
  const enableButton = overlay.querySelector('[data-push-dialog-enable]');
  enableButton?.addEventListener('click', async () => {
    if (!await enablePushNotifications(enableButton)) return;
    closeDialog();
    if (location.hash.replace(/^#\/?/, '') === 'profile') await renderProfile();
  });
  requestAnimationFrame(() => (enableButton || overlay.querySelector('[data-push-dialog-later]'))?.focus());
}

function showProfileEngagementPrompt() {
  document.querySelector('#pushRecommendation')?.remove();
  if (!isAppInstallationKnown()) {
    showInstallAppDialog();
    return;
  }
  if (!state.push.subscribedOnDevice) showPushActivationDialog();
}

async function installWebApp() {
  if (isStandaloneApp()) {
    showToast('A aplicação já está aberta a partir do ecrã principal.', 'success');
    return true;
  }
  showInstallAppDialog();
  return false;
}

function maybeShowPushRecommendation(force = false) {
  document.querySelector('#pushRecommendation')?.remove();
  const configuration = state.push.configuration || {};
  const permissionDenied = supportsWebPush() && Notification.permission === 'denied';
  if (!configuration.configured || state.push.subscribedOnDevice || permissionDenied) return;
  const mobile = window.matchMedia('(max-width: 1024px)').matches || isIosDevice();
  if (!mobile && !force) return;
  const dismissedAt = Number(localStorage.getItem('pushRecommendationDismissedAt') || 0);
  if (!force && dismissedAt && Date.now() - dismissedAt < 7 * 24 * 60 * 60 * 1000) return;
  const installed = isStandaloneApp();
  const panel = document.createElement('aside');
  panel.id = 'pushRecommendation';
  panel.className = 'push-recommendation';
  panel.setAttribute('aria-label', 'Recomendação de notificações');
  panel.innerHTML = `
    <button class="push-recommendation-close" type="button" aria-label="Fechar recomendação">×</button>
    <div class="push-recommendation-icon"><img src="${iconUrl('bell-ring', accentIcon)}" alt=""></div>
    <div class="push-recommendation-copy">
      <strong>${installed ? 'Ative as notificações' : 'Guarde a aplicação no ecrã principal'}</strong>
      <p>${installed
        ? 'Receba avisos de novos módulos, prazos e avaliações mesmo com a plataforma fechada.'
        : 'Tenha acesso rápido e, depois de abrir pelo novo ícone, ative avisos de módulos, prazos e avaliações.'}</p>
    </div>
    <button class="button button-primary button-small" type="button" data-push-recommendation-action>${installed ? 'Ativar' : 'Guardar aplicação'}</button>
  `;
  document.body.appendChild(panel);
  panel.querySelector('.push-recommendation-close')?.addEventListener('click', () => {
    localStorage.setItem('pushRecommendationDismissedAt', String(Date.now()));
    panel.remove();
  });
  panel.querySelector('[data-push-recommendation-action]')?.addEventListener('click', async (event) => {
    if (installed) {
      await enablePushNotifications(event.currentTarget);
    } else {
      await installWebApp(event.currentTarget);
    }
  });
}

async function saveAnswersBeforeLeaving() {
  if (!unsavedAnswers.size) return true;
  await Promise.all([...root.querySelectorAll('[data-answer-text]')].map(saveTextAnswer));
  return !unsavedAnswers.size
    || window.confirm('Há respostas que não foram guardadas. Sair desta aula e perdê-las?');
}

let currentHash = location.hash;

async function route() {
  if (!await saveAnswersBeforeLeaving()) {
    history.replaceState(null, '', currentHash || '#/');
    return;
  }
  currentHash = location.hash;
  closeMobileMenu();
  const { name: routeName, value: routeValue } = parseStudentRoute(location.hash);

  const accountVerificationToken = consumeAccountVerificationToken();
  if (accountVerificationToken) {
    renderLogin();
    await showAccountVerificationDialog(accountVerificationToken);
    return;
  }

  const passwordResetToken = consumePasswordResetToken();
  if (passwordResetToken) {
    renderLogin();
    showPasswordResetDialog(passwordResetToken);
    return;
  }

  if (!api.hasStudentSession()) {
    renderLogin();
    return;
  }

  setMobileHeaderActionsVisible(true);

  if (routeName !== 'chat') refreshChatUnread();
  if (!['lessons', 'lesson'].includes(routeName)) state.lessonQuery = '';
  const viewBeforeRoute = currentView;

  try {
    if (routeName === 'lesson' && routeValue) {
      await openLesson(routeValue);
      focusPageHeading(root);
      return;
    }

    if (routeName === 'certificate' || routeName === 'certifications') {
      await renderCertifications();
      focusPageHeading(root);
      return;
    }

    if (routeName === 'profile') {
      await renderProfile();
      focusPageHeading(root);
      return;
    }

    if (routeName === 'notifications') {
      await renderNotifications();
      focusPageHeading(root);
      return;
    }

    if (routeName === 'chat') {
      await renderChat(routeValue ? decodeURIComponent(routeValue) : '');
      focusPageHeading(root);
      return;
    }

    if (isDashboardRoute(routeName)) {
      await renderDashboard(routeName);
      showCatalogReturnLink();
      focusPageHeading(root);
      return;
    }

    await renderDashboard('overview');
    showCatalogReturnLink();
    focusPageHeading(root);
  } catch (error) {
    // Só a vista aberta por esta navegação pode mostrar o seu erro.
    if (currentView > viewBeforeRoute + 1) return;
    if (!handleError(error)) renderStudentRouteError();
  }
}

function renderLogin() {
  beginView();
  clearTimers();
  state.notifications = { items: [], unreadCount: 0, total: 0 };
  state.chat.unreadCount = 0;
  syncApplicationBadge();
  document.querySelector('#pushRecommendation')?.remove();
  headerUser.innerHTML = '';
  headerUser.title = '';
  headerUser.removeAttribute('aria-label');
  headerUser.hidden = true;
  if (mobileMenuButton) mobileMenuButton.hidden = true;
  setMobileHeaderActionsVisible(false);
  closeMobileMenu();
  logoutButton.hidden = true;

  root.innerHTML = `
    <section class="auth-shell">
      <div class="auth-card auth-card-modern">
        <div class="auth-card-accent">
          <img src="${iconUrl('graduation-cap', accentIcon)}" alt="">
          <span>Portal académico</span>
        </div>

        <div class="auth-brand-row">
          ${brandSymbolTemplate('brand-mark')}
          <div>
            <p class="eyebrow">LMTWEBNAIRS Summer School</p>
            <h1>Área do estudante</h1>
          </div>
        </div>

        <p class="auth-description">
          Entre na área do participante para acompanhar aulas, exercícios e avaliações num ambiente simples e bem organizado.
        </p>

        <div class="auth-feature-list" aria-label="Recursos da plataforma">
          <span><img src="${iconUrl('open-book', blueIcon)}" alt=""> Aulas</span>
          <span><img src="${iconUrl('task-completed', blueIcon)}" alt=""> Atividades</span>
          <span><img src="${iconUrl('certificate', blueIcon)}" alt=""> Certificado</span>
        </div>

        <form id="loginForm" class="form-stack">
          <label>
            <span>Email</span>
            <input type="email" name="email" autocomplete="email" required
              placeholder="estudante@email.com">
          </label>
          <label>
            <span>Palavra-passe de acesso</span>
            <input type="password" name="accessCode" autocomplete="current-password"
              required placeholder="Introduza a sua palavra-passe">
          </label>
          <button class="button button-primary button-block" type="submit">
            Entrar na plataforma
          </button>
          <button class="text-button login-recovery-link" type="button" id="recoverAccessButton">
            Esqueci a palavra-passe de acesso
          </button>
          <button class="button button-secondary button-block" type="button" id="createAccountButton">
            Criar uma conta
          </button>
        </form>

        <div id="loginError" class="form-message form-message-error" hidden></div>
      </div>
    </section>
  `;

  document.querySelector('#loginForm').addEventListener('submit', login);
  document.querySelector('#recoverAccessButton').addEventListener('click', () => {
    const email = document.querySelector('#loginForm [name="email"]')?.value || '';
    showStudentRecoveryDialog(email);
  });
  document.querySelector('#createAccountButton').addEventListener('click', showStudentRegistrationDialog);
  reportHeight();
}

function showStudentRegistrationDialog() {
  const overlay = document.createElement('div');
  overlay.className = 'dialog-overlay';
  overlay.innerHTML = `
    <div class="dialog-card recovery-dialog" role="dialog" aria-modal="true" aria-labelledby="studentRegistrationTitle">
      <button class="dialog-close" type="button" aria-label="Fechar">x</button>
      <h2 id="studentRegistrationTitle">Criar conta</h2>
      <p class="recovery-note">
        Use os seus dados pessoais. Enviaremos uma ligação de confirmação para ativar a conta.
      </p>
      <form id="studentRegistrationForm" class="form-stack">
        <label>
          <span>Nome completo</span>
          <input type="text" name="fullName" autocomplete="name" minlength="2" maxlength="160" required>
        </label>
        <label>
          <span>Email</span>
          <input type="email" name="email" autocomplete="email" maxlength="320" required
            aria-describedby="studentRegistrationEmailError">
          <small id="studentRegistrationEmailError" class="field-error" role="alert" hidden></small>
        </label>
        <div class="form-grid two-columns">
          <label>
            <span>País</span>
            <input type="text" name="country" autocomplete="country-name" maxlength="100">
          </label>
          <label>
            <span>Organização</span>
            <input type="text" name="organization" autocomplete="organization" maxlength="160">
          </label>
        </div>
        <label>
          <span>Palavra-passe</span>
          <input type="password" name="password" autocomplete="new-password" minlength="8" maxlength="128" required>
        </label>
        <label>
          <span>Confirmar palavra-passe</span>
          <input type="password" name="confirmPassword" autocomplete="new-password" minlength="8" maxlength="128" required>
        </label>
        <div id="studentRegistrationResult" class="recovery-result" role="status" hidden></div>
        <div class="dialog-actions">
          <button class="button button-secondary" type="button" data-cancel-registration>Cancelar</button>
          <button class="button button-primary" type="submit">Criar conta</button>
        </div>
      </form>
    </div>
  `;
  const close = () => overlay.remove();
  document.body.appendChild(overlay);
  overlay.querySelector('.dialog-close').addEventListener('click', close);
  overlay.querySelector('[data-cancel-registration]').addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });
  const emailInput = overlay.querySelector('[name="email"]');
  const emailError = overlay.querySelector('#studentRegistrationEmailError');
  emailInput.addEventListener('input', () => {
    emailInput.setCustomValidity('');
    emailInput.removeAttribute('aria-invalid');
    emailError.hidden = true;
    emailError.textContent = '';
  });
  overlay.querySelector('#studentRegistrationForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    const resultBox = form.querySelector('#studentRegistrationResult');
    const values = Object.fromEntries(new FormData(form));
    emailInput.setCustomValidity('');
    emailInput.removeAttribute('aria-invalid');
    emailError.hidden = true;
    emailError.textContent = '';
    resultBox.hidden = true;
    resultBox.classList.remove('is-error');
    setBusy(button, true, 'A criar...');
    try {
      const result = await api.registerStudentAccount(values);
      resultBox.textContent = result.message || 'Consulte o seu email para confirmar e ativar a conta.';
      resultBox.hidden = false;
      form.querySelectorAll('input').forEach((input) => { input.disabled = true; });
      button.hidden = true;
      form.querySelector('[data-cancel-registration]').textContent = 'Fechar';
    } catch (error) {
      resultBox.textContent = error.message || 'Não foi possível criar a conta.';
      resultBox.classList.add('is-error');
      resultBox.hidden = false;
      if (error.code === 'EMAIL_ALREADY_REGISTERED') {
        emailInput.setCustomValidity(error.message);
        emailInput.setAttribute('aria-invalid', 'true');
        emailError.textContent = error.message;
        emailError.hidden = false;
        emailInput.focus();
      }
    } finally {
      setBusy(button, false);
      reportHeight();
    }
  });
  overlay.querySelector('[name="fullName"]').focus();
  reportHeight();
}

async function openProfileFromHeader() {
  if (!api?.hasStudentSession()) return;

  try {
    if (location.hash === '#/profile') {
      await renderProfile();
      return;
    }

    location.hash = '#/profile';
  } catch (error) {
    handleError(error);
  }
}

function initializeMobileMenu() {
  if (!mobileMenuButton || !mobileMenu) return;
  const compactNavigation = window.matchMedia('(max-width: 1024px)');

  mobileMenuButton.addEventListener('click', (event) => {
    event.stopPropagation();
    const willOpen = mobileMenu.hidden;
    mobileMenu.hidden = !willOpen;
    document.body.classList.toggle('student-menu-open', willOpen);
    mobileMenuButton.setAttribute('aria-expanded', String(willOpen));
    mobileMenu.querySelectorAll('[data-mobile-route]').forEach((item) => {
      if (item.dataset.mobileRoute === (location.hash || '#/')) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    });
  });

  mobileMenu.addEventListener('click', (event) => {
    const routeButton = event.target.closest('[data-mobile-route]');
    if (routeButton) {
      location.hash = routeButton.dataset.mobileRoute;
      closeMobileMenu();
      return;
    }

    if (event.target.closest('#mobileThemeButton')) {
      themeToggle?.click();
      closeMobileMenu();
    }
  });

  document.addEventListener('click', (event) => {
    if (
      mobileMenu.hidden ||
      mobileMenu.contains(event.target) ||
      mobileMenuButton.contains(event.target)
    ) {
      return;
    }

    closeMobileMenu();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || mobileMenu.hidden) return;
    closeMobileMenu();
    mobileMenuButton.focus();
  });

  compactNavigation.addEventListener('change', (event) => {
    if (!event.matches) closeMobileMenu();
  });
}

function closeMobileMenu() {
  if (!mobileMenu || !mobileMenuButton) return;
  mobileMenu.hidden = true;
  document.body.classList.remove('student-menu-open');
  mobileMenuButton.setAttribute('aria-expanded', 'false');
}

async function login(event) {
  event.preventDefault();

  const form = event.currentTarget;
  const data = new FormData(form);
  const button = form.querySelector('button');
  const errorBox = document.querySelector('#loginError');

  errorBox.hidden = true;
  setBusy(button, true, 'A autenticar...');

  try {
    let result = await api.login(data.get('email'), data.get('accessCode'));
    if (result.organizationSelectionRequired) {
      const organizationId = await selectLoginOrganization(result.organizations || []);
      if (!organizationId) return;
      result = await api.login(data.get('email'), data.get('accessCode'), organizationId);
    }
    resetStudentAccountState({ clearSelection: true });
    state.organizationName = result.organization?.displayName || '';
    startPresenceHeartbeat();
    setMobileHeaderActionsVisible(true);
    location.hash = '#/';
    await renderDashboard();
    showCatalogReturnLink();
  } catch (error) {
    if (error instanceof ApiError && error.code === 'INVALID_CREDENTIALS') {
      errorBox.innerHTML = `
        <span>${escapeHtml(error.message)}</span>
        <button class="text-button" type="button" id="recoverAfterLoginError">
          Recuperar palavra-passe
        </button>
      `;
      errorBox.querySelector('#recoverAfterLoginError').addEventListener('click', () => {
        showStudentRecoveryDialog(data.get('email'));
      });
    } else {
      errorBox.textContent = error.message;
    }
    errorBox.hidden = false;
  } finally {
    setBusy(button, false);
    reportHeight();
  }
}

function selectLoginOrganization(organizations) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'dialog-overlay';
    overlay.innerHTML = `
      <div class="dialog-card organization-selector-dialog" role="dialog" aria-modal="true"
           aria-labelledby="organizationSelectorTitle">
        <button class="dialog-close" type="button" aria-label="Fechar">x</button>
        <p class="eyebrow">Instituição ativa</p>
        <h2 id="organizationSelectorTitle">Escolha onde pretende entrar</h2>
        <p>Esta conta possui acesso a mais de uma instituição.</p>
        <div class="organization-selector-list">
          ${organizations.map((organization) => `
            <button class="button-secondary organization-selector-option" type="button"
                    data-organization-id="${escapeHtml(organization.organizationId)}">
              <strong>${escapeHtml(organization.displayName)}</strong>
              <span>${escapeHtml(organization.membershipRole)}</span>
            </button>
          `).join('')}
        </div>
      </div>
    `;
    const finish = (organizationId = '') => {
      overlay.remove();
      resolve(organizationId);
    };
    overlay.querySelector('.dialog-close').addEventListener('click', () => finish());
    overlay.querySelectorAll('[data-organization-id]').forEach((option) => {
      option.addEventListener('click', () => finish(option.dataset.organizationId || ''));
    });
    document.body.appendChild(overlay);
    overlay.querySelector('[data-organization-id]')?.focus();
  });
}

function showStudentRecoveryDialog(prefilledEmail = '') {
  const overlay = document.createElement('div');
  overlay.className = 'dialog-overlay';
  overlay.innerHTML = `
    <div class="dialog-card recovery-dialog" role="dialog" aria-modal="true" aria-labelledby="studentRecoveryTitle">
      <button class="dialog-close" type="button" aria-label="Fechar">x</button>
      <h2 id="studentRecoveryTitle">Recuperar palavra-passe de acesso</h2>
      <p class="recovery-note">
        Informe o email associado à sua conta. Se a conta estiver ativa, enviaremos um link de utilização única.
      </p>

      <form id="studentRecoveryForm" class="form-stack">
        <label>
          <span>Email</span>
          <input type="email" name="email" autocomplete="email" required
            value="${escapeHtml(prefilledEmail || '')}" placeholder="estudante@email.com">
        </label>
        <div id="studentRecoveryResult" class="recovery-result" hidden></div>

        <div class="dialog-actions">
          <button class="button button-secondary" type="button" data-cancel-recovery>Cancelar</button>
          <button class="button button-primary" type="submit">Enviar instruções</button>
        </div>
      </form>
    </div>
  `;

  const onRecoveryKeydown = (event) => {
    if (event.key === 'Escape') closeRecovery();
  };
  const closeRecovery = () => {
    document.removeEventListener('keydown', onRecoveryKeydown);
    overlay.remove();
  };
  document.body.appendChild(overlay);
  document.addEventListener('keydown', onRecoveryKeydown);
  overlay.querySelector('.dialog-close').addEventListener('click', closeRecovery);
  overlay.querySelector('[data-cancel-recovery]').addEventListener('click', closeRecovery);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) closeRecovery();
  });
  overlay.querySelector('#studentRecoveryForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    const values = Object.fromEntries(new FormData(form));
    setBusy(button, true, 'A enviar...');

    try {
      const result = await api.recoverStudentAccess(values.email);
      renderStudentRecoveryResult(overlay, result);
    } catch (error) {
      const resultBox = overlay.querySelector('#studentRecoveryResult');
      resultBox.hidden = false;
      resultBox.classList.add('is-error');
      resultBox.textContent = error.message || 'Não foi possível recuperar o acesso.';
    } finally {
      setBusy(button, false);
      reportHeight();
    }
  });
  overlay.querySelector('[name="email"]').focus();
  reportHeight();
}

function renderStudentRecoveryResult(overlay, result) {
  const resultBox = overlay.querySelector('#studentRecoveryResult');
  resultBox.hidden = false;
  resultBox.classList.remove('is-error');
  resultBox.textContent = result.message || 'Se a conta estiver ativa, receberá as instruções por email.';
}

function consumeAccountVerificationToken() {
  const hash = String(location.hash || '');
  if (!hash.startsWith('#/verify-account?')) return '';
  const token = new URLSearchParams(hash.slice(hash.indexOf('?') + 1)).get('token') || '';
  history.replaceState(null, '', `${location.pathname}${location.search}`);
  return token;
}

async function showAccountVerificationDialog(token) {
  const overlay = document.createElement('div');
  overlay.className = 'dialog-overlay';
  overlay.innerHTML = `
    <div class="dialog-card recovery-dialog" role="dialog" aria-modal="true" aria-labelledby="accountVerificationTitle">
      <h2 id="accountVerificationTitle">A confirmar o cadastro</h2>
      <p class="recovery-note" id="accountVerificationMessage">Estamos a validar a ligação recebida por email.</p>
      <div class="dialog-actions">
        <button class="button button-primary" type="button" data-close-verification disabled>Continuar para o login</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  const message = overlay.querySelector('#accountVerificationMessage');
  const closeButton = overlay.querySelector('[data-close-verification]');
  try {
    await api.completeStudentAccountVerification(token);
    message.textContent = 'Email confirmado. A sua conta está ativa e já pode iniciar sessão.';
    closeButton.disabled = false;
  } catch (error) {
    message.textContent = error.message || 'Não foi possível confirmar o cadastro.';
    message.classList.add('form-message-error');
    closeButton.textContent = 'Voltar ao login';
    closeButton.disabled = false;
  }
  closeButton.addEventListener('click', () => overlay.remove());
  closeButton.focus();
  reportHeight();
}

function consumePasswordResetToken() {
  const hash = String(location.hash || '');
  if (!hash.startsWith('#/reset-access?')) return '';
  const token = new URLSearchParams(hash.slice(hash.indexOf('?') + 1)).get('token') || '';
  history.replaceState(null, '', `${location.pathname}${location.search}`);
  return token;
}

function showPasswordResetDialog(token) {
  const overlay = document.createElement('div');
  overlay.className = 'dialog-overlay';
  overlay.innerHTML = `
    <div class="dialog-card recovery-dialog" role="dialog" aria-modal="true" aria-labelledby="passwordResetTitle">
      <button class="dialog-close" type="button" aria-label="Fechar">x</button>
      <h2 id="passwordResetTitle">Definir nova palavra-passe</h2>
      <p class="recovery-note">Escolha uma palavra-passe com pelo menos 8 caracteres.</p>
      <form id="studentPasswordResetForm" class="form-stack">
        <label>
          <span>Nova palavra-passe</span>
          <input type="password" name="newPassword" autocomplete="new-password" minlength="8" maxlength="128" required>
        </label>
        <label>
          <span>Confirmar nova palavra-passe</span>
          <input type="password" name="confirmPassword" autocomplete="new-password" minlength="8" maxlength="128" required>
        </label>
        <div id="studentPasswordResetResult" class="recovery-result" role="alert" hidden></div>
        <div class="dialog-actions">
          <button class="button button-secondary" type="button" data-cancel-password-reset>Cancelar</button>
          <button class="button button-primary" type="submit">Guardar nova palavra-passe</button>
        </div>
      </form>
    </div>
  `;
  const onResetKeydown = (event) => {
    if (event.key === 'Escape') close();
  };
  const close = () => {
    document.removeEventListener('keydown', onResetKeydown);
    overlay.remove();
  };
  document.body.appendChild(overlay);
  document.addEventListener('keydown', onResetKeydown);
  overlay.querySelector('.dialog-close').addEventListener('click', close);
  overlay.querySelector('[data-cancel-password-reset]').addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });
  overlay.querySelector('#studentPasswordResetForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    const resultBox = overlay.querySelector('#studentPasswordResetResult');
    const values = Object.fromEntries(new FormData(form));
    resultBox.hidden = true;
    resultBox.classList.remove('is-error');
    setBusy(button, true, 'A guardar...');
    try {
      await api.completeStudentPasswordReset(token, values.newPassword, values.confirmPassword);
      api.clearStudentSession();
      resetStudentAccountState({ clearSelection: true });
      close();
      renderLogin();
      showToast('Palavra-passe alterada. Já pode iniciar sessão.', 'success');
    } catch (error) {
      resultBox.textContent = error.message || 'Não foi possível alterar a palavra-passe.';
      resultBox.classList.add('is-error');
      resultBox.hidden = false;
    } finally {
      setBusy(button, false);
      reportHeight();
    }
  });
  overlay.querySelector('[name="newPassword"]').focus();
  reportHeight();
}

async function copyText(text, successMessage) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMessage, 'success');
  } catch {
    window.prompt('Copie o texto:', text);
  }
}

async function logout() {
  window.clearInterval(state.presencePollId);
  state.presencePollId = null;
  try {
    await api.logout();
  } catch {
    api.clearStudentSession();
  }

  resetStudentAccountState({ clearSelection: true });
  state.push.configuration = null;
  state.push.subscriptionCount = 0;
  state.push.subscribedOnDevice = false;
  syncApplicationBadge();
  location.hash = '';
  renderLogin();
}

function activeOrganizationName() {
  return state.organizationName || config.organizationName || 'LMTWEB';
}

function studentAppShell(activeView, content, page = {}) {
  const student = state.dashboard?.student || {};
  const course = state.dashboard?.course || {};
  const currentCourse = state.myCourses.find(
    (item) => item.enrollment?.enrollmentId === state.selectedEnrollmentId
  )?.course || course;
  const navItems = [
    { id: 'overview', label: 'Visão geral', href: '#/', icon: 'classroom' },
    { id: 'courses', label: 'Meus cursos', href: '#/courses', icon: 'book-shelf' },
    { id: 'lessons', label: 'Aulas e módulos', href: '#/lessons', icon: 'reading' },
    { id: 'submissions', label: 'Submissões', href: '#/submissions', icon: 'upload-to-cloud' },
    { id: 'grades', label: 'Notas e feedback', href: '#/grades', icon: 'checked-checkbox' },
    { id: 'notifications', label: 'Notificações', href: '#/notifications', icon: 'bell' },
    { id: 'chat', label: 'Mensagens', href: '#/chat', icon: 'message-square' },
    { id: 'certifications', label: 'Certificados', href: '#/certifications', icon: 'diploma' },
    { id: 'support', label: 'Suporte', href: config.institutionalUrl || '#/', icon: 'help' },
    { id: 'profile', label: 'Perfil', href: '#/profile', icon: 'user-male-circle' }
  ];
  const title = page.title || 'Painel do estudante';
  const topbarTitle = page.topbarTitle || (activeView === 'overview' ? 'Área do estudante' : page.eyebrow) || 'Área do estudante';
  const eyebrow = page.eyebrow || 'Área do estudante';
  const description = page.description || currentCourse?.title || 'Acompanhe cursos, atividades, progresso e certificados.';
  const sidebarCollapsed = document.body.classList.contains('sidebar-collapsed');
  return `
    <div class="student-app-shell student-view-${escapeHtml(activeView)}">
      <aside class="student-sidebar" aria-label="Navegação do estudante">
        <div class="student-sidebar-heading">
          ${brandSymbolTemplate('student-sidebar-symbol')}
          <div>
            <strong>${escapeHtml(activeOrganizationName())}</strong>
            <small>Área do estudante</small>
          </div>
        </div>
        <nav class="student-nav">
          <p>Estudos</p>
          ${navItems.map((item) => `
            <a class="${item.id === activeView ? 'is-active' : ''}" href="${escapeHtml(item.href)}"
              aria-label="${escapeHtml(item.label)}" title="${escapeHtml(item.label)}"
              ${item.id === activeView ? 'aria-current="page"' : ''}
              ${item.id === 'support' && config.institutionalUrl ? 'target="_blank" rel="noopener"' : ''}>
              <img src="${iconUrl(item.icon, sidebarIcon)}" alt="">
              <span>${escapeHtml(item.label)}</span>
              ${item.id === 'chat' ? `<b class="nav-unread-badge" data-chat-nav-badge ${state.chat.unreadCount ? '' : 'hidden'}>${Math.min(state.chat.unreadCount, 99)}</b>` : ''}
            </a>
          `).join('')}
        </nav>
        <button class="sidebar-collapse-button" type="button" data-sidebar-toggle
          aria-label="${sidebarCollapsed ? 'Expandir' : 'Recolher'} menu lateral"
          aria-expanded="${String(!sidebarCollapsed)}"
          title="${sidebarCollapsed ? 'Expandir' : 'Recolher'} menu lateral">
          <img src="${iconUrl('panel-left-close', sidebarIcon)}" alt="">
          <span>${sidebarCollapsed ? 'Expandir' : 'Recolher'} menu</span>
        </button>
        <a class="student-sidebar-profile" href="#/profile">
          ${profileAvatarTemplate(student, 'student-sidebar-avatar')}
          <span>
            <strong>${escapeHtml(student.fullName || 'Estudante')}</strong>
            <small>${escapeHtml(student.publicStudentId || student.email || '')}</small>
          </span>
        </a>
      </aside>
      <section class="student-main-frame">
        <div class="student-topbar">
          <div>
            <p class="breadcrumb-line">${escapeHtml(activeOrganizationName())} / ${escapeHtml(eyebrow)}</p>
            <h1>${escapeHtml(topbarTitle)}</h1>
          </div>
          <div class="student-topbar-actions">
            <form class="global-search" role="search" data-lesson-search>
              <label class="sr-only" for="studentLessonSearch">Pesquisar aulas do curso</label>
              <input id="studentLessonSearch" name="q" type="search" maxlength="100"
                placeholder="Pesquisar aulas do curso" value="${escapeHtml(activeView === 'lessons' ? state.lessonQuery : '')}">
            </form>
            <a class="icon-button" href="#/certifications" aria-label="Certificados">
              <img src="${iconUrl('diploma', blueIcon)}" alt="">
            </a>
            <a class="icon-button notification-button" href="#/notifications" data-notification-button
              aria-label="Notificações${state.notifications.unreadCount ? `: ${state.notifications.unreadCount} não lidas` : ''}">
              <img src="${iconUrl('bell', blueIcon)}" alt="">
              <span class="notification-badge" data-notification-nav-badge ${state.notifications.unreadCount ? '' : 'hidden'}>${Math.min(state.notifications.unreadCount, 99)}</span>
            </a>
            <a class="icon-button notification-button" href="#/chat" data-chat-button
              aria-label="Mensagens${state.chat.unreadCount ? `: ${state.chat.unreadCount} não lidas` : ''}">
              <img src="${iconUrl('message-square', blueIcon)}" alt="">
              <span class="notification-badge" data-chat-nav-badge ${state.chat.unreadCount ? '' : 'hidden'}>${Math.min(state.chat.unreadCount, 99)}</span>
            </a>
          </div>
        </div>
        <div class="student-page-heading" ${page.compactHeading ? 'hidden' : ''}>
          <div>
            <h2>${escapeHtml(title)}</h2>
            <p>${escapeHtml(description)}</p>
          </div>
        </div>
        <div class="student-content-area">
          ${content}
        </div>
      </section>
    </div>
  `;
}

function normalizeStudentDashboard(home = {}) {
  const dashboard = home.dashboard || {};
  const currentCourse = (home.courses || []).find(
    (item) => item.enrollment?.enrollmentId === home.selectedEnrollmentId
  ) || {};
  const course = dashboard.course || currentCourse.course || {};
  const enrollment = dashboard.enrollment || currentCourse.enrollment || {};
  const offering = dashboard.offering || currentCourse.offering || {};
  const student = dashboard.student || home.student || {};
  const lessons = Array.isArray(dashboard.lessons) ? dashboard.lessons : [];
  const totalHours = Number(course.totalHours || course.workloadHours || 0);
  const progressPercent = Math.max(0, Math.min(100, Number(enrollment.progressPercent || 0)));

  return {
    student,
    course: {
      courseId: course.courseId || state.selectedCourseId || config.courseId || '',
      title: course.title || 'Curso',
      description: course.description || 'Curso associado ao seu perfil.',
      courseCode: course.courseCode || course.courseId || '',
      totalHours,
      status: course.status || 'ACTIVE'
    },
    enrollment: {
      ...enrollment,
      status: enrollment.status || 'ACTIVE',
      progressPercent
    },
    offering: {
      ...offering,
      calendar: Array.isArray(offering.calendar) ? offering.calendar : []
    },
    lessons: lessons.map((item) => {
      const progress = item.progress || { status: 'LOCKED' };
      return {
        lesson: item.lesson || {},
        progress: {
          ...progress,
          contentAccessStatus: moduleContentAccessStatus(progress),
          evaluationStatus: moduleEvaluationStatus(progress, item.activeAttempt)
        },
        activeAttempt: item.activeAttempt || null
      };
    })
  };
}

function moduleContentAccessStatus(progress = {}) {
  if (['AVAILABLE', 'LOCKED'].includes(progress.contentAccessStatus)) {
    return progress.contentAccessStatus;
  }

  return progress.status === 'LOCKED' ? 'LOCKED' : 'AVAILABLE';
}

function moduleEvaluationStatus(progress = {}, attempt = null) {
  const supported = [
    'NOT_STARTED',
    'IN_PROGRESS',
    'UNDER_REVIEW',
    'CORRECTION_REQUIRED',
    'APPROVED',
    'FAILED',
    'TIME_EXCEEDED'
  ];
  if (supported.includes(progress.evaluationStatus)) return progress.evaluationStatus;
  if (supported.includes(attempt?.status)) return attempt.status;
  return supported.includes(progress.status) ? progress.status : 'NOT_STARTED';
}

function calendarEventTypeStudentLabel(value) {
  return ({
    CLASS: 'Aula agendada',
    ASSESSMENT: 'Avaliação agendada',
    DEADLINE: 'Prazo académico',
    SESSION: 'Sessão agendada',
    OTHER: 'Evento académico'
  })[String(value || '').toUpperCase()] || 'Evento académico';
}

// Trabalho que depende do estudante; o que está em avaliação depende do avaliador.
function lessonNeedsWork(item) {
  if (!item || moduleContentAccessStatus(item.progress) !== 'AVAILABLE') return false;
  const status = moduleEvaluationStatus(item.progress, item.activeAttempt);
  return ['NOT_STARTED', 'IN_PROGRESS'].includes(status)
    || (!['APPROVED', 'UNDER_REVIEW'].includes(status) && Boolean(item.activeAttempt?.retryAuthorized));
}

function lessonLockReason(lesson = {}) {
  const required = state.dashboard?.lessons?.find((item) => item.lesson.lessonId === lesson.prerequisiteLessonId);
  return required ? `Disponível depois da aprovação em «${required.lesson.title}».`
    : 'Ainda não está disponível para a sua matrícula.';
}

function calendarGroupsTemplate(events) {
  const today = new Date();
  const dayStart = (offset) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset).getTime();
  const groups = [
    ['Hoje', dayStart(0), dayStart(1)],
    ['Próximos 7 dias', dayStart(1), dayStart(8)],
    ['Mais tarde', dayStart(8), Infinity]
  ];
  return groups.map(([label, from, until]) => {
    const items = events.filter((event) => {
      const start = new Date(event.startAt).getTime();
      return start >= from && start < until;
    });
    if (!items.length) return '';
    return `
      <div class="student-calendar-group">
        <h3>${label}</h3>
        <ul class="student-calendar-list">
          ${items.map((event) => `
            <li class="student-calendar-event">
              <time datetime="${escapeHtml(event.startAt)}">${escapeHtml(formatDate(event.startAt))}</time>
              <div>
                <strong>${escapeHtml(event.title || 'Evento académico')}</strong>
                <span>${escapeHtml(calendarEventTypeStudentLabel(event.eventType))}</span>
                ${event.description ? `<span>${escapeHtml(event.description)}</span>` : ''}
              </div>
            </li>
          `).join('')}
        </ul>
      </div>
    `;
  }).join('');
}

function moduleStatusPairTemplate(progress = {}, attempt = null) {
  const accessStatus = moduleContentAccessStatus(progress);
  const evaluationStatus = moduleEvaluationStatus(progress, attempt);
  return `
    <div class="module-status-pair" aria-label="Estados do módulo">
      <span class="module-status-item">
        <small>Conteúdo</small>
        <span class="status-pill ${statusClass(accessStatus)}">${escapeHtml(statusLabel(accessStatus))}</span>
      </span>
      <span class="module-status-item">
        <small>Avaliação</small>
        <span class="status-pill ${statusClass(evaluationStatus)}">${escapeHtml(statusLabel(evaluationStatus))}</span>
      </span>
    </div>
  `;
}

async function renderDashboard(view = 'overview') {
  const isCurrent = beginView();
  clearTimers();
  root.innerHTML = loadingTemplate('A carregar o curso...');

  const [home, notificationData, pushData] = await Promise.all([
    api.studentHome(state.selectedCourseId, state.selectedEnrollmentId),
    api.notifications({ limit: 6 }).catch((error) => {
      console.warn('Não foi possível carregar as notificações.', error);
      return { items: [], unreadCount: 0, total: 0 };
    }),
    api.pushConfiguration().catch((error) => {
      console.warn('Não foi possível carregar a configuração Push.', error);
      return { pushConfiguration: {}, subscriptionCount: 0 };
    })
  ]);
  if (!isCurrent()) return;
  setNotificationState(notificationData);
  state.myCourses = Array.isArray(home.courses) ? home.courses : [];
  state.selectedCourseId = home.selectedCourseId || state.selectedCourseId || config.courseId || '';
  state.selectedEnrollmentId = home.selectedEnrollmentId || state.selectedEnrollmentId || '';
  localStorage.setItem('courseSelectedCourseId', state.selectedCourseId);
  localStorage.setItem('courseSelectedEnrollmentId', state.selectedEnrollmentId);
  setMediaConfig(home.mediaConfig || {});
  applyBrandLogo();

  const dashboard = normalizeStudentDashboard(home);
  state.dashboard = dashboard;

  const greeting = studentGreeting(dashboard.student.fullName || 'Estudante');
  headerUser.innerHTML = profileAvatarTemplate(dashboard.student, 'header-avatar');
  headerUser.title = 'Editar perfil pessoal';
  headerUser.setAttribute('aria-label', 'Editar perfil pessoal');
  headerUser.hidden = false;
  if (mobileMenuButton) mobileMenuButton.hidden = false;
  logoutButton.hidden = false;

  const totalLessons = dashboard.lessons.length;
  const approvedLessons = dashboard.lessons.filter((item) => moduleEvaluationStatus(item.progress, item.activeAttempt) === 'APPROVED').length;
  const videos = videoGallery();
  const totalHoursLabel = dashboard.course.totalHours ? `${dashboard.course.totalHours} horas` : 'Carga horária por definir';
  const nextLessonItem = dashboard.lessons.find(lessonNeedsWork)
    || dashboard.lessons.find((item) => moduleContentAccessStatus(item.progress) === 'AVAILABLE')
    || null;
  const nextLessonStatus = nextLessonItem && moduleEvaluationStatus(nextLessonItem.progress, nextLessonItem.activeAttempt);
  const nextLessonAction = !lessonNeedsWork(nextLessonItem) ? 'Rever conteúdo'
    : nextLessonStatus === 'NOT_STARTED' ? 'Abrir aula' : nextLessonStatus === 'IN_PROGRESS' ? 'Continuar atividade' : 'Corrigir e reenviar';
  const pendingActivities = dashboard.lessons.filter(lessonNeedsWork).length;
  const underReview = dashboard.lessons.filter((item) => (
    moduleEvaluationStatus(item.progress, item.activeAttempt) === 'UNDER_REVIEW'
  )).length;
  const corrections = dashboard.lessons.filter((item) => item.activeAttempt
    && moduleEvaluationStatus(item.progress, item.activeAttempt) === 'CORRECTION_REQUIRED');
  const latestFeedbackItem = dashboard.lessons
    .filter((item) => item.activeAttempt?.reviewComments)
    .sort((left, right) => new Date(right.activeAttempt?.reviewedAt || 0) - new Date(left.activeAttempt?.reviewedAt || 0))[0] || null;
  const selectedCourseEntry = state.myCourses.find(
    (item) => item.enrollment?.enrollmentId === state.selectedEnrollmentId
  );
  const upcomingCalendarEvents = dashboard.offering.calendar
    .filter((item) => item && item.startAt && new Date(item.startAt).getTime() >= Date.now())
    .sort((left, right) => new Date(left.startAt).getTime() - new Date(right.startAt).getTime());
  const nextCalendarDeadline = upcomingCalendarEvents.find((item) => ['ASSESSMENT', 'DEADLINE'].includes(item.eventType));
  const nextDeadlineValue = firstFutureDate(
    nextLessonItem?.activeAttempt?.deadlineAt,
    nextCalendarDeadline?.startAt,
    selectedCourseEntry?.group?.endDate,
    dashboard.offering.endDate
  );
  const nextDeadlineLabel = nextDeadlineValue ? formatDate(nextDeadlineValue) : 'Sem prazo futuro';

  const certificateButton = dashboard.enrollment.status === 'COMPLETED'
    ? '<a class="button button-secondary" href="#/certifications">Minhas certificações</a>'
    : '';
  const pageMeta = {
    overview: {
      eyebrow: 'Visão geral',
      title: 'Painel do estudante',
      description: dashboard.course?.title || 'Acompanhe o seu percurso académico.',
      compactHeading: true
    },
    courses: {
      eyebrow: 'Meus cursos',
      title: 'Os seus cursos',
      description: 'Escolha o curso que pretende abrir.'
    },
    lessons: {
      eyebrow: 'Aulas e módulos',
      title: 'Conteúdos do curso',
      description: 'Acompanhe aulas, vídeos, materiais e o estado de cada módulo.'
    },
    submissions: {
      eyebrow: 'Submissões',
      title: 'Trabalhos e atividades',
      description: 'Veja o estado das atividades, submissões e revisões pendentes.'
    },
    grades: {
      eyebrow: 'Notas e feedback',
      title: 'Desempenho académico',
      description: 'Acompanhe pontuações, aprovações e feedback das atividades.'
    }
  };

  const overviewContent = `
    <section class="student-learning-workspace" aria-label="Curso em andamento">
      <article class="student-next-step">
        <div class="student-next-step-head">
          <div>
            <p class="eyebrow">O seu percurso</p>
            <p class="student-welcome">${escapeHtml(greeting)}</p>
            <h1 class="student-course-title">${escapeHtml(dashboard.course.title)}</h1>
            <p>${escapeHtml(dashboard.course.courseCode)} · ${escapeHtml(totalHoursLabel)}</p>
          </div>
          <span class="status-pill ${statusClass(dashboard.enrollment.status)}">${escapeHtml(statusLabel(dashboard.enrollment.status))}</span>
        </div>
        <div class="student-next-lesson">
          <span>${lessonNeedsWork(nextLessonItem) || !nextLessonItem ? 'Próxima aula' : 'Aula para rever'}</span>
          <h2>${escapeHtml(nextLessonItem?.lesson?.title || 'Sem aula disponível neste momento')}</h2>
          <p>${escapeHtml(nextLessonItem?.lesson?.summary || 'Consulte os módulos para acompanhar o seu percurso.')}</p>
        </div>
        <div class="student-next-step-footer">
          ${nextLessonItem ? `<button class="button button-primary" type="button" data-open-lesson="${escapeHtml(nextLessonItem.lesson?.lessonId || '')}">${nextLessonAction}</button>` : '<a class="button button-primary" href="#/lessons">Ver módulos</a>'}
          <a class="button button-secondary" href="${escapeHtml(config.institutionalUrl)}" target="_blank" rel="noopener">Página do evento</a>
        </div>
      </article>
      <aside class="student-progress-panel" aria-label="Progresso do curso">
        <p class="eyebrow">Progresso geral</p>
        <strong>${dashboard.enrollment.progressPercent}%</strong>
        <div class="progress-track" role="progressbar" aria-label="Progresso do curso" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${dashboard.enrollment.progressPercent}">
          <span style="width:${dashboard.enrollment.progressPercent}%"></span>
        </div>
        <dl>
          <div><dt>Aulas aprovadas</dt><dd>${approvedLessons}/${totalLessons}</dd></div>
          <div><dt>Carga horária</dt><dd>${escapeHtml(totalHoursLabel)}</dd></div>
          <div><dt>Código</dt><dd>${escapeHtml(dashboard.course.courseCode)}</dd></div>
        </dl>
        ${certificateButton}
      </aside>
    </section>
    ${corrections.length ? `
      <section class="student-attention" aria-labelledby="studentAttentionTitle">
        <h2 id="studentAttentionTitle">Correções pedidas</h2>
        <ul>
          ${corrections.map((item) => `
            <li>
              <div>
                <strong>${escapeHtml(item.lesson.title)}</strong>
                <p>${escapeHtml(item.activeAttempt.reviewComments || 'Consulte as orientações do avaliador.')}</p>
              </div>
              <button class="button button-secondary" type="button" data-check-attempt="${escapeHtml(item.activeAttempt.attemptId)}"
                aria-label="Ver avaliação de ${escapeHtml(item.lesson.title)}">Ver avaliação</button>
            </li>
          `).join('')}
        </ul>
      </section>
    ` : ''}
    <section class="dashboard-insights student-priority-grid" aria-label="Prazos e acompanhamento">
      <article class="insight-card priority-card">
        <img src="${iconUrl('calendar-days', accentIcon)}" alt="">
        <div><span>Próximo prazo</span><strong>${escapeHtml(nextDeadlineLabel)}</strong></div>
      </article>
      <article class="insight-card priority-card">
        <img src="${iconUrl('clipboard-list', accentIcon)}" alt="">
        <div><span>Atividades por fazer</span><strong>${pendingActivities}${underReview ? ` · ${underReview} em avaliação` : ''}</strong></div>
      </article>
      <article class="insight-card priority-card">
        <img src="${iconUrl('message-square', accentIcon)}" alt="">
        <div>
          <span>Último feedback</span>
          <strong>${escapeHtml(latestFeedbackItem?.activeAttempt?.reviewComments || 'Sem feedback novo')}</strong>
        </div>
      </article>
    </section>
    <section class="student-calendar-panel" aria-label="Próximos eventos académicos">
      <div class="section-heading">
        <div>
          <p class="eyebrow">Calendário académico</p>
          <h2>Próximos eventos</h2>
        </div>
      </div>
      ${upcomingCalendarEvents.length ? calendarGroupsTemplate(upcomingCalendarEvents)
        : '<p class="empty-note">Não há eventos próximos.</p>'}
    </section>
    ${videos.length ? `
      <section class="video-panel" aria-label="Galeria de vídeos">
        <div class="video-panel-copy">
          <h2>Vídeos de apoio</h2>
          <p>Vídeos publicados pela instituição.</p>
        </div>
        <div class="video-gallery">${videos.map(videoCardTemplate).join('')}</div>
      </section>
    ` : ''}
    ${approvedLessons ? '' : `
    <section class="information-panel">
      <h3>Como funciona a plataforma</h3>
      <div class="information-grid">
        <div><strong>1.</strong><span>Consulte os materiais da aula.</span></div>
        <div><strong>2.</strong><span>Inicie a atividade prática.</span></div>
        <div><strong>3.</strong><span>Responda e carregue evidências.</span></div>
        <div><strong>4.</strong><span>Acompanhe a avaliação.</span></div>
      </div>
    </section>
    `}
  `;
  const coursesContent = `
    <section class="student-courses-panel" aria-label="Os seus cursos">
      <div class="student-course-list">
        ${state.myCourses.length ? state.myCourses.map(studentCourseCardTemplate).join('') : `
          <div class="video-empty">Ainda não existem cursos associados ao seu perfil.</div>
        `}
      </div>
    </section>
  `;
  const searchTerm = state.lessonQuery.toLocaleLowerCase('pt');
  const visibleLessons = dashboard.lessons.filter(({ lesson }) => (
    `${lesson.title || ''} ${lesson.summary || ''}`.toLocaleLowerCase('pt').includes(searchTerm)
  ));
  const lessonsContent = `
    <section class="section-heading lesson-section-heading">
      <div>
        <h2>${state.lessonQuery ? `Resultados para “${escapeHtml(state.lessonQuery)}”` : escapeHtml(dashboard.course.title)}</h2>
        ${state.lessonQuery ? `<p role="status">${visibleLessons.length} de ${totalLessons} aulas
          <button class="text-button" type="button" data-clear-lesson-search>Limpar pesquisa</button></p>` : ''}
      </div>
      <span class="course-hours">${escapeHtml(totalHoursLabel)}</span>
    </section>
    <div class="lesson-grid">
      ${visibleLessons.length ? visibleLessons.map(lessonCardTemplate).join('')
        : `<div class="video-empty">${totalLessons ? 'Nenhuma aula corresponde à pesquisa.' : 'Ainda não existem módulos publicados para este curso.'}</div>`}
    </div>
  `;
  const submissionsContent = `
    <section class="student-submission-panel" aria-label="Submissões do estudante">
      <div class="student-status-list">
        ${dashboard.lessons.length ? dashboard.lessons.map(studentSubmissionRowTemplate).join('') : `
          <div class="video-empty">Ainda não existem atividades associadas ao curso.</div>
        `}
      </div>
    </section>
  `;
  const gradesContent = `
    <section class="dashboard-insights" aria-label="Resumo do desempenho">
      <article class="insight-card">
        <img src="${iconUrl('checked-checkbox', accentIcon)}" alt="">
        <div><span>Aprovadas</span><strong>${approvedLessons}/${totalLessons}</strong></div>
      </article>
      <article class="insight-card">
        <img src="${iconUrl('bar-chart', accentIcon)}" alt="">
        <div><span>Progresso geral</span><strong>${dashboard.enrollment.progressPercent}%</strong></div>
      </article>
    </section>
    <section class="student-grade-panel" aria-label="Notas e feedback">
      <div class="student-status-list">
        ${dashboard.lessons.length ? dashboard.lessons.map(studentGradeRowTemplate).join('') : `
          <div class="video-empty">Ainda não existem notas para apresentar.</div>
        `}
      </div>
    </section>
  `;
  const contentByView = {
    overview: overviewContent,
    courses: coursesContent,
    lessons: lessonsContent,
    submissions: submissionsContent,
    grades: gradesContent
  };

  root.innerHTML = studentAppShell(view, contentByView[view] || overviewContent, pageMeta[view] || pageMeta.overview);

  root.querySelectorAll('[data-open-lesson]').forEach((button) => {
    button.addEventListener('click', () => {
      location.hash = `#/lesson/${button.dataset.openLesson}`;
    });
  });

  root.querySelector('[data-clear-lesson-search]')?.addEventListener('click', () => {
    state.lessonQuery = '';
    route();
  });

  root.querySelectorAll('[data-select-student-course]').forEach((button) => {
    button.addEventListener('click', async () => {
      state.selectedCourseId = button.dataset.selectStudentCourse;
      state.selectedEnrollmentId = button.dataset.enrollmentId || '';
      localStorage.setItem('courseSelectedCourseId', state.selectedCourseId);
      localStorage.setItem('courseSelectedEnrollmentId', state.selectedEnrollmentId);
      await renderDashboard(view);
    });
  });

  root.querySelectorAll('[data-check-attempt]').forEach((button) => {
    button.addEventListener('click', async () => {
      setBusy(button, true);
      try {
        const attemptData = await api.attemptStatus(button.dataset.checkAttempt);
        showReviewDialog(attemptData);
      } catch (error) {
        handleError(error);
      } finally {
        setBusy(button, false);
      }
    });
  });

  bindVideoSoundEvents();
  startNotificationPolling();
  renderMath();
  // A verificação do dispositivo pode demorar e não deve atrasar o conteúdo.
  refreshPushState(pushData)
    .then(() => { if (isCurrent()) maybeShowPushRecommendation(); })
    .catch((error) => console.warn('Não foi possível verificar as notificações Push.', error));
}

function studentCourseCardTemplate(item) {
  const course = item.course || {};
  const enrollment = item.enrollment || {};
  const offering = item.offering || {};
  const group = item.group || null;
  const active = enrollment.enrollmentId === state.selectedEnrollmentId;
  const remainingDays = courseRemainingDaysLabel(offering.endDate || group?.endDate);

  return `
    <article class="student-course-card ${active ? 'is-active' : ''}">
      <div>
        <span class="status-pill ${statusClass(enrollment.status)}">
          ${escapeHtml(statusLabel(enrollment.status))}
        </span>
        <h3>${escapeHtml(course.title || 'Curso')}</h3>
        <p>${escapeHtml(course.description || 'Curso associado ao seu perfil.')}</p>
      </div>
      <dl>
        ${offering.name || group?.name ? `<div><dt>Turma</dt><dd>${escapeHtml(offering.name || group.name)}</dd></div>` : ''}
        <div><dt>Progresso</dt><dd>${Number(enrollment.progressPercent || 0)}%</dd></div>
        <div><dt>Módulos</dt><dd>${item.lessonCount || 0}</dd></div>
        <div><dt>Dias restantes</dt><dd>${escapeHtml(remainingDays)}</dd></div>
      </dl>
      ${active ? '<a class="button button-primary" href="#/lessons">Ver aulas</a>' : `
        <button class="button button-secondary" type="button"
          data-select-student-course="${escapeHtml(course.courseId)}"
          data-enrollment-id="${escapeHtml(enrollment.enrollmentId || '')}">Abrir curso</button>`}
    </article>
  `;
}

function studentSubmissionRowTemplate(item) {
  const lesson = item.lesson || {};
  const progress = item.progress || { status: 'LOCKED' };
  const activeAttempt = item.activeAttempt || null;
  const evaluationStatus = moduleEvaluationStatus(progress, activeAttempt);
  const locked = moduleContentAccessStatus(progress) === 'LOCKED';
  const reviewable = locked && activeAttempt && ['UNDER_REVIEW', 'CORRECTION_REQUIRED', 'FAILED', 'TIME_EXCEEDED'].includes(evaluationStatus);
  const lessonId = lesson.lessonId || '';
  const action = reviewable
    ? `<button class="button button-secondary button-small" type="button" data-check-attempt="${escapeHtml(activeAttempt.attemptId)}">Abrir revisão</button>`
    : `<button class="button ${locked || !lessonId ? 'button-disabled' : 'button-primary'} button-small" type="button" ${locked || !lessonId ? 'disabled' : `data-open-lesson="${escapeHtml(lessonId)}"`}>${locked ? 'Bloqueada' : 'Abrir atividade'}</button>`;
  return `
    <article class="student-status-row">
      <div class="student-status-index">${escapeHtml(String(lesson.lessonNumber || '').padStart(2, '0'))}</div>
      <div>
        <h3>${escapeHtml(lesson.title || 'Módulo')}</h3>
        <p>${escapeHtml(locked && !reviewable ? lessonLockReason(lesson) : lesson.summary || 'Atividade associada ao módulo.')}</p>
      </div>
      ${moduleStatusPairTemplate(progress, activeAttempt)}
      <div class="student-status-actions">${action}</div>
    </article>
  `;
}

function studentGradeRowTemplate(item) {
  const lesson = item.lesson || {};
  const progress = item.progress || { status: 'LOCKED' };
  const evaluationStatus = moduleEvaluationStatus(progress, item.activeAttempt);
  const score = progress.score === null || progress.score === undefined ? '-' : `${progress.score}%`;
  return `
    <article class="student-status-row student-grade-row">
      <div class="student-status-index">${escapeHtml(String(lesson.lessonNumber || '').padStart(2, '0'))}</div>
      <div>
        <h3>${escapeHtml(lesson.title || 'Módulo')}</h3>
        <p>${escapeHtml(item.activeAttempt?.reviewComments || gradeStatusMessage(evaluationStatus))}</p>
      </div>
      <strong class="student-score-value">${escapeHtml(score)}</strong>
      <span class="status-pill ${statusClass(evaluationStatus)}">${escapeHtml(statusLabel(evaluationStatus))}</span>
    </article>
  `;
}

function gradeStatusMessage(status) {
  return ({
    NOT_STARTED: 'Ainda não iniciou a atividade.',
    IN_PROGRESS: 'Atividade em curso, por submeter.',
    APPROVED: 'Módulo aprovado.'
  })[status] || reviewStatusMessage(status);
}

function courseRemainingDaysLabel(endDate) {
  if (!endDate) return 'Sem prazo';

  const end = new Date(endDate);
  if (Number.isNaN(end.getTime())) return 'Sem prazo';

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const finalDay = new Date(end.getFullYear(), end.getMonth(), end.getDate());
  const days = Math.ceil((finalDay - today) / 86400000);

  if (days < 0) return 'Terminado';
  if (days === 0) return 'Termina hoje';
  if (days === 1) return '1 dia';
  return `${days} dias`;
}

function setNotificationState(data = {}) {
  state.notifications = {
    items: Array.isArray(data.notifications) ? data.notifications : [],
    unreadCount: Number(data.unreadCount || 0),
    total: Number(data.total || 0)
  };
  updateNotificationBadge();
  syncApplicationBadge();
}

function notificationCategoryMeta(category) {
  const categories = {
    MODULE_AVAILABLE: { label: 'Módulos e exercícios', icon: 'book-open' },
    SUBMISSION_STATUS: { label: 'Estado da submissão', icon: 'clipboard-list' },
    REVIEW_FEEDBACK: { label: 'Avaliação e feedback', icon: 'message-square' },
    GENERAL: { label: 'Atualização', icon: 'bell' }
  };
  return categories[category] || categories.GENERAL;
}

function notificationItemTemplate(notification) {
  const meta = notificationCategoryMeta(notification.category);
  const actionUrl = notification.actionUrl || '#/notifications';
  return `
    <article class="notification-item ${notification.readAt ? '' : 'is-unread'}"
      data-notification-id="${escapeHtml(notification.notificationId)}">
      <div class="notification-item-icon" aria-hidden="true">
        <img src="${iconUrl(meta.icon, notification.readAt ? blueIcon : accentIcon)}" alt="">
      </div>
      <div class="notification-item-copy">
        <div class="notification-item-meta">
          <span>${escapeHtml(meta.label)}</span>
          <time>${escapeHtml(formatDate(notification.createdAt))}</time>
        </div>
        <h2>${escapeHtml(notification.title || 'Atualização')}</h2>
        <p>${escapeHtml(notification.message || '')}</p>
        <div class="notification-item-actions">
          ${actionUrl ? `<a class="button button-primary button-small" href="${escapeHtml(actionUrl)}" data-open-notification>Abrir</a>` : ''}
          ${notification.readAt ? '' : '<button class="button button-secondary button-small" type="button" data-mark-notification>Lida</button>'}
        </div>
      </div>
    </article>
  `;
}

async function renderNotifications() {
  const isCurrent = beginView();
  clearTimers();
  root.innerHTML = loadingTemplate('A carregar notificações...');

  const [home, notificationData, pushData] = await Promise.all([
    api.studentHome(state.selectedCourseId, state.selectedEnrollmentId),
    api.notifications({ limit: 100 }),
    api.pushConfiguration()
  ]);
  await refreshPushState(pushData);
  if (!isCurrent()) return;
  state.myCourses = Array.isArray(home.courses) ? home.courses : [];
  state.selectedCourseId = home.selectedCourseId || state.selectedCourseId || config.courseId || '';
  state.selectedEnrollmentId = home.selectedEnrollmentId || state.selectedEnrollmentId || '';
  state.dashboard = normalizeStudentDashboard(home);
  setNotificationState(notificationData);
  setMediaConfig(home.mediaConfig || {});
  applyBrandLogo();

  const student = state.dashboard.student || {};
  headerUser.innerHTML = profileAvatarTemplate(student, 'header-avatar');
  headerUser.title = 'Editar perfil pessoal';
  headerUser.setAttribute('aria-label', 'Editar perfil pessoal');
  headerUser.hidden = false;
  if (mobileMenuButton) mobileMenuButton.hidden = false;
  logoutButton.hidden = false;

  root.innerHTML = studentAppShell('notifications', `
    <section class="notifications-page" aria-label="Central de notificações">
      <div class="notifications-toolbar">
        <div>
          <p class="eyebrow">Atualizações da plataforma</p>
          <h2>Central de notificações</h2>
          <p>${state.notifications.unreadCount
            ? `${state.notifications.unreadCount} notificação${state.notifications.unreadCount === 1 ? '' : 'ões'} por ler.`
            : 'Não existem notificações por ler.'}</p>
        </div>
        ${state.notifications.unreadCount
          ? '<button class="button button-secondary" id="markAllNotifications" type="button">Marcar todas como lidas</button>'
          : ''}
      </div>
      <div class="notification-list">
        ${state.notifications.items.length
          ? state.notifications.items.map(notificationItemTemplate).join('')
          : '<div class="empty-note">Ainda não recebeu atualizações.</div>'}
      </div>
    </section>
  `, {
    eyebrow: 'Notificações',
    topbarTitle: 'Notificações',
    title: 'Atualizações importantes',
    description: 'Acompanhe módulos, exercícios, submissões e comentários de avaliação.',
    compactHeading: true
  });

  document.querySelector('#markAllNotifications')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    setBusy(button, true, 'A atualizar...');
    try {
      await api.markNotificationRead('', true);
      await renderNotifications();
    } catch (error) {
      handleError(error);
      setBusy(button, false);
    }
  });
  root.querySelectorAll('[data-mark-notification]').forEach((button) => {
    button.addEventListener('click', async () => {
      const item = button.closest('[data-notification-id]');
      try {
        await api.markNotificationRead(item?.dataset.notificationId || '');
        await renderNotifications();
      } catch (error) {
        handleError(error);
      }
    });
  });
  root.querySelectorAll('[data-open-notification]').forEach((link) => {
    link.addEventListener('click', () => {
      const item = link.closest('[data-notification-id]');
      if (item?.classList.contains('is-unread')) {
        api.markNotificationRead(item.dataset.notificationId).catch(() => {});
      }
    });
  });
  startNotificationPolling();
  maybeShowPushRecommendation();
  reportHeight();
}

function updateChatUnreadIndicators(unreadCount) {
  state.chat.unreadCount = Math.max(0, Number(unreadCount || 0));
  document.querySelectorAll('[data-chat-nav-badge]').forEach((badge) => {
    badge.hidden = state.chat.unreadCount === 0;
    badge.textContent = String(Math.min(state.chat.unreadCount, 99));
  });
  document.querySelectorAll('[data-chat-button]').forEach((button) => {
    button.setAttribute('aria-label', state.chat.unreadCount
      ? `Mensagens: ${state.chat.unreadCount} não lidas`
      : 'Mensagens');
  });
  syncApplicationBadge();
}

function refreshChatUnread() {
  if (!api?.hasStudentSession()) return;
  api.chatRooms()
    .then((result) => updateChatUnreadIndicators(result.unreadCount))
    .catch(() => {});
}

async function refreshAllUnreadIndicators() {
  if (!api?.hasStudentSession()) return;
  try {
    const [notificationData, chatData] = await Promise.all([
      api.notifications({ limit: 6 }),
      api.chatRooms()
    ]);
    setNotificationState(notificationData);
    updateChatUnreadIndicators(chatData.unreadCount);
  } catch {
    // The regular reconciliation cycle will retry automatically.
  }
}

async function renderChat(initialRoomId = '') {
  const isCurrent = beginView();
  clearTimers();
  root.innerHTML = loadingTemplate('A preparar as conversas...');

  const [home, notificationData] = await Promise.all([
    api.studentHome(state.selectedCourseId, state.selectedEnrollmentId),
    api.notifications({ limit: 6 })
  ]);
  if (!isCurrent()) return;
  state.myCourses = Array.isArray(home.courses) ? home.courses : [];
  state.selectedCourseId = home.selectedCourseId || state.selectedCourseId || config.courseId || '';
  state.selectedEnrollmentId = home.selectedEnrollmentId || state.selectedEnrollmentId || '';
  state.dashboard = normalizeStudentDashboard(home);
  setNotificationState(notificationData);
  setMediaConfig(home.mediaConfig || {});
  applyBrandLogo();

  const student = state.dashboard.student || {};
  headerUser.innerHTML = profileAvatarTemplate(student, 'header-avatar');
  headerUser.title = 'Editar perfil pessoal';
  headerUser.setAttribute('aria-label', 'Editar perfil pessoal');
  headerUser.hidden = false;
  if (mobileMenuButton) mobileMenuButton.hidden = false;
  logoutButton.hidden = false;

  root.innerHTML = studentAppShell('chat', '<div id="studentChatWorkspace"></div>', {
    eyebrow: 'Comunicação',
    topbarTitle: 'Mensagens',
    title: 'Conversas da formação',
    description: 'Comunique com formadores, colegas do curso e membros do seu grupo.',
    compactHeading: true
  });

  activeChatWorkspace = new ChatWorkspace({
    api,
    mount: document.querySelector('#studentChatWorkspace'),
    mode: 'student',
    initialRoomId,
    onUnreadChange: updateChatUnreadIndicators
  });
  await activeChatWorkspace.start();
  reportHeight();
}

async function renderProfile() {
  const isCurrent = beginView();
  clearTimers();
  root.innerHTML = loadingTemplate('A carregar perfil...');

  const [courseBundle, notificationData, pushData] = await Promise.all([
    api.myCourses(),
    api.notifications({ limit: 6 }),
    api.pushConfiguration()
  ]);
  state.myCourses = courseBundle.courses || [];
  state.notificationChannelInfo = courseBundle.notificationChannelInfo || null;
  setNotificationState(notificationData);
  await refreshPushState(pushData);
  if (!isCurrent()) return;
  const student = courseBundle?.student || state.dashboard?.student || {};
  const channelInfo = state.notificationChannelInfo || {};
  const telegramInfo = channelInfo.telegram || {};
  const telegramLinked = Boolean(student.telegramLinked);
  const whatsappActive = Boolean(student.whatsappOptIn && channelInfo.whatsapp?.configured);
  const emailActive = Boolean(student.emailOptIn && channelInfo.email?.configured);
  const telegramActive = Boolean(student.telegramOptIn && telegramLinked && telegramInfo.configured);
  const pushInfo = state.push.configuration || channelInfo.push || {};
  const pushSupported = supportsWebPush();
  const pushActive = Boolean(pushSupported && pushInfo.configured && state.push.subscribedOnDevice);
  const pushBlocked = pushSupported && Notification.permission === 'denied';
  headerUser.innerHTML = profileAvatarTemplate(student, 'header-avatar');
  headerUser.title = 'Editar perfil pessoal';
  headerUser.setAttribute('aria-label', 'Editar perfil pessoal');
  headerUser.hidden = false;
  if (mobileMenuButton) mobileMenuButton.hidden = false;
  logoutButton.hidden = false;

  root.innerHTML = studentAppShell('profile', `
    <section class="profile-shell profile-shell-modern">
      <div class="profile-header-card">
        <div class="profile-identity">
          <div class="profile-photo-frame profile-photo-frame-large">
            ${profilePhotoTemplate(student)}
          </div>
          <div>
            <p class="eyebrow">Perfil pessoal</p>
            <h1>${escapeHtml(student.fullName || 'Estudante')}</h1>
            <p>${escapeHtml(student.publicStudentId || '')}  -  ${escapeHtml(student.email || '')}</p>
          </div>
        </div>
        <div class="profile-status-grid" aria-label="Resumo do perfil">
          <div>
            <span>ID público</span>
            <strong>${escapeHtml(student.publicStudentId || '-')}</strong>
          </div>
          <div>
            <span>Cursos</span>
            <strong>${state.myCourses.length}</strong>
          </div>
          <div>
            <span>Estado</span>
            <strong>${escapeHtml(statusLabel(student.status || 'ACTIVE'))}</strong>
          </div>
        </div>
      </div>

      <div class="profile-workspace">
        <form id="profileForm" class="profile-card profile-form form-stack">
          <div class="profile-section-heading">
            <div>
              <p class="eyebrow">Dados gerais</p>
              <h2>Informações pessoais</h2>
            </div>
          </div>

          <div class="profile-photo-editor">
            <div class="profile-photo-preview" id="profilePhotoPreview">
              ${profilePhotoTemplate(student)}
            </div>
            <label class="file-control">
              <span>Fotografia de perfil</span>
              <input name="profilePhotoFile" id="profilePhotoFile" type="file" accept="image/jpeg,image/png,image/webp">
              <span class="button button-secondary profile-photo-button">Selecionar fotografia</span>
              <small id="profilePhotoFileName">Nenhum ficheiro selecionado.</small>
              <small>Use uma imagem clara em JPG, PNG ou WebP.</small>
            </label>
            ${student.profilePhotoUrl ? `
              <label class="checkbox-line">
                <input type="checkbox" name="removeProfilePhoto" value="true">
                Remover fotografia atual
              </label>
            ` : ''}
          </div>

          <div class="profile-form-grid">
            <label>
              <span>Nome completo</span>
              <input name="fullName" value="${escapeHtml(student.fullName || '')}" required>
            </label>
            <div class="profile-email-control">
              <label>
                <span>Email de acesso</span>
                <input value="${escapeHtml(student.email || '')}" readonly aria-describedby="profileEmailHint">
              </label>
              <button class="button button-secondary button-small" id="changeProfileEmailButton" type="button">Alterar email</button>
              <small id="profileEmailHint">A alteração exige a palavra-passe atual e encerra todas as sessões.</small>
            </div>
            <label>
              <span>País</span>
              <input name="country" value="${escapeHtml(student.country || '')}">
            </label>
            <label>
              <span>Telefone</span>
              <input name="phone" value="${escapeHtml(student.phone || '')}" placeholder="+258 84 000 0000">
            </label>
            <label>
              <span>Organização</span>
              <input name="organization" value="${escapeHtml(student.organization || '')}">
            </label>
            <label>
              <span>Função profissional</span>
              <input name="jobTitle" value="${escapeHtml(student.jobTitle || '')}">
            </label>
          </div>

          <label>
            <span>Interesses académicos ou profissionais</span>
            <textarea name="interests" rows="5">${escapeHtml(student.interests || '')}</textarea>
          </label>

          <fieldset class="profile-notification-settings">
            <legend>Preferências de notificações</legend>
            <p class="profile-notification-intro">Escolha livremente um ou vários canais. A central de notificações da plataforma permanece sempre ativa.</p>
            <div class="profile-notification-channels">
              <label class="checkbox-line notification-consent-option notification-channel-option">
                <input type="checkbox" name="whatsappOptIn" value="true" ${student.whatsappOptIn ? 'checked' : ''}>
                <span>
                  <strong>WhatsApp</strong>
                  <small>Atualizações académicas enviadas para o telefone indicado no perfil.</small>
                  <span class="notification-channel-state ${whatsappActive ? 'is-active' : ''}">${whatsappActive ? 'Ativo' : student.whatsappOptIn ? 'Autorizado' : 'Opcional'}</span>
                </span>
              </label>
              <label class="checkbox-line notification-consent-option notification-channel-option">
                <input type="checkbox" name="emailOptIn" value="true" ${student.emailOptIn ? 'checked' : ''}>
                <span>
                  <strong>Email</strong>
                  <small>Mensagens enviadas para ${escapeHtml(student.email || 'o email da conta')}.</small>
                  <span class="notification-channel-state ${emailActive ? 'is-active' : ''}">${emailActive ? 'Ativo' : student.emailOptIn ? 'Autorizado' : 'Opcional'}</span>
                </span>
              </label>
              <div class="notification-consent-option notification-channel-option notification-telegram-option">
                <input type="checkbox" name="telegramOptIn" value="true" ${student.telegramOptIn ? 'checked' : ''} ${telegramLinked ? '' : 'disabled'} aria-label="Receber atualizações pelo Telegram">
                <span>
                  <strong>Telegram</strong>
                  <small>${telegramLinked
                    ? 'Conta associada ao bot oficial. Pode suspender as mensagens sem remover a associação.'
                    : telegramInfo.linkingAvailable
                      ? `Associe a sua conta através do bot @${escapeHtml(telegramInfo.botUsername || '')}.`
                      : 'A associação ainda não foi disponibilizada pela administração.'}</small>
                  <span class="notification-channel-state ${telegramActive ? 'is-active' : ''}">${telegramLinked ? (telegramActive ? 'Ativo' : student.telegramOptIn ? 'Autorizado' : 'Associado') : 'Não associado'}</span>
                  <span class="notification-telegram-actions" id="telegramLinkActions">
                    ${telegramLinked ? `
                      <button class="button button-secondary" id="telegramUnlinkButton" type="button">Remover associação</button>
                    ` : `
                      <button class="button button-secondary" id="telegramLinkButton" type="button" ${telegramInfo.linkingAvailable ? '' : 'disabled'}>Associar Telegram</button>
                      <a class="button button-secondary" id="telegramOpenLink" href="${escapeHtml(state.telegramLinkUrl || '#')}" target="_blank" rel="noopener noreferrer" ${state.telegramLinkUrl ? '' : 'hidden'}>Abrir bot</a>
                      <button class="button button-primary" id="telegramConfirmButton" type="button" ${state.telegramLinkToken ? '' : 'hidden'}>Confirmar associação</button>
                    `}
                  </span>
                </span>
              </div>
              <div class="notification-consent-option notification-channel-option notification-push-option">
                <span class="notification-channel-icon" aria-hidden="true"><img src="${iconUrl('bell-ring', blueIcon)}" alt=""></span>
                <span>
                  <strong>Notificações Push</strong>
                  <small>${!pushSupported
                    ? 'Este navegador não suporta Web Push ou a plataforma não está aberta por HTTPS.'
                    : pushBlocked
                      ? 'As notificações estão bloqueadas nas definições deste navegador.'
                    : !pushInfo.configured
                      ? 'O canal Push ainda precisa de ser ativado pela administração.'
                      : pushActive
                        ? 'Este dispositivo recebe avisos mesmo quando a plataforma está fechada.'
                        : isIosDevice() && !isStandaloneApp()
                          ? 'No iPhone ou iPad, guarde a aplicação no ecrã principal antes de ativar.'
                          : 'Ative avisos de módulos, prazos e avaliações neste dispositivo.'}</small>
                  <span class="notification-channel-state ${pushActive ? 'is-active' : ''}">${pushActive ? 'Ativo neste dispositivo' : pushBlocked ? 'Bloqueado no navegador' : state.push.subscriptionCount ? `${state.push.subscriptionCount} dispositivo(s) associado(s)` : 'Opcional'}</span>
                  <span class="notification-push-actions">
                    ${!isStandaloneApp() ? '<button class="button button-secondary" id="installWebAppButton" type="button">Guardar aplicação</button>' : ''}
                    ${pushActive
                      ? '<button class="button button-secondary" id="disablePushButton" type="button">Desativar neste dispositivo</button>'
                      : `<button class="button button-primary" id="enablePushButton" type="button" ${pushSupported && pushInfo.configured && !pushBlocked ? '' : 'disabled'}>Ativar notificações</button>`}
                  </span>
                </span>
              </div>
            </div>
            <div class="notification-preference-grid">
              <label class="checkbox-line">
                <input type="checkbox" name="notifyModuleAvailable" value="true" ${student.notificationPreferences?.MODULE_AVAILABLE !== false ? 'checked' : ''}>
                Módulos e exercícios disponíveis
              </label>
              <label class="checkbox-line">
                <input type="checkbox" name="notifySubmissionStatus" value="true" ${student.notificationPreferences?.SUBMISSION_STATUS !== false ? 'checked' : ''}>
                Mudanças no estado das submissões
              </label>
              <label class="checkbox-line">
                <input type="checkbox" name="notifyReviewFeedback" value="true" ${student.notificationPreferences?.REVIEW_FEEDBACK !== false ? 'checked' : ''}>
                Comentários e resultados de avaliação
              </label>
              <label class="checkbox-line">
                <input type="checkbox" name="notifyGeneral" value="true" ${student.notificationPreferences?.GENERAL !== false ? 'checked' : ''}>
                Comunicados gerais
              </label>
            </div>
            <small>Ao ativar um canal, autoriza apenas notificações académicas e pode retirar a autorização a qualquer momento.</small>
          </fieldset>

          <div class="profile-actions">
            <a class="button button-secondary" href="#/">Voltar ao curso</a>
            <button class="button button-primary" type="submit">Guardar perfil</button>
          </div>
        </form>

        <div class="profile-side-column">
          <form id="passwordForm" class="profile-card profile-security form-stack">
            <div class="profile-section-heading">
              <div>
                <p class="eyebrow">Segurança</p>
                <h2>Alterar palavra-passe de acesso</h2>
              </div>
            </div>
            <label>
              <span>Palavra-passe atual</span>
              <input type="password" name="currentAccessCode" autocomplete="current-password" required>
            </label>
            <label>
              <span>Nova palavra-passe</span>
              <input type="password" name="newAccessCode" autocomplete="new-password" minlength="8" required>
            </label>
            <label>
              <span>Confirmar a nova palavra-passe</span>
              <input type="password" name="confirmAccessCode" autocomplete="new-password" minlength="8" required>
            </label>
            <div class="profile-security-note">
              Ao alterar a palavra-passe, será necessário iniciar sessão novamente.
            </div>
            <div class="profile-actions">
              <button class="button button-primary" type="submit">Alterar palavra-passe</button>
            </div>
          </form>

          <section class="profile-card profile-exit">
            <div class="profile-section-heading">
              <div>
                <p class="eyebrow">Sessão</p>
                <h2>Terminar acesso</h2>
              </div>
            </div>
            <p>Saia da plataforma quando terminar de usar este dispositivo.</p>
            <button class="button button-secondary" id="profileLogoutButton" type="button">Sair da conta</button>
          </section>
        </div>
      </div>
    </section>
  `, {
    eyebrow: 'Perfil e configurações',
    title: 'Perfil pessoal',
    description: 'Atualize os seus dados, fotografia e palavra-passe de acesso.'
  });

  document.querySelector('#profileForm').addEventListener('submit', saveProfile);
  document.querySelector('#passwordForm').addEventListener('submit', changePassword);
  document.querySelector('#profileLogoutButton').addEventListener('click', logout);
  document.querySelector('#changeProfileEmailButton')?.addEventListener('click', () => showEmailChangeDialog(student));
  document.querySelector('#telegramLinkButton')?.addEventListener('click', startTelegramLink);
  document.querySelector('#telegramConfirmButton')?.addEventListener('click', confirmTelegramLink);
  document.querySelector('#telegramUnlinkButton')?.addEventListener('click', unlinkTelegram);
  document.querySelector('#installWebAppButton')?.addEventListener('click', async (event) => {
    await installWebApp(event.currentTarget);
  });
  document.querySelector('#enablePushButton')?.addEventListener('click', async (event) => {
    if (await enablePushNotifications(event.currentTarget)) await renderProfile();
  });
  document.querySelector('#disablePushButton')?.addEventListener('click', async (event) => {
    if (await disablePushNotifications(event.currentTarget)) await renderProfile();
  });
  bindProfilePhotoPreview(student);
  startNotificationPolling();
  showProfileEngagementPrompt();
  reportHeight();
}

async function saveProfile(event) {
  event.preventDefault();

  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  const formData = new FormData(form);
  const values = Object.fromEntries(formData.entries());
  const profilePhotoFile = form.querySelector('[name="profilePhotoFile"]')?.files?.[0] || null;

  values.profilePhotoFile = profilePhotoFile && profilePhotoFile.size ? profilePhotoFile : null;
  values.removeProfilePhoto = formData.get('removeProfilePhoto') === 'true' ? 'true' : '';
  values.whatsappOptIn = formData.get('whatsappOptIn') === 'true';
  values.emailOptIn = formData.get('emailOptIn') === 'true';
  values.telegramOptIn = formData.get('telegramOptIn') === 'true';
  values.notificationPreferences = {
    MODULE_AVAILABLE: formData.get('notifyModuleAvailable') === 'true',
    SUBMISSION_STATUS: formData.get('notifySubmissionStatus') === 'true',
    REVIEW_FEEDBACK: formData.get('notifyReviewFeedback') === 'true',
    GENERAL: formData.get('notifyGeneral') === 'true'
  };
  delete values.notifyModuleAvailable;
  delete values.notifySubmissionStatus;
  delete values.notifyReviewFeedback;
  delete values.notifyGeneral;
  setBusy(button, true, 'A guardar...');

  try {
    const result = await api.updateMyProfile(values);
    if (state.dashboard) state.dashboard.student = result.student;
    showToast('Perfil atualizado.', 'success');
    await renderProfile();
  } catch (error) {
    handleError(error);
  } finally {
    setBusy(button, false);
  }
}

async function changePassword(event) {
  event.preventDefault();

  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  const formData = new FormData(form);
  const currentAccessCode = String(formData.get('currentAccessCode') || '');
  const newAccessCode = String(formData.get('newAccessCode') || '');
  const confirmAccessCode = String(formData.get('confirmAccessCode') || '');

  if (newAccessCode !== confirmAccessCode) {
    showToast('A confirmação da nova palavra-passe não corresponde.', 'error');
    return;
  }

  setBusy(button, true, 'A alterar...');

  try {
    await api.changeMyAccessCode(currentAccessCode, newAccessCode);
    state.dashboard = null;
    state.myCourses = [];
    location.hash = '';
    showToast('Palavra-passe alterada. Inicie sessão novamente.', 'success');
    renderLogin();
  } catch (error) {
    handleError(error);
  } finally {
    setBusy(button, false);
  }
}

function showEmailChangeDialog(student) {
  const overlay = document.createElement('div');
  overlay.className = 'dialog-overlay';
  overlay.innerHTML = `
    <div class="dialog-card email-change-dialog" role="dialog" aria-modal="true" aria-labelledby="emailChangeTitle">
      <button class="dialog-close" type="button" aria-label="Fechar">x</button>
      <p class="eyebrow">Segurança da conta</p>
      <h2 id="emailChangeTitle">Alterar email de acesso</h2>
      <p class="recovery-note">Confirme cuidadosamente o novo endereço. Depois da alteração terá de iniciar sessão novamente.</p>
      <form id="studentEmailChangeForm" class="form-stack">
        <label>
          <span>Email atual</span>
          <input type="email" value="${escapeHtml(student.email || '')}" readonly>
        </label>
        <label>
          <span>Novo email</span>
          <input type="email" name="newEmail" autocomplete="email" maxlength="254" required>
        </label>
        <label>
          <span>Confirmar novo email</span>
          <input type="email" name="confirmEmail" autocomplete="off" maxlength="254" required>
        </label>
        <label>
          <span>Palavra-passe atual</span>
          <input type="password" name="currentAccessCode" autocomplete="current-password" required>
        </label>
        <label class="checkbox-line email-change-confirmation">
          <input type="checkbox" name="acknowledge" value="true" required>
          <span>Compreendo que todas as sessões serão encerradas e que as notificações por email terão de ser novamente autorizadas.</span>
        </label>
        <div class="form-message form-message-error" id="studentEmailChangeError" role="alert" hidden></div>
        <div class="dialog-actions">
          <button class="button button-secondary" type="button" data-cancel-email-change>Cancelar</button>
          <button class="button button-primary" type="submit">Alterar email</button>
        </div>
      </form>
    </div>
  `;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.querySelector('.dialog-close')?.addEventListener('click', close);
  overlay.querySelector('[data-cancel-email-change]')?.addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });
  overlay.querySelector('#studentEmailChangeForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    const errorBox = form.querySelector('#studentEmailChangeError');
    const button = form.querySelector('button[type="submit"]');
    const newEmail = String(values.newEmail || '').trim().toLowerCase();
    const confirmEmail = String(values.confirmEmail || '').trim().toLowerCase();
    if (newEmail !== confirmEmail) {
      errorBox.textContent = 'A confirmação do novo email não corresponde.';
      errorBox.hidden = false;
      form.elements.confirmEmail.focus();
      return;
    }
    errorBox.hidden = true;
    setBusy(button, true, 'A alterar...');
    try {
      const result = await api.changeMyEmail(
        values.currentAccessCode,
        newEmail,
        confirmEmail,
        values.acknowledge === 'true'
      );
      close();
      state.dashboard = null;
      state.myCourses = [];
      state.notificationChannelInfo = null;
      location.hash = '';
      renderLogin();
      const loginEmail = document.querySelector('#loginForm [name="email"]');
      if (loginEmail) loginEmail.value = result.email || newEmail;
      showToast('Email alterado com segurança. Inicie sessão com o novo endereço.', 'success');
    } catch (error) {
      errorBox.textContent = error.message || 'Não foi possível alterar o email.';
      errorBox.hidden = false;
      form.elements.currentAccessCode.value = '';
      form.elements.currentAccessCode.focus();
    } finally {
      setBusy(button, false);
      reportHeight();
    }
  });
  overlay.querySelector('[name="newEmail"]')?.focus();
  reportHeight();
}

function bindProfilePhotoPreview(student) {
  const input = document.querySelector('[name="profilePhotoFile"]');
  const preview = document.querySelector('#profilePhotoPreview');
  const fileName = document.querySelector('#profilePhotoFileName');
  if (!input || !preview) return;

  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (!file) {
      if (fileName) fileName.textContent = 'Nenhum ficheiro selecionado.';
      preview.innerHTML = profilePhotoTemplate(student);
      return;
    }

    if (!file.type.startsWith('image/')) {
      showToast('Selecione uma imagem válida.', 'error');
      input.value = '';
      if (fileName) fileName.textContent = 'Nenhum ficheiro selecionado.';
      preview.innerHTML = profilePhotoTemplate(student);
      return;
    }

    if (fileName) fileName.textContent = file.name;
    const objectUrl = URL.createObjectURL(file);
    preview.innerHTML = profileAvatarTemplate({
      ...student,
      profilePhotoUrl: objectUrl
    }, 'profile-photo-image');
  });
}

function profileInitials(fullName) {
  const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
  return `${parts[0]?.[0] || 'E'}${parts.length > 1 ? parts.at(-1)[0] : ''}`.toUpperCase();
}

function profilePhotoTemplate(student) {
  return profileAvatarTemplate(student, 'profile-photo-image');
}

function profileAvatarTemplate(student, className = '') {
  const initials = profileInitials(student?.fullName || student?.email);
  const photoUrl = safeImageUrl(student?.profilePhotoUrl);
  const classes = className ? ` class="${escapeHtml(className)}"` : '';

  if (photoUrl) {
    return `<img${classes} src="${escapeHtml(photoUrl)}" alt="Fotografia de ${escapeHtml(student?.fullName || 'estudante')}" data-profile-photo="true" data-profile-initials="${escapeHtml(initials)}" referrerpolicy="no-referrer">`;
  }

  return `<span${classes}>${escapeHtml(initials)}</span>`;
}

function safeImageUrl(url) {
  const value = String(url || '').trim();
  if (!value) return '';

  try {
    const parsed = new URL(value, window.location.href);
    if (!['http:', 'https:', 'blob:', 'data:'].includes(parsed.protocol)) return '';
    return imageDisplayUrl(parsed.href) || parsed.href;
  } catch {
    return '';
  }
}

function handleProfilePhotoError(event) {
  const image = event.target;
  if (!(image instanceof HTMLImageElement) || !image.dataset.profilePhoto) return;

  const fallback = document.createElement('span');
  fallback.className = image.className;
  fallback.textContent = image.dataset.profileInitials || 'E';
  image.replaceWith(fallback);
}

function lessonCardTemplate(item) {
  const { lesson, progress, activeAttempt } = item;
  const locked = moduleContentAccessStatus(progress) === 'LOCKED';
  const evaluationStatus = moduleEvaluationStatus(progress, activeAttempt);
  const reviewState = [
    'UNDER_REVIEW',
    'CORRECTION_REQUIRED',
    'FAILED',
    'TIME_EXCEEDED'
  ].includes(evaluationStatus);

  let action;

  if (locked && reviewState && activeAttempt) {
    action = `
      <button class="button button-secondary" type="button"
        data-check-attempt="${escapeHtml(activeAttempt.attemptId)}">
        Consultar avaliação
      </button>
    `;
  } else if (!locked) {
    action = `
      <button class="button button-primary" type="button"
        data-open-lesson="${escapeHtml(lesson.lessonId)}">
        ${evaluationStatus === 'APPROVED' ? 'Rever aula' : reviewState ? 'Ver conteúdo e avaliação' : 'Abrir aula'}
      </button>
    `;
  } else {
    action = '<button class="button button-disabled" type="button" disabled>Aula bloqueada</button>';
  }

  return `
    <article class="lesson-card ${locked ? 'is-locked' : ''}">
      <div class="lesson-number">${lesson.lessonNumber}</div>
      <div class="lesson-card-body">
        <div class="lesson-card-topline">
          ${moduleStatusPairTemplate(progress, activeAttempt)}
          <span>${lesson.theoryMinutes + lesson.exerciseMinutes + lesson.individualMinutes} min</span>
        </div>
        <h3>${escapeHtml(lesson.title)}</h3>
        <p>${escapeHtml(lesson.summary)}</p>
        <div class="lesson-meta">
          <span>Teoria: ${lesson.theoryMinutes} min</span>
          <span>Prática: ${lesson.exerciseMinutes + lesson.individualMinutes} min</span>
        </div>
        ${locked && !reviewState ? `<p class="lesson-lock-reason">${escapeHtml(lessonLockReason(lesson))}</p>` : ''}
        ${progress.score !== null && progress.score !== undefined
          ? `<p class="score-line">Classificação: <strong>${progress.score}%</strong></p>`
          : ''}
        <div class="lesson-card-actions">${action}</div>
      </div>
    </article>
  `;
}

async function openLesson(lessonId) {
  const isCurrent = beginView();
  clearTimers();
  root.innerHTML = loadingTemplate('A carregar a aula...');

  const lessonData = await api.getLesson(lessonId, state.selectedEnrollmentId);
  if (!isCurrent()) return;
  state.lesson = lessonData;

  let activeAttempt = lessonData.activeAttempt || state.dashboard?.lessons?.find(
    (item) => item.lesson.lessonId === lessonId
  )?.activeAttempt || null;

  if (moduleEvaluationStatus(lessonData.progress, activeAttempt) === 'NOT_STARTED') {
    activeAttempt = null;
  }

  let attemptData = null;
  if (activeAttempt) {
    attemptData = await api.attemptStatus(activeAttempt.attemptId);
    if (!isCurrent()) return;
    activeAttempt = attemptData.attempt;
  }

  state.attempt = activeAttempt;
  state.attemptData = attemptData;

  root.innerHTML = `
    <div class="lesson-layout">
      <aside class="lesson-sidebar">
        <button class="text-button lesson-back-button" id="backDashboard">
          <img src="${iconUrl('arrow-left', blueIcon)}" alt="">
          Todas as aulas
        </button>
        <p class="eyebrow">Aula ${lessonData.lesson.lessonNumber}</p>
        <h2>${escapeHtml(lessonData.lesson.title)}</h2>
        <div class="lesson-time-summary">
          <span>Teoria<strong>${lessonData.lesson.theoryMinutes} min</strong></span>
          <span>Exercícios<strong>${lessonData.lesson.exerciseMinutes} min</strong></span>
          <span>Individual<strong>${lessonData.lesson.individualMinutes} min</strong></span>
          <span>Submissão<strong>${lessonData.lesson.submissionDurationMinutes} min</strong></span>
        </div>
        <nav id="lessonNavigation" class="lesson-navigation" aria-label="Secções da aula"></nav>
      </aside>

      <div class="lesson-main">
        <header class="lesson-header">
          ${moduleStatusPairTemplate(lessonData.progress, activeAttempt)}
          <h1>${escapeHtml(lessonData.lesson.title)}</h1>
          <p>${escapeHtml(lessonData.lesson.summary)}</p>
        </header>

        <div id="lessonContent">
          ${lessonData.content.map(contentSectionTemplate).join('')}
        </div>

        <section id="assessmentArea" class="assessment-area">
          ${assessmentTemplate(lessonData, activeAttempt, attemptData)}
        </section>
        ${lessonStepsTemplate(lessonId)}
      </div>
    </div>
  `;

  document.querySelector('#backDashboard').addEventListener('click', () => {
    location.hash = '#/lessons';
  });

  buildLessonNavigation();
  bindAssessmentEvents();

  if (activeAttempt?.status === 'IN_PROGRESS') {
    startTimer(activeAttempt.deadlineAt);
    startStatusPoll(activeAttempt.attemptId);
  }

  renderMath();
}

function lessonStepsTemplate(lessonId) {
  const lessons = state.dashboard?.lessons || [];
  const index = lessons.findIndex((item) => item.lesson.lessonId === lessonId);
  if (index < 0 || lessons.length < 2) return '';
  const step = (item, label) => {
    if (!item) return '<span></span>';
    const title = escapeHtml(item.lesson.title);
    return moduleContentAccessStatus(item.progress) === 'AVAILABLE'
      ? `<a href="#/lesson/${escapeHtml(item.lesson.lessonId)}"><small>${label}</small><strong>${title}</strong></a>`
      : `<div><small>${label}</small><strong>${title}</strong><p>${escapeHtml(lessonLockReason(item.lesson))}</p></div>`;
  };
  return `
    <nav class="lesson-steps" aria-label="Outras aulas">
      ${step(lessons[index - 1], 'Aula anterior')}
      ${step(lessons[index + 1], 'Aula seguinte')}
    </nav>
  `;
}

function contentSectionTemplate(section) {
  return `
    <article class="content-section" id="section-${escapeHtml(section.contentId)}">
      <div class="content-section-label">${escapeHtml(section.sectionType)}</div>
      <h2>${escapeHtml(section.title)}</h2>
      <div class="rich-content">${safeHtml(section.bodyHtml)}</div>
    </article>
  `;
}

function assessmentTemplate(lessonData, attempt, attemptData) {
  const evaluationStatus = moduleEvaluationStatus(lessonData.progress, attempt);
  const effectiveAttempt = evaluationStatus === 'NOT_STARTED' ? null : attempt;
  const status = effectiveAttempt?.status || evaluationStatus;

  if (evaluationStatus === 'APPROVED') {
    return `
      <div class="completion-card">
        <div class="completion-icon"><img src="${iconUrl('circle-check', accentIcon)}" alt=""></div>
        <h2>Aula aprovada</h2>
        <p>Obteve ${lessonData.progress.score}% e pode rever todo o conteúdo.</p>
        ${submittedFilesPanelTemplate(attemptData)}
        <button class="button button-secondary" id="backApproved">Voltar ao curso</button>
      </div>
    `;
  }

  if (['UNDER_REVIEW', 'CORRECTION_REQUIRED', 'FAILED', 'TIME_EXCEEDED'].includes(status)) {
    return reviewStateTemplate(effectiveAttempt, attemptData?.latestReview, attemptData);
  }

  if (!effectiveAttempt) {
    const minutes = lessonData.lesson.submissionDurationMinutes
      || lessonData.lesson.exerciseMinutes + lessonData.lesson.individualMinutes
      || 180;
    const availableFrom = lessonData.lesson.availableFrom ? new Date(lessonData.lesson.availableFrom) : null;
    const availableUntil = lessonData.lesson.availableUntil ? new Date(lessonData.lesson.availableUntil) : null;
    const now = new Date();
    if (availableFrom && availableFrom > now) {
      return `<div class="start-assessment-card"><p class="eyebrow">Avaliação agendada</p><h2>Ainda não disponível</h2><p>Poderá iniciar a partir de ${escapeHtml(formatDate(availableFrom))}.</p></div>`;
    }
    if (availableUntil && availableUntil <= now) {
      return '<div class="start-assessment-card"><p class="eyebrow">Avaliação encerrada</p><h2>A janela terminou</h2><p>Contacte a administração caso necessite de uma exceção individual.</p></div>';
    }
    const attemptLimit = Number(lessonData.lesson.attemptLimit || 1);
    return `
      <div class="start-assessment-card">
        <p class="eyebrow">Avaliação prática</p>
        <h2>Preparado para iniciar?</h2>
        <p>
          Ao iniciar, o temporizador de ${minutes} minutos começará no servidor
          e continuará mesmo que feche a página.
        </p>
        <p class="field-hint">Limite: ${attemptLimit} tentativa(s)${availableUntil ? ` · disponível até ${escapeHtml(formatDate(availableUntil))}` : ''}.</p>
        <button class="button button-primary" id="startAttempt">Iniciar exercícios</button>
      </div>
    `;
  }

  return attemptFormTemplate(lessonData, effectiveAttempt, attemptData);
}

function attemptFormTemplate(lessonData, attempt, attemptData) {
  const answerMap = new Map(
    (attemptData?.answers || []).map((answer) => [answer.questionId, answer])
  );
  const attemptQuestions = attemptData?.questions?.length
    ? attemptData.questions
    : lessonData.questions;

  return `
    <div class="attempt-header">
      <div>
        <p class="eyebrow">Tentativa ${attempt.attemptNumber}</p>
        <h2>Respostas e submissão</h2>
      </div>
      <div class="timer-card">
        <span>Tempo restante</span>
        <strong id="attemptTimer">${formatDuration(attempt.remainingSeconds)}</strong>
      </div>
    </div>

    ${attempt.attemptNumber > 1 ? '<p class="success-note">Reveja as respostas disponíveis e carregue os documentos corretos para este novo envio.</p>' : ''}
    <div class="question-list">
      ${attemptQuestions.map((question) => {
        return questionTemplate(question, answerMap.get(question.questionId));
      }).join('')}
    </div>

    <section class="upload-panel">
      <div>
        <p class="eyebrow">Documentos obrigatórios</p>
        <h3>Carregue fotografias ou ficheiros</h3>
        <p>As imagens serão otimizadas antes do envio. Confirme que todos os cálculos estão legíveis.</p>
      </div>

      <div class="upload-methods">
        <label class="upload-dropzone" for="exerciseFiles">
          <input id="exerciseFiles" type="file" multiple
            accept=".jpg,.jpeg,.png,.webp,.pdf,.doc,.docx,.xls,.xlsx">
          <span class="upload-icon"><img src="${iconUrl('upload', blueIcon)}" alt=""></span>
          <strong>Selecionar ficheiros</strong>
          <small>JPG, PNG, WebP, PDF, Word ou Excel</small>
        </label>

        <form id="driveUploadForm" class="drive-upload-form">
          <label>
            <span>Imagem por link do Google Drive</span>
            <input id="driveImageUrl" type="url" name="driveImageUrl"
              placeholder="https://drive.google.com/file/d/.../view">
          </label>
          <button class="button button-secondary" type="submit">Carregar imagem</button>
          <p class="field-hint">
            Use um link público para uma imagem. A plataforma lê a imagem e envia-a pela mesma submissão.
          </p>
        </form>
      </div>

      <div id="uploadProgress" class="upload-progress" hidden></div>
      <div id="uploadedFiles" class="uploaded-files">
        ${(attemptData?.files || []).length
          ? attemptData.files.map(fileTemplate).join('')
          : '<p class="empty-note">Nenhum ficheiro carregado.</p>'}
      </div>
    </section>

    <div class="submission-box">
      <label class="authorship-check">
        <input type="checkbox" id="authorshipConfirmation">
        <span>Confirmo que resolvi pessoalmente os exercícios apresentados.</span>
      </label>
      <button class="button button-primary" id="submitAttempt">Submeter atividade</button>
      <p class="submission-warning">
        Depois da submissão, as respostas e os ficheiros deixam de poder ser alterados.
      </p>
    </div>
  `;
}

function questionTemplate(question, answer = null) {
  const selected = parseSelectedOptions(answer?.selectedOptionId);
  let field;

  if (['SINGLE_CHOICE', 'TRUE_FALSE'].includes(question.questionType)) {
    field = optionListTemplate(question, selected, 'radio');
  } else if (question.questionType === 'MULTIPLE_CHOICE') {
    field = optionListTemplate(question, selected, 'checkbox');
  } else {
    field = `
      <textarea rows="${question.questionType === 'LONG_TEXT' ? 6 : 3}"
        data-answer-text="${escapeHtml(question.questionId)}"
        aria-label="Resposta à questão ${escapeHtml(String(question.questionOrder))}"
        placeholder="Escreva a sua resposta...">${escapeHtml(answer?.answerText || '')}</textarea>
    `;
  }

  return `
    <article class="question-card" data-question="${escapeHtml(question.questionId)}">
      <div class="question-number">Questão ${question.questionOrder}</div>
      <h3>${escapeHtml(question.prompt)}</h3>
      <p class="question-points">${question.isRequired ? 'Resposta obrigatória' : 'Resposta opcional'}</p>
      ${field}
      <div class="save-indicator" role="status" data-save-indicator="${escapeHtml(question.questionId)}"></div>
    </article>
  `;
}

function optionListTemplate(question, selected, inputType) {
  return `
    <div class="option-list">
      ${question.options.map((option) => `
        <label class="option-item">
          <input type="${inputType}"
            name="question-${escapeHtml(question.questionId)}"
            value="${escapeHtml(option.optionId)}"
            ${selected.includes(option.optionId) ? 'checked' : ''}>
          <span class="option-label">${escapeHtml(option.optionLabel)}</span>
          <span>${escapeHtml(option.optionText)}</span>
        </label>
      `).join('')}
    </div>
  `;
}

function fileTemplate(file) {
  const contentUrl = file.contentUrl || file.driveUrl || '';
  return `
    <div class="uploaded-file" data-file="${escapeHtml(file.fileId)}">
      <div>
        <strong>${escapeHtml(file.fileName)}</strong>
        <span>${escapeHtml(formatBytes(file.sizeBytes))}</span>
      </div>
      <div class="file-actions">
        <button type="button" data-open-student-file="${escapeHtml(file.fileId)}"
          data-file-url="${escapeHtml(contentUrl)}" data-file-name="${escapeHtml(file.fileName || 'ficheiro')}">Abrir</button>
        <button type="button" data-download-student-file="${escapeHtml(file.fileId)}"
          data-file-url="${escapeHtml(contentUrl)}" data-file-name="${escapeHtml(file.fileName || 'ficheiro')}">Baixar</button>
        <button type="button" data-delete-file="${escapeHtml(file.fileId)}">Eliminar</button>
      </div>
    </div>
  `;
}

function submittedFileTemplate(file) {
  const contentUrl = file.contentUrl || file.driveUrl || '';
  return `
    <div class="uploaded-file" data-file="${escapeHtml(file.fileId)}">
      <div>
        <strong>${escapeHtml(file.fileName)}</strong>
        <span>${escapeHtml(formatBytes(file.sizeBytes))}</span>
      </div>
      <div class="file-actions">
        <button type="button" data-open-student-file="${escapeHtml(file.fileId)}"
          data-file-url="${escapeHtml(contentUrl)}" data-file-name="${escapeHtml(file.fileName || 'ficheiro')}">Abrir</button>
        <button type="button" data-download-student-file="${escapeHtml(file.fileId)}"
          data-file-url="${escapeHtml(contentUrl)}" data-file-name="${escapeHtml(file.fileName || 'ficheiro')}">Baixar</button>
      </div>
    </div>
  `;
}

function submittedFilesPanelTemplate(attemptData) {
  const submittedFiles = attemptData?.files || [];
  if (!submittedFiles.length) return '';
  return `
    <section class="upload-panel submitted-files-panel" aria-label="Ficheiros submetidos">
      <div>
        <p class="eyebrow">Documentos da tentativa</p>
        <h3>Ficheiros submetidos</h3>
        <p>Estes documentos estão preservados em modo somente leitura.</p>
      </div>
      <div class="uploaded-files">
        ${submittedFiles.map(submittedFileTemplate).join('')}
      </div>
    </section>
  `;
}

function assessmentFeedbackTemplate(attemptData) {
  const policy = attemptData?.feedbackPolicy || {};
  if (!policy.correctAnswersVisible && !policy.explanationsVisible) return '';
  const answerMap = new Map((attemptData?.answers || []).map((answer) => [answer.questionId, answer]));
  return `
    <section class="assessment-feedback" aria-label="Feedback detalhado">
      <h3>Feedback das questões</h3>
      <div class="question-list">
        ${(attemptData?.questions || []).map((question) => {
          const answer = answerMap.get(question.questionId) || {};
          const selected = parseSelectedOptions(answer.selectedOptionId);
          const selectedLabels = (question.options || [])
            .filter((option) => selected.includes(option.optionId))
            .map((option) => option.optionText || option.optionLabel);
          const correctLabels = (question.options || [])
            .filter((option) => option.isCorrect)
            .map((option) => option.optionText || option.optionLabel);
          const submittedAnswer = answer.answerText || selectedLabels.join(', ') || 'Sem resposta';
          const expectedAnswer = correctLabels.join(', ') || question.correctAnswer || '';
          return `
            <article class="question-card">
              <div class="question-number">Questão ${question.questionOrder}</div>
              <h4>${escapeHtml(question.prompt)}</h4>
              <p><strong>A sua resposta:</strong> ${escapeHtml(submittedAnswer)}</p>
              ${policy.correctAnswersVisible && expectedAnswer
                ? `<p><strong>Resposta correta:</strong> ${escapeHtml(expectedAnswer)}</p>`
                : ''}
              ${policy.explanationsVisible && question.explanation
                ? `<p><strong>Explicação:</strong> ${escapeHtml(question.explanation)}</p>`
                : ''}
            </article>
          `;
        }).join('')}
      </div>
    </section>
  `;
}

function reviewStateTemplate(attempt, review, attemptData = null) {
  if (!attempt) {
    return `
      <div class="completion-card">
        <h2>Estado da atividade</h2>
        <p>Volte ao painel para consultar a tentativa.</p>
        <button class="button button-secondary" id="backReview">Voltar ao curso</button>
      </div>
    `;
  }

  const retryExpired = review?.correctionDeadline && new Date(review.correctionDeadline) <= new Date();
  const retry = attempt.retryAuthorized && !retryExpired
    ? '<div class="review-retry-action"><p class="success-note">Novo envio autorizado. Pode corrigir as respostas e carregar novamente os documentos.</p><button class="button button-primary" id="startAttempt" type="button">Corrigir e reenviar documentos</button></div>'
    : attempt.retryAuthorized && retryExpired
      ? '<p class="error-note">O prazo de reenvio terminou. Solicite um novo prazo à administração.</p>'
    : '';
  return `
    <div class="review-card">
      <span class="status-pill ${statusClass(attempt.status)}">
        ${escapeHtml(statusLabel(attempt.status))}
      </span>
      <h2>${attempt.status === 'UNDER_REVIEW' ? 'Atividade em avaliação' : 'Resultado da avaliação'}</h2>
      ${attempt.score !== null ? `<p class="review-score">${attempt.score}%</p>` : ''}
      <p>${escapeHtml(review?.comments || attempt.reviewComments || reviewStatusMessage(attempt.status))}</p>
      ${review?.correctionDeadline
        ? `<p>Prazo para correção: <strong>${formatDate(review.correctionDeadline)}</strong></p>`
        : ''}
      ${assessmentFeedbackTemplate(attemptData)}
      ${submittedFilesPanelTemplate(attemptData)}
      ${retry}
      <button class="button button-secondary" id="backReview">Voltar ao curso</button>
    </div>
  `;
}

function reviewStatusMessage(status) {
  const messages = {
    UNDER_REVIEW: 'A submissão foi recebida e aguarda análise do avaliador.',
    CORRECTION_REQUIRED: 'Consulte as orientações do avaliador. O novo envio de documentos depende de autorização e de um prazo válido.',
    FAILED: 'A atividade não atingiu os critérios de aprovação.',
    TIME_EXCEEDED: 'O prazo da tentativa terminou antes da submissão.'
  };
  return messages[status] || 'Consulte o estado da atividade.';
}

function bindAssessmentEvents() {
  document.querySelector('#backApproved')?.addEventListener('click', () => {
    location.hash = '#/';
  });
  document.querySelector('#backReview')?.addEventListener('click', () => {
    location.hash = '#/';
  });
  document.querySelector('#startAttempt')?.addEventListener('click', startAttempt);
  bindStudentFileEvents();

  if (!state.attempt || state.attempt.status !== 'IN_PROGRESS') {
    return;
  }

  const delayedSave = debounce(saveTextAnswer, 750);

  root.querySelectorAll('[data-answer-text]').forEach((field) => {
    field.addEventListener('input', () => {
      unsavedAnswers.add(field.dataset.answerText);
      delayedSave(field);
    });
    field.addEventListener('blur', () => saveTextAnswer(field));
  });

  root.querySelectorAll('.option-item input').forEach((input) => {
    input.addEventListener('change', () => saveOptionAnswer(input));
  });

  document.querySelector('#exerciseFiles')?.addEventListener('change', uploadFiles);
  document.querySelector('#driveUploadForm')?.addEventListener('submit', uploadDriveImage);
  document.querySelector('#submitAttempt')?.addEventListener('click', submitAttempt);
  bindDeleteFileEvents();
}

function bindStudentFileEvents() {
  root.querySelectorAll('[data-open-student-file], [data-download-student-file]').forEach((button) => {
    button.addEventListener('click', () => openStudentFile(
      button,
      Boolean(button.dataset.downloadStudentFile)
    ));
  });
}

async function openStudentFile(button, download) {
  const fileId = button.dataset.openStudentFile || button.dataset.downloadStudentFile;
  const externalUrl = button.dataset.fileUrl || '';
  const fileName = button.dataset.fileName || 'ficheiro';
  if (/^https:\/\//i.test(externalUrl)) {
    window.open(externalUrl, '_blank', 'noopener');
    return;
  }
  const previewWindow = download ? null : window.open('', '_blank');
  if (previewWindow) previewWindow.opener = null;
  setBusy(button, true, download ? 'A baixar...' : 'A abrir...');
  try {
    const blob = await api.studentFileContent(fileId, download);
    openFileBlob(blob, fileName, download, previewWindow);
  } catch (error) {
    previewWindow?.close();
    handleError(error);
  } finally {
    setBusy(button, false);
  }
}

function openFileBlob(blob, fileName, download, previewWindow = null) {
  const objectUrl = URL.createObjectURL(blob);
  if (download || !previewWindow) {
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } else {
    previewWindow.location.href = objectUrl;
  }
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
}

async function startAttempt(event) {
  const button = event.currentTarget;
  setBusy(button, true, 'A iniciar...');

  try {
    const result = await api.startAttempt(state.lesson.lesson.lessonId, state.selectedEnrollmentId);
    state.attempt = result.attempt;
    state.attemptData = await api.attemptStatus(result.attempt.attemptId);

    document.querySelector('#assessmentArea').innerHTML = attemptFormTemplate(
      state.lesson,
      state.attempt,
      state.attemptData
    );

    bindAssessmentEvents();
    startTimer(state.attempt.deadlineAt);
    startStatusPoll(state.attempt.attemptId);
    showToast('Tentativa iniciada. O temporizador está em curso.', 'success');
    reportHeight();
  } catch (error) {
    handleError(error);
  } finally {
    setBusy(button, false);
  }
}

// Respostas escritas que o servidor ainda não confirmou.
const unsavedAnswers = new Set();

function savedLabel() {
  return `Guardado às ${new Date().toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' })}`;
}

async function saveTextAnswer(field) {
  const questionId = field.dataset.answerText;
  if (!unsavedAnswers.has(questionId)) return;
  const value = field.value;
  const indicator = document.querySelector(
    `[data-save-indicator="${CSS.escape(questionId)}"]`
  );

  indicator.textContent = 'A guardar...';

  try {
    await api.saveAnswer(state.attempt.attemptId, questionId, {
      answerText: value
    });
    // O texto pode ter mudado enquanto o pedido estava em curso.
    if (field.value === value) {
      unsavedAnswers.delete(questionId);
      indicator.textContent = savedLabel();
    }
  } catch (error) {
    indicator.textContent = 'Não foi possível guardar. A resposta continua neste ecrã.';
    handleError(error, false);
  }
}

async function saveOptionAnswer(input) {
  const card = input.closest('[data-question]');
  const questionId = card.dataset.question;
  const inputs = [...card.querySelectorAll('input')];
  const selected = inputs.filter((item) => item.checked).map((item) => item.value);
  const value = inputs[0]?.type === 'checkbox' ? selected : (selected[0] || '');
  const indicator = card.querySelector('[data-save-indicator]');

  indicator.textContent = 'A guardar...';
  unsavedAnswers.add(questionId);

  try {
    await api.saveAnswer(state.attempt.attemptId, questionId, {
      selectedOptionId: value
    });
    unsavedAnswers.delete(questionId);
    indicator.textContent = savedLabel();
  } catch (error) {
    indicator.textContent = 'Não foi possível guardar. A resposta continua neste ecrã.';
    handleError(error, false);
  }
}

async function uploadFiles(event) {
  const files = [...event.target.files];
  if (!files.length) return;

  const progress = document.querySelector('#uploadProgress');
  progress.hidden = false;

  for (let index = 0; index < files.length; index += 1) {
    progress.textContent = `A enviar ${index + 1} de ${files.length}: ${files[index].name}`;

    try {
      await api.uploadFile(state.attempt.attemptId, files[index]);
      showToast(`${files[index].name} carregado.`, 'success');
    } catch (error) {
      handleError(error);
    }
  }

  progress.hidden = true;
  event.target.value = '';
  await refreshAttemptData();
}

async function uploadDriveImage(event) {
  event.preventDefault();

  const form = event.currentTarget;
  const input = form.querySelector('#driveImageUrl');
  const button = form.querySelector('button');
  const progress = document.querySelector('#uploadProgress');
  const rawUrl = input.value.trim();

  if (!rawUrl) {
    input.focus();
    return;
  }

  progress.hidden = false;
  progress.textContent = 'A preparar imagem do Google Drive...';
  setBusy(button, true, 'A carregar...');

  try {
    const file = await fileFromDriveImageUrl(rawUrl);
    progress.textContent = `A enviar ${file.name}`;
    await api.uploadFile(state.attempt.attemptId, file);
    input.value = '';
    showToast(`${file.name} carregado.`, 'success');
    await refreshAttemptData();
  } catch (error) {
    handleError(error);
  } finally {
    setBusy(button, false);
    progress.hidden = true;
    reportHeight();
  }
}

async function fileFromDriveImageUrl(rawUrl) {
  const sourceUrl = googleDriveDownloadUrl(rawUrl);
  let response;

  try {
    response = await fetch(sourceUrl, {
      method: 'GET',
      cache: 'no-store'
    });
  } catch {
    throw new Error('Não foi possível ler o link. Confirme que a imagem do Google Drive está pública.');
  }

  if (!response.ok) {
    throw new Error('Não foi possível descarregar a imagem do Google Drive.');
  }

  const blob = await response.blob();

  if (!blob.type.startsWith('image/')) {
    throw new Error('O link indicado precisa apontar para uma imagem pública do Google Drive.');
  }

  return new File([blob], driveImageFileName(rawUrl, blob.type), { type: blob.type });
}

function googleDriveDownloadUrl(rawUrl) {
  const fileId = googleDriveFileId(rawUrl);
  if (!fileId) return rawUrl;
  return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`;
}

function googleDriveFileId(rawUrl) {
  try {
    const url = new URL(rawUrl);
    const queryId = url.searchParams.get('id');
    if (queryId) return queryId;

    const match = url.pathname.match(/\/file\/d\/([^/]+)/);
    return match?.[1] || '';
  } catch {
    return '';
  }
}

function driveImageFileName(rawUrl, mimeType) {
  const extensionByMime = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif'
  };
  const extension = extensionByMime[mimeType] || 'jpg';
  const fileId = googleDriveFileId(rawUrl);
  return `google-drive-${fileId || Date.now()}.${extension}`;
}

async function refreshAttemptData() {
  state.attemptData = await api.attemptStatus(state.attempt.attemptId);
  state.attempt = state.attemptData.attempt;

  const container = document.querySelector('#uploadedFiles');
  if (container) {
    container.innerHTML = state.attemptData.files.length
      ? state.attemptData.files.map(fileTemplate).join('')
      : '<p class="empty-note">Nenhum ficheiro carregado.</p>';
    bindDeleteFileEvents();
  }

  reportHeight();
}

function bindDeleteFileEvents() {
  root.querySelectorAll('[data-delete-file]').forEach((button) => {
    button.addEventListener('click', async () => {
      if (!window.confirm('Eliminar este ficheiro da tentativa?')) return;

      setBusy(button, true, '...');
      try {
        await api.deleteUploadedFile(button.dataset.deleteFile);
        await refreshAttemptData();
        showToast('Ficheiro eliminado.', 'success');
      } catch (error) {
        handleError(error);
      }
    });
  });
}

async function submitAttempt(event) {
  const checkbox = document.querySelector('#authorshipConfirmation');

  if (!checkbox.checked) {
    showToast('Confirme a declaração de autoria antes de submeter.', 'warning');
    checkbox.focus();
    return;
  }

  if (unsavedAnswers.size) {
    await Promise.all([...root.querySelectorAll('[data-answer-text]')].map(saveTextAnswer));
    if (unsavedAnswers.size) {
      showToast('Há respostas por guardar. Verifique a ligação e tente de novo.', 'warning');
      return;
    }
  }

  if (!window.confirm('Confirmar a submissão final da atividade?')) return;

  const button = event.currentTarget;
  setBusy(button, true, 'A submeter...');

  try {
    const result = await api.submitAttempt(state.attempt.attemptId);
    clearTimers();
    state.attempt = result.attempt;
    state.attemptData = await api.attemptStatus(result.attempt.attemptId);

    document.querySelector('#assessmentArea').innerHTML = reviewStateTemplate(
      state.attempt,
      state.attemptData.latestReview,
      state.attemptData
    );
    bindAssessmentEvents();
    showToast('Atividade submetida com sucesso.', 'success');
    reportHeight();
  } catch (error) {
    handleError(error);
  } finally {
    setBusy(button, false);
  }
}

function startTimer(deadlineAt) {
  window.clearInterval(state.timerId);

  const update = () => {
    const timer = document.querySelector('#attemptTimer');
    if (!timer) return;

    const remaining = Math.max(
      0,
      Math.floor((new Date(deadlineAt).getTime() - Date.now()) / 1000)
    );

    timer.textContent = formatDuration(remaining);
    timer.closest('.timer-card')?.classList.toggle('is-critical', remaining <= 600);

    if (remaining <= 0) {
      window.clearInterval(state.timerId);
      showToast('O tempo da tentativa terminou.', 'warning');
      refreshExpiredAttempt();
    }
  };

  update();
  state.timerId = window.setInterval(update, 1000);
}

function startStatusPoll(attemptId) {
  window.clearInterval(state.pollId);

  state.pollId = window.setInterval(async () => {
    try {
      const data = await api.attemptStatus(attemptId);

      if (data.attempt.status !== 'IN_PROGRESS') {
        clearTimers();
        state.attempt = data.attempt;
        state.attemptData = data;

        document.querySelector('#assessmentArea').innerHTML = reviewStateTemplate(
          data.attempt,
          data.latestReview,
          data
        );
        bindAssessmentEvents();
        reportHeight();
      }
    } catch {
      // Não interromper o trabalho em caso de falha transitória do polling.
    }
  }, config.pollIntervalMs || 60000);
}

async function refreshExpiredAttempt() {
  try {
    const data = await api.attemptStatus(state.attempt.attemptId);
    state.attempt = data.attempt;
    state.attemptData = data;

    document.querySelector('#assessmentArea').innerHTML = reviewStateTemplate(
      data.attempt,
      data.latestReview,
      data
    );
    bindAssessmentEvents();
    reportHeight();
  } catch (error) {
    handleError(error);
  }
}

function clearTimers() {
  unsavedAnswers.clear();
  activeChatWorkspace?.destroy();
  activeChatWorkspace = null;
  window.clearInterval(state.timerId);
  window.clearInterval(state.pollId);
  window.clearInterval(state.notificationPollId);
  state.timerId = null;
  state.pollId = null;
  state.notificationPollId = null;
}

async function startTelegramLink(event) {
  const button = event.currentTarget;
  const botWindow = window.open('', '_blank');
  if (botWindow) botWindow.opener = null;
  setBusy(button, true, 'A preparar...');
  try {
    const result = await api.startTelegramLink();
    state.telegramLinkToken = result.linkToken || '';
    state.telegramLinkUrl = result.linkUrl || '';
    const confirmButton = document.querySelector('#telegramConfirmButton');
    if (confirmButton) confirmButton.hidden = !state.telegramLinkToken;
    const directLink = document.querySelector('#telegramOpenLink');
    if (directLink) {
      directLink.href = state.telegramLinkUrl || '#';
      directLink.hidden = !state.telegramLinkUrl;
    }
    if (botWindow && state.telegramLinkUrl) {
      botWindow.location.replace(state.telegramLinkUrl);
    } else if (botWindow) {
      botWindow.close();
    }
    showToast('No Telegram, toque em “Iniciar” e depois confirme a associação aqui.', 'success');
  } catch (error) {
    if (botWindow) botWindow.close();
    handleError(error);
  } finally {
    setBusy(button, false);
  }
}

async function confirmTelegramLink(event) {
  const button = event.currentTarget;
  if (!state.telegramLinkToken) {
    showToast('Gere primeiro uma ligação ao Telegram.', 'error');
    return;
  }
  setBusy(button, true, 'A confirmar...');
  try {
    const result = await api.confirmTelegramLink(state.telegramLinkToken);
    if (!result.linked) {
      showToast(result.message || 'Ainda não foi possível confirmar. Inicie o bot e tente novamente.', 'error');
      return;
    }
    state.telegramLinkToken = '';
    state.telegramLinkUrl = '';
    if (state.dashboard) state.dashboard.student = result.student;
    showToast('Telegram associado e ativado.', 'success');
    await renderProfile();
  } catch (error) {
    handleError(error);
  } finally {
    setBusy(button, false);
  }
}

async function unlinkTelegram(event) {
  if (!window.confirm('Remover a associação ao Telegram e interromper as notificações neste canal?')) return;
  const button = event.currentTarget;
  setBusy(button, true, 'A remover...');
  try {
    const result = await api.unlinkTelegram();
    state.telegramLinkToken = '';
    state.telegramLinkUrl = '';
    if (state.dashboard) state.dashboard.student = result.student;
    showToast('Associação ao Telegram removida.', 'success');
    await renderProfile();
  } catch (error) {
    handleError(error);
  } finally {
    setBusy(button, false);
  }
}

function updateNotificationBadge() {
  const unreadCount = Number(state.notifications.unreadCount || 0);
  document.querySelectorAll('[data-notification-button]').forEach((button) => {
    button.setAttribute('aria-label', unreadCount ? `Notificações: ${unreadCount} não lidas` : 'Notificações');
  });
  document.querySelectorAll('[data-notification-nav-badge]').forEach((badge) => {
    badge.hidden = unreadCount === 0;
    badge.textContent = String(Math.min(unreadCount, 99));
  });
}

function startNotificationPolling() {
  window.clearInterval(state.notificationPollId);
  if (!api?.hasStudentSession()) return;
  const interval = Math.max(30000, Number(config.pollIntervalMs || 60000));
  state.notificationPollId = window.setInterval(async () => {
    if (document.hidden || !api.hasStudentSession()) return;
    try {
      const [notificationData, chatData] = await Promise.all([
        api.notifications({ limit: 6 }),
        api.chatRooms()
      ]);
      setNotificationState(notificationData);
      updateChatUnreadIndicators(chatData.unreadCount);
      updateNotificationBadge();
    } catch {
      // A central interna permanece disponível; uma falha temporária será
      // repetida automaticamente no próximo ciclo.
    }
  }, interval);
}

function buildLessonNavigation() {
  const navigation = document.querySelector('#lessonNavigation');
  if (!navigation) return;

  navigation.innerHTML = state.lesson.content.map((section) => `
    <button type="button" data-scroll-section="${escapeHtml(section.contentId)}">
      ${escapeHtml(section.title)}
    </button>
  `).join('');

  navigation.querySelectorAll('[data-scroll-section]').forEach((button) => {
    button.addEventListener('click', () => {
      document
        .querySelector(`#section-${CSS.escape(button.dataset.scrollSection)}`)
        ?.scrollIntoView({
          behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
          block: 'start'
        });
    });
  });
}

function videoGallery() {
  const videos = state.media.videos.length ? state.media.videos : localVideoGallery();
  const studentEmail = String(state.dashboard?.student?.email || '').toLowerCase();

  return videos.filter((video) => {
    if (!videoEmbedUrl(video.url)) return false;
    if (video.status && video.status !== 'ACTIVE') return false;
    if (video.visibility !== 'SELECTED') return true;

    const allowed = normalizeEmailList(video.allowedEmails);
    return allowed.includes(studentEmail);
  });
}

function videoCardTemplate(video) {
  return `
    <article class="video-card" data-video-url="${escapeHtml(video.url)}">
      <div class="video-frame">
        <iframe src="${escapeHtml(videoEmbedUrl(video.url, { autoplay: true, muted: true }))}"
          title="${escapeHtml(video.title || 'Video da Summer School')}"
          allow="autoplay; encrypted-media; picture-in-picture"
          allowfullscreen></iframe>
      </div>
      <div class="video-card-body">
        <div>
          <h3>${escapeHtml(video.title || 'Video da Summer School')}</h3>
          ${video.description ? `<p>${escapeHtml(video.description)}</p>` : ''}
        </div>
        <button class="video-sound-button" type="button" data-toggle-video-sound
          data-sound="off" aria-pressed="false" aria-label="Ativar som">
          ${soundIcon(false)}
        </button>
      </div>
    </article>
  `;
}

function bindVideoSoundEvents() {
  root.querySelectorAll('[data-toggle-video-sound]').forEach((button) => {
    button.addEventListener('click', () => {
      const card = button.closest('[data-video-url]');
      const iframe = card?.querySelector('iframe');
      if (!card || !iframe) return;

      const soundOn = button.dataset.sound !== 'on';
      button.dataset.sound = soundOn ? 'on' : 'off';
      button.innerHTML = soundIcon(soundOn);
      button.setAttribute('aria-label', soundOn ? 'Desativar som' : 'Ativar som');
      button.setAttribute('aria-pressed', String(soundOn));
      iframe.src = videoEmbedUrl(card.dataset.videoUrl, {
        autoplay: true,
        muted: !soundOn
      });
    });
  });
}

function soundIcon(soundOn) {
  return soundOn
    ? `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M4 9v6h4l5 4V5L8 9H4Z"></path>
        <path d="M16 8.4a5 5 0 0 1 0 7.2"></path>
        <path d="M18.5 5.8a9 9 0 0 1 0 12.4"></path>
      </svg>`
    : `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M4 9v6h4l5 4V5L8 9H4Z"></path>
        <path d="m17 9 4 4"></path>
        <path d="m21 9-4 4"></path>
      </svg>`;
}

function videoEmbedUrl(rawUrl, options = {}) {
  if (!rawUrl) return '';
  const autoplay = options.autoplay !== false;
  const muted = options.muted !== false;

  try {
    const url = new URL(rawUrl);
    const host = url.hostname.replace(/^www\./, '');

    if (host === 'youtu.be') {
      const id = url.pathname.split('/').filter(Boolean)[0];
      return id ? youtubeEmbedUrl(id, autoplay, muted) : '';
    }

    if (host.endsWith('youtube.com')) {
      const watchId = url.searchParams.get('v');
      if (watchId) return youtubeEmbedUrl(watchId, autoplay, muted);

      const parts = url.pathname.split('/').filter(Boolean);
      const marker = parts.findIndex((part) => ['embed', 'shorts', 'live'].includes(part));
      const id = marker >= 0 ? parts[marker + 1] : '';
      return id ? youtubeEmbedUrl(id, autoplay, muted) : '';
    }

    if (host.endsWith('vimeo.com')) {
      const id = url.pathname.split('/').filter(Boolean).find((part) => /^\d+$/.test(part));
      return id ? vimeoEmbedUrl(id, autoplay, muted) : '';
    }
  } catch {
    return '';
  }

  return '';
}

function youtubeEmbedUrl(id, autoplay, muted) {
  const url = new URL(`https://www.youtube.com/embed/${encodeURIComponent(id)}`);
  url.searchParams.set('autoplay', autoplay ? '1' : '0');
  url.searchParams.set('mute', muted ? '1' : '0');
  url.searchParams.set('controls', '0');
  url.searchParams.set('modestbranding', '1');
  url.searchParams.set('rel', '0');
  url.searchParams.set('playsinline', '1');
  url.searchParams.set('iv_load_policy', '3');
  url.searchParams.set('fs', '0');
  url.searchParams.set('disablekb', '1');
  return url.toString();
}

function vimeoEmbedUrl(id, autoplay, muted) {
  const url = new URL(`https://player.vimeo.com/video/${encodeURIComponent(id)}`);
  url.searchParams.set('autoplay', autoplay ? '1' : '0');
  url.searchParams.set('muted', muted ? '1' : '0');
  url.searchParams.set('controls', '0');
  url.searchParams.set('title', '0');
  url.searchParams.set('byline', '0');
  url.searchParams.set('portrait', '0');
  url.searchParams.set('autopause', '0');
  url.searchParams.set('dnt', '1');
  return url.toString();
}

async function renderCertificate() {
  clearTimers();
  root.innerHTML = loadingTemplate('A carregar o certificado...');

  const result = await api.certificate(state.selectedCourseId, state.selectedEnrollmentId);

  if (!result.certificate) {
    root.innerHTML = `
      <div class="completion-card standalone-card">
        <h1>Certificado ainda indisponível</h1>
        <p>O certificado será disponibilizado depois da aprovação de todas as aulas.</p>
        <a class="button button-secondary" href="#/">Voltar ao curso</a>
      </div>
    `;
    return;
  }

  const certificate = result.certificate;

  root.innerHTML = `
    <section class="certificate-card">
      <p class="eyebrow">${escapeHtml(config.organizationName)}</p>
      <h1>Certificado de participação</h1>
      <p class="certificate-lead">Este registo confirma a participação e o aproveitamento no curso</p>
      <h2>${escapeHtml(config.appName)}</h2>

      <div class="certificate-data">
        <div><span>Número</span><strong>${escapeHtml(certificate.certificateNumber)}</strong></div>
        <div><span>Data</span><strong>${formatDate(certificate.issueDate)}</strong></div>
        <div><span>Classificação</span><strong>${certificate.finalScore}%</strong></div>
        <div><span>Verificação</span><strong>${escapeHtml(certificate.verificationCode)}</strong></div>
      </div>

      ${certificate.driveUrl
        ? `<a class="button button-primary" href="${escapeHtml(certificate.driveUrl)}" target="_blank">Abrir certificado</a>`
        : ''}
      <a class="button button-secondary" href="#/">Voltar ao curso</a>
    </section>
  `;

  reportHeight();
}

async function renderCertifications() {
  const isCurrent = beginView();
  clearTimers();
  root.innerHTML = loadingTemplate('A carregar as certificações...');

  const result = await api.certifications(state.selectedCourseId, state.selectedEnrollmentId);
  if (!isCurrent()) return;
  const settings = result.settings || {};
  const certificates = result.certificates || [];
  const requests = result.requests || [];
  const simpleCertificate = result.simpleCertificate;
  const professionalCertificate = certificates.find((item) => (
    item.certificateType === 'PROFESSIONAL'
    && item.status === 'ISSUED'
    && item.downloadAccess?.allowed !== false
  ));
  const approvedProfessionalRequest = requests.find((item) => item.requestType !== 'PARTICIPATION' && item.status === 'APPROVED');
  const renewableProfessionalCertificate = certificates.find((item) => (
    item.certificateType === 'PROFESSIONAL'
    && ['CERTIFICATE_ACCESS_BLOCKED', 'DOWNLOAD_LIMIT_REACHED'].includes(item.downloadAccess?.code)
  )) || (!professionalCertificate && approvedProfessionalRequest ? { downloadAccess: { code: 'CERTIFICATE_DELETED' } } : null);
  const activeRequest = requests.find((item) => item.requestType !== 'PARTICIPATION' && ['REQUESTED', 'PAYMENT_SUBMITTED'].includes(item.status));
  state.certifications = { ...result, settings, certificates, requests, activeRequest };

  if (!result.completed) {
    root.innerHTML = studentAppShell('certifications', `
      <div class="completion-card standalone-card">
        <h1>Certificações ainda indisponíveis</h1>
        <p>O certificado depende da aprovação em todos os módulos do curso.</p>
        ${missingModulesTemplate()}
        <a class="button button-secondary" href="#/lessons">Ver aulas</a>
      </div>
    `, {
      eyebrow: 'Certificados',
      title: 'Minhas certificações',
      description: 'Os certificados ficam disponíveis depois da conclusão do curso.'
    });
    reportHeight();
    return;
  }

  const certificateList = certificates.length
    ? certificates
    : [simpleCertificate].filter(Boolean);

  root.innerHTML = studentAppShell('certifications', `
    <section class="certifications-shell certifications-page">
      <div class="certifications-header">
        <div class="certifications-header-icon" aria-hidden="true">
          <img src="${iconUrl('award', accentIcon)}" alt="">
        </div>
        <div>
          <p class="eyebrow">Minhas certificações</p>
          <h1>Certificações</h1>
          <p>Certificados emitidos após a conclusão dos cursos elegíveis.</p>
        </div>
      </div>

      ${participationConditionsTemplate(settings, simpleCertificate, requests)}
      <div class="certification-list">
        ${certificateList.length ? certificateList.map(certificationListItemTemplate).join('') : `
          <div class="video-empty">Ainda não existem certificados emitidos.</div>
        `}
      </div>

      <section class="certificate-upgrade-panel">
        ${professionalCertificate
          ? professionalReadyTemplate(professionalCertificate)
          : professionalRequestFlowTemplate(settings, activeRequest, renewableProfessionalCertificate)}
      </section>
    </section>
  `, {
    eyebrow: 'Certificados',
    title: 'Minhas certificações',
    description: 'Visualize, baixe e acompanhe os seus certificados oficiais.'
  });

  root.querySelectorAll('[data-preview-certificate]').forEach((button) => {
    button.addEventListener('click', () => showCertificatePreview(button.dataset.previewCertificate));
  });
  root.querySelectorAll('[data-open-professional-survey]').forEach((button) => {
    button.addEventListener('click', () => showProfessionalSurveyDialog());
  });
  root.querySelectorAll('[data-open-payment-dialog]').forEach((button) => {
    button.addEventListener('click', () => showPaymentDialog(button.dataset.openPaymentDialog));
  });
  root.querySelector('[data-request-participation]')?.addEventListener('click', requestParticipationCertificate);
  reportHeight();
}

function missingModulesTemplate() {
  const missing = (state.dashboard?.lessons || []).filter((item) => (
    moduleEvaluationStatus(item.progress, item.activeAttempt) !== 'APPROVED'
  ));
  if (!missing.length) return '';
  return `
    <h2 class="missing-modules-title">Falta aprovação em ${missing.length} ${missing.length === 1 ? 'módulo' : 'módulos'}</h2>
    <ul class="missing-modules">
      ${missing.map((item) => `<li><span>${escapeHtml(item.lesson.title)}</span>
        <span>${escapeHtml(statusLabel(moduleEvaluationStatus(item.progress, item.activeAttempt)))}</span></li>`).join('')}
    </ul>
  `;
}

function participationConditionsTemplate(settings, certificate, requests) {
  const policy = settings.certificateProfile?.participation || {};
  if (policy.enabled === false) {
    return '<p class="certificate-policy-note">Este curso não inclui certificado de participação gratuito. Consulte abaixo as condições do certificado profissional.</p>';
  }
  const pending = requests.find(item => item.requestType === 'PARTICIPATION' && item.status === 'PAYMENT_SUBMITTED');
  const rejected = requests.find(item => item.requestType === 'PARTICIPATION' && item.status === 'REJECTED');
  const canRequest = !pending && (!certificate || ['CERTIFICATE_APPROVAL_REQUIRED', 'CERTIFICATE_ACCESS_BLOCKED', 'DOWNLOAD_LIMIT_REACHED'].includes(certificate.downloadAccess?.code));
  return `
    <section class="participation-conditions" aria-label="Condições do certificado de participação">
      <h2>Certificado de participação</h2>
      <dl class="participation-condition-grid">
        <div><dt>Valor</dt><dd>Gratuito</dd></div>
        <div><dt>Disponibilização</dt><dd>${policy.releaseMode === 'approval' ? 'Mediante aprovação administrativa' : 'Após conclusão do curso'}</dd></div>
        <div><dt>Downloads</dt><dd>${policy.maxDownloads == null ? 'Sem limite' : `Até ${escapeHtml(policy.maxDownloads)} por estudante`}</dd></div>
        ${policy.availableFrom ? `<div><dt>Disponível a partir de</dt><dd>${escapeHtml(formatDate(policy.availableFrom))}</dd></div>` : ''}
        ${policy.availableUntil ? `<div><dt>Disponível até</dt><dd>${escapeHtml(formatDate(policy.availableUntil))}</dd></div>` : ''}
      </dl>
      ${policy.instructions ? `<p class="participation-instructions">${escapeHtml(policy.instructions)}</p>` : ''}
      ${pending ? '<p role="status">Pedido recebido. Aguarde a aprovação da administração.</p>' : ''}
      ${canRequest && rejected?.adminNotes ? `<p>Observação da administração: ${escapeHtml(rejected.adminNotes)}</p>` : ''}
      ${canRequest ? '<button type="button" class="button button-secondary" data-request-participation>Solicitar acesso ao certificado de participação</button>' : ''}
    </section>
  `;
}

async function requestParticipationCertificate(event) {
  const button = event.currentTarget;
  setBusy(button, true, 'A enviar...');
  try {
    await api.requestParticipationCertificate(state.selectedCourseId, state.selectedEnrollmentId);
    showToast('Pedido de participação enviado para aprovação.', 'success');
    await renderCertifications();
  } catch (error) {
    handleError(error);
  } finally {
    setBusy(button, false);
  }
}

function certificationListItemTemplate(certificate) {
  const isProfessional = certificate.certificateType === 'PROFESSIONAL';
  const isAvailable = certificate.status === 'ISSUED' && certificate.downloadAccess?.allowed !== false;
  const label = isProfessional ? 'CERTIFICADO PROFISSIONAL' : 'CERTIFICADO DE PARTICIPAÇÃO';
  const title = isProfessional ? 'Certificado profissional personalizado' : 'Certificado de Participação';
  const emittedAt = certificate.issueDate ? `Emitido em ${formatDate(certificate.issueDate)}` : 'Em emissão';
  const logoUrl = brandLogoUrl();
  return `
    <article class="certification-list-item ${isProfessional ? 'is-professional' : ''} ${isAvailable ? '' : 'is-blocked'}">
      <div class="certification-seal${logoUrl ? ' has-brand-logo' : ''}" aria-hidden="true">
        ${logoUrl ? `<img src="${escapeHtml(logoUrl)}" alt="">` : '<span>LSS</span>'}
      </div>
      <div class="certification-list-copy">
        <p class="eyebrow">${label}</p>
        <h2>${escapeHtml(certificate.courseTitle || state.dashboard?.course?.title || title)}</h2>
        <p>100% &middot; ${escapeHtml(isAvailable ? emittedAt : certificate.downloadAccess?.message || 'Acesso temporariamente removido pela administração')}</p>
        ${certificate.downloadAccess?.remainingDownloads != null ? `<p>${escapeHtml(certificate.downloadAccess.remainingDownloads)} downloads restantes</p>` : ''}
        <div class="certification-list-actions">
          <code>${escapeHtml(certificateDisplayNumber(certificate) || certificate.certificateId || '')}</code>
          <button class="button button-secondary button-small" type="button"
            data-preview-certificate="${escapeHtml(certificate.certificateId)}" ${isAvailable ? '' : 'disabled'}>
            ${isAvailable ? 'Ver certificado' : 'Indisponível'}
          </button>
        </div>
      </div>
    </article>
  `;
}

function certificateDisplayNumber(certificate = {}) {
  return String(certificate.certificateNumber || '')
    .replace(/SIMPLE/gi, 'PART')
    .replace(/PARTICIPATION/gi, 'PART');
}

function professionalRequestFlowTemplate(settings, request, renewalCertificate = null) {
  const payment = certificatePaymentPolicy(settings);
  if (payment.blocked) {
    return `
      <article class="certificate-upgrade-card">
        <p class="eyebrow">Certificado profissional</p>
        <h2>Emissão temporariamente indisponível</h2>
        <p>A administração ainda não libertou novos pedidos para este certificado. Quando estiver disponível, as condições de emissão aparecerão aqui.</p>
      </article>
    `;
  }

  if (request?.status === 'PAYMENT_SUBMITTED') {
    return `
      <article class="certificate-upgrade-card">
        <p class="eyebrow">Certificado profissional</p>
        <h2>${payment.requiresPayment ? 'Comprovativo recebido' : 'Pedido recebido'}</h2>
        <p>A administração irá rever o pedido e libertar o certificado profissional se estiver tudo correto.</p>
      </article>
    `;
  }

  if (request?.status === 'REQUESTED') {
    if (!payment.requiresPayment) {
      return `
        <article class="certificate-upgrade-card">
          <p class="eyebrow">Certificado profissional</p>
          <h2>Pedido recebido</h2>
          <p>A administração irá rever o pedido e libertar o certificado profissional se estiver tudo correto.</p>
        </article>
      `;
    }
    return `
      <article class="certificate-upgrade-card">
        <p class="eyebrow">Certificado profissional</p>
        <h2>Pagamento pendente</h2>
        ${paymentConditionsTemplate(payment)}
        <button class="button button-primary" type="button"
          data-open-payment-dialog="${escapeHtml(request.requestId)}">
          Enviar comprovativo
        </button>
      </article>
    `;
  }

  return `
    <article class="certificate-upgrade-card">
      <div>
        <p class="eyebrow">Opcional</p>
        <h2>${renewalCertificate ? 'Solicitar nova emissão' : 'Certificado profissional personalizado'}</h2>
        <p>${renewalCertificate
          ? `${renewalCertificate.downloadAccess?.code === 'DOWNLOAD_LIMIT_REACHED'
            ? 'O limite de downloads do certificado anterior foi atingido.'
            : 'O certificado profissional anterior já não está disponível.'} ${payment.requiresPayment
              ? 'A nova emissão exige um novo pagamento e um novo comprovativo.'
              : 'Pode iniciar um novo pedido para revisão administrativa.'}`
          : 'Um modelo institucional com descrição dos conteúdos aprendidos, verificação oficial, campos de assinatura e acabamento profissional.'}</p>
      </div>
      <div class="professional-certificate-mock">
        <strong>${escapeHtml(payment.issuerName || config.organizationName || 'Instituição emissora')}</strong>
        <span>Certificado profissional</span>
        <small>${payment.requiresPayment ? `Pagamento: ${escapeHtml(payment.amountLabel)}` : 'Sem pagamento obrigatorio'}</small>
      </div>
      ${paymentConditionsTemplate(payment)}
      <button class="button button-primary" type="button" data-open-professional-survey>
        ${renewalCertificate ? 'Solicitar nova emissão profissional' : 'Quero certificado profissional'}
      </button>
    </article>
  `;
}

function certificatePaymentPolicy(settings = {}) {
  const profile = settings.certificateProfile || {};
  const requiresPayment = (profile.printAccess || 'paid') === 'paid';
  const amount = profile.printFee || settings.professionalPrice || '';
  const currency = profile.printCurrency || 'MZN';
  return {
    requiresPayment,
    blocked: profile.printAccess === 'blocked',
    issuerName: profile.issuerName || '',
    amount,
    currency,
    amountLabel: amount ? `${amount} ${currency}` : 'Valor a confirmar',
    accountName: profile.paymentAccountName || '',
    accountNumber: profile.paymentAccountNumber || '',
    instructions: profile.paymentInstructions || settings.paymentInstructions || 'Siga as instruções de pagamento fornecidas pela administração.'
  };
}

function paymentConditionsTemplate(payment) {
  return `
    <div class="certificate-payment-conditions">
      <div><span>Condição</span><strong>${payment.requiresPayment ? 'Pagamento obrigatório' : 'Sem pagamento obrigatório'}</strong></div>
      ${payment.requiresPayment ? `
        <div><span>Valor</span><strong>${escapeHtml(payment.amountLabel)}</strong></div>
        ${payment.accountName ? `<div><span>Titular</span><strong>${escapeHtml(payment.accountName)}</strong></div>` : ''}
        ${payment.accountNumber ? `<div><span>Conta/carteira</span><strong>${escapeHtml(payment.accountNumber)}</strong></div>` : ''}
      ` : ''}
      <p>${escapeHtml(payment.instructions)}</p>
    </div>
  `;
}

function professionalReadyTemplate(certificate) {
  return `
    <article class="certificate-upgrade-card">
      <p class="eyebrow">Certificado profissional</p>
      <h2>Certificado profissional disponibilizado</h2>
      <p>O seu certificado profissional está pronto. Pode descarregá-lo até atingir o limite definido.</p>
      <button class="button button-primary" type="button"
        data-preview-certificate="${escapeHtml(certificate.certificateId)}">
        Ver certificado profissional
      </button>
    </article>
  `;
}

function showProfessionalSurveyDialog() {
  const settings = state.certifications?.settings || {};
  const questions = normalizedSurveyQuestions(settings.surveyQuestions);
  const overlay = document.createElement('div');
  overlay.className = 'dialog-overlay';
  overlay.innerHTML = `
    <div class="dialog-card certificate-survey-dialog">
      <button class="dialog-close" type="button" aria-label="Fechar">x</button>
      <form id="professionalCertificateForm" class="form-stack">
        <div class="profile-section-heading">
          <div>
            <p class="eyebrow">Inquérito do curso</p>
            <h2>Antes do certificado profissional</h2>
          </div>
        </div>
        <p class="profile-security-note">Responda as perguntas abaixo para continuar para o pagamento.</p>
        <div class="survey-question-list">
          ${questions.map(surveyQuestionTemplate).join('')}
        </div>
        <div class="dialog-actions">
          <button class="button button-secondary" type="button" data-close-dialog>Cancelar</button>
          <button class="button button-primary" type="submit">Continuar</button>
        </div>
      </form>
    </div>
  `;

  document.body.appendChild(overlay);
  overlay.querySelector('.dialog-close').addEventListener('click', () => overlay.remove());
  overlay.querySelector('[data-close-dialog]').addEventListener('click', () => overlay.remove());
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) overlay.remove();
  });
  overlay.querySelector('#professionalCertificateForm').addEventListener('submit', (event) => submitProfessionalCertificateRequest(event, overlay));
  reportHeight();
}

function normalizedSurveyQuestions(value = []) {
  return Array.isArray(value) ? value.map((item, index) => {
    if (typeof item === 'string') {
      return {
        id: `q${index + 1}`,
        prompt: item,
        options: ['Excelente', 'Bom', 'Regular', 'Precisa melhorar'],
        required: true
      };
    }
    return {
      id: item.id || `q${index + 1}`,
      prompt: item.prompt || item.question || '',
      options: Array.isArray(item.options) && item.options.length ? item.options : ['Excelente', 'Bom', 'Regular', 'Precisa melhorar'],
      required: item.required !== false
    };
  }).filter((item) => item.prompt).slice(0, 10) : [];
}

function surveyQuestionTemplate(question, index) {
  return `
    <fieldset class="survey-question-card">
      <legend>${index + 1}. ${escapeHtml(question.prompt)}</legend>
      <div class="survey-option-grid">
        ${question.options.map((option, optionIndex) => `
          <label>
            <input type="radio" name="survey-${escapeHtml(question.id)}"
              value="${escapeHtml(option)}" ${question.required ? 'required' : ''}
              ${optionIndex === 0 ? 'checked' : ''}>
            <span>${escapeHtml(option)}</span>
          </label>
        `).join('')}
      </div>
    </fieldset>
  `;
}

async function submitProfessionalCertificateRequest(event, overlay = null) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  const surveyAnswers = {};
  normalizedSurveyQuestions(state.certifications?.settings?.surveyQuestions || []).forEach((question) => {
    const selected = form.querySelector(`[name="survey-${CSS.escape(question.id)}"]:checked`);
    surveyAnswers[question.prompt] = selected?.value || '';
  });
  setBusy(button, true, 'A enviar...');
  try {
    const result = await api.requestProfessionalCertificate(
      state.selectedCourseId,
      surveyAnswers,
      state.selectedEnrollmentId
    );
    const payment = certificatePaymentPolicy(state.certifications?.settings || {});
    showToast(payment.requiresPayment ? 'Pedido criado. Envie o comprovativo de pagamento.' : 'Pedido criado para revisão administrativa.', 'success');
    overlay?.remove();
    await renderCertifications();
    if (payment.requiresPayment) showPaymentDialog(result.request?.requestId);
  } catch (error) {
    handleError(error);
  } finally {
    setBusy(button, false);
  }
}

function showPaymentDialog(requestId) {
  if (!requestId) return;
  const settings = state.certifications?.settings || {};
  const payment = certificatePaymentPolicy(settings);
  const overlay = document.createElement('div');
  overlay.className = 'dialog-overlay';
  overlay.innerHTML = `
    <div class="dialog-card certificate-payment-dialog" role="dialog" aria-modal="true" aria-labelledby="professionalPaymentTitle">
      <button class="dialog-close" type="button" aria-label="Fechar">x</button>
      <form id="professionalPaymentForm" class="form-stack payment-receipt-form">
        <div class="payment-receipt-step">
          <div class="profile-section-heading">
            <div>
              <p class="eyebrow">Pagamento</p>
              <h2 id="professionalPaymentTitle">Enviar comprovativo</h2>
            </div>
          </div>
          <div class="certificate-payment-box">
            ${paymentConditionsTemplate(payment)}
          </div>
          <input type="hidden" name="requestId" value="${escapeHtml(requestId)}">
          <label class="file-control payment-receipt-picker">
            <input name="paymentReceipt" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" required>
            <span class="button button-secondary profile-photo-button" data-receipt-picker-label>Selecionar comprovativo</span>
          </label>
        </div>
        <section class="payment-receipt-preview" data-receipt-preview hidden aria-live="polite">
          <div class="payment-receipt-preview-header">
            <div>
              <p class="eyebrow">Pré-visualização</p>
              <h3>Confirme o comprovativo</h3>
            </div>
            <div class="payment-receipt-preview-actions">
              <a class="button button-secondary button-compact payment-receipt-open" data-receipt-open target="_blank" rel="noopener" hidden>Abrir em tamanho completo</a>
              <button class="button button-secondary button-compact" type="button" data-change-receipt>Trocar ficheiro</button>
            </div>
          </div>
          <div class="payment-receipt-file" data-receipt-frame aria-busy="false"></div>
          <dl class="payment-receipt-details">
            <div><dt>Ficheiro</dt><dd data-receipt-name></dd></div>
            <div><dt>Formato</dt><dd data-receipt-type></dd></div>
            <div><dt>Tamanho</dt><dd data-receipt-size></dd></div>
          </dl>
          <p class="payment-receipt-confirmation">Verifique se o valor, a data e a referência do pagamento estão legíveis antes de enviar.</p>
        </section>
        <div class="dialog-actions">
          <button class="button button-secondary" type="button" data-close-dialog>Cancelar</button>
          <button class="button button-primary" type="submit" disabled>Confirmar e enviar para revisão</button>
        </div>
      </form>
    </div>
  `;
  document.body.appendChild(overlay);
  const input = overlay.querySelector('[name="paymentReceipt"]');
  let receiptPreviewUrl = '';
  const clearReceiptPreviewUrl = () => {
    if (receiptPreviewUrl) URL.revokeObjectURL(receiptPreviewUrl);
    receiptPreviewUrl = '';
  };
  const closeDialog = () => {
    clearReceiptPreviewUrl();
    overlay.remove();
  };
  overlay.querySelector('.dialog-close').addEventListener('click', closeDialog);
  overlay.querySelector('[data-close-dialog]').addEventListener('click', closeDialog);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) closeDialog();
  });
  overlay.querySelector('[data-change-receipt]').addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    clearReceiptPreviewUrl();
    renderPaymentReceiptPreview(overlay, input.files?.[0] || null, (url) => {
      receiptPreviewUrl = url;
    });
  });
  overlay.querySelector('#professionalPaymentForm').addEventListener('submit', (event) => (
    submitProfessionalCertificatePayment(event, closeDialog)
  ));
  requestAnimationFrame(() => input.focus());
  reportHeight();
}

function renderPaymentReceiptPreview(overlay, file, retainPreviewUrl) {
  const preview = overlay.querySelector('[data-receipt-preview]');
  const frame = overlay.querySelector('[data-receipt-frame]');
  const dialog = overlay.querySelector('.certificate-payment-dialog');
  const openPreview = overlay.querySelector('[data-receipt-open]');
  const submitButton = overlay.querySelector('#professionalPaymentForm button[type="submit"]');
  if (!file) {
    dialog.classList.remove('has-receipt-preview');
    preview.hidden = true;
    frame.replaceChildren();
    openPreview.hidden = true;
    openPreview.removeAttribute('href');
    submitButton.disabled = true;
    return;
  }

  const mimeType = paymentReceiptMimeType(file);
  if (!mimeType) {
    const input = overlay.querySelector('[name="paymentReceipt"]');
    input.value = '';
    dialog.classList.remove('has-receipt-preview');
    preview.hidden = true;
    openPreview.hidden = true;
    submitButton.disabled = true;
    showToast('Selecione uma imagem JPG, PNG, WebP ou um ficheiro PDF.', 'warning');
    return;
  }

  const previewUrl = URL.createObjectURL(file);
  retainPreviewUrl(previewUrl);
  const media = document.createElement(mimeType === 'application/pdf' ? 'iframe' : 'img');
  media.className = 'payment-receipt-media';
  frame.setAttribute('aria-busy', 'true');
  if (mimeType === 'application/pdf') {
    media.title = 'Pré-visualização do comprovativo em PDF';
    media.src = `${previewUrl}#toolbar=0&navpanes=0&view=FitH`;
  } else {
    media.alt = 'Pré-visualização do comprovativo selecionado';
    media.src = previewUrl;
  }
  media.addEventListener('load', () => frame.setAttribute('aria-busy', 'false'), { once: true });
  frame.replaceChildren(media);
  overlay.querySelector('[data-receipt-name]').textContent = file.name;
  overlay.querySelector('[data-receipt-type]').textContent = mimeType === 'application/pdf' ? 'PDF' : mimeType.replace('image/', '').toUpperCase();
  overlay.querySelector('[data-receipt-size]').textContent = formatBytes(file.size);
  overlay.querySelector('[data-receipt-picker-label]').textContent = 'Comprovativo selecionado';
  openPreview.href = previewUrl;
  openPreview.hidden = false;
  dialog.classList.add('has-receipt-preview');
  preview.hidden = false;
  submitButton.disabled = false;
}

function paymentReceiptMimeType(file) {
  const normalizedType = String(file?.type || '').toLowerCase();
  if (['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(normalizedType)) return normalizedType;
  const extension = String(file?.name || '').split('.').pop()?.toLowerCase();
  return ({ jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf' })[extension] || '';
}

async function submitProfessionalCertificatePayment(event, closeDialog = null) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  const file = form.querySelector('[name="paymentReceipt"]')?.files?.[0];
  const requestId = new FormData(form).get('requestId');
  if (!file) {
    showToast('Selecione o comprovativo de pagamento.', 'warning');
    return;
  }
  setBusy(button, true, 'A enviar...');
  try {
    await api.submitProfessionalCertificatePayment(requestId, file);
    showToast('Comprovativo enviado para revisão.', 'success');
    closeDialog?.();
    await renderCertifications();
  } catch (error) {
    handleError(error);
  } finally {
    setBusy(button, false);
  }
}

function showCertificatePreview(certificateId) {
  const certificate = (state.certifications?.certificates || [])
    .find((item) => item.certificateId === certificateId);
  if (!certificate) return;
  if (certificate.downloadAccess?.allowed === false) {
    showToast(certificate.downloadAccess.message || 'Certificado indisponível.', 'error');
    return;
  }
  const overlay = document.createElement('div');
  overlay.className = 'dialog-overlay';
  overlay.innerHTML = `
    <div class="dialog-card certificate-preview-dialog">
      <button class="dialog-close" type="button" aria-label="Fechar">x</button>
      <div class="certificate-preview-sheet ${certificate.certificateType === 'PROFESSIONAL' ? 'is-professional' : ''}">
        ${certificatePreviewTemplate(certificate)}
      </div>
      <div class="dialog-actions">
        <button class="button button-secondary" type="button" data-close-dialog>Fechar</button>
        <button class="button button-primary" type="button"
          data-download-certificate="${escapeHtml(certificate.certificateId)}">
          Baixar PDF
        </button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  overlay.querySelector('.dialog-close').addEventListener('click', () => overlay.remove());
  overlay.querySelector('[data-close-dialog]').addEventListener('click', () => overlay.remove());
  overlay.querySelector('[data-download-certificate]').addEventListener('click', () => downloadCertificate(certificate.certificateId, overlay));
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) overlay.remove();
  });
  reportHeight();
}

function certificatePreviewTemplate(certificate) {
  const isProfessional = certificate.certificateType === 'PROFESSIONAL';
  const title = isProfessional ? 'CERTIFICADO DE QUALIFICAÇÃO' : 'CERTIFICADO DE PARTICIPAÇÃO';
  const snapshot = certificate.templateSnapshot || {};
  const profile = snapshot.profile || {};
  const assets = profile.assets || {};
  const hasSnapshot = Object.keys(snapshot).length > 0;
  const logoUrl = assets.logoUrl || (hasSnapshot ? '' : brandLogoUrl());
  const issuerName = profile.issuerName || config.organizationName || 'LMTWEBNAIRS Summer School';
  const workloadLabel = certificateWorkloadLabel(certificate);
  const finalScoreLabel = certificate.finalScore == null ? '--' : `${certificate.finalScore}%`;
  if (isProfessional) {
    return professionalCertificateTemplate({
      ...certificate,
      issuerName,
      templateSnapshot: {
        ...snapshot,
        profile: { ...profile, assets: { ...assets, logoUrl } }
      }
    });
  }
  return `
    <div class="certificate-preview-inner certificate-document ${isProfessional ? 'certificate-document-professional' : 'certificate-document-participation'}">
      <span class="certificate-corner certificate-corner-tl"></span>
      <span class="certificate-corner certificate-corner-tr"></span>
      <span class="certificate-corner certificate-corner-bl"></span>
      <span class="certificate-corner certificate-corner-br"></span>
      <div class="certificate-document-main">
        <p class="certificate-institution">${escapeHtml(issuerName)}</p>
        <h1>${escapeHtml(title)}</h1>
        <p class="certificate-preview-lead">certifica que</p>
        <h2>${escapeHtml(certificate.studentName || state.dashboard?.student?.fullName || '')}</h2>
        <p>participou com sucesso no curso</p>
        <h3>${escapeHtml(certificate.courseTitle || state.dashboard?.course?.title || '')}</h3>
      </div>
      <div class="certificate-preview-metrics">
        <span><small>Resultado final</small><strong>${escapeHtml(finalScoreLabel)}</strong></span>
        <span><small>Data de emissão</small><strong>${escapeHtml(formatDate(certificate.issueDate))}</strong></span>
        <span><small>Carga horária</small><strong>${escapeHtml(workloadLabel)}</strong></span>
      </div>
      <div class="certificate-preview-seal${logoUrl ? ' has-brand-logo' : ''}">${logoUrl ? `<img src="${escapeHtml(logoUrl)}" alt="Logotipo institucional">` : 'LSS'}</div>
      <div class="certificate-preview-meta">
        <span>N. do certificado: ${escapeHtml(certificateDisplayNumber(certificate) || '')}</span>
        <span>${escapeHtml(formatDate(certificate.issueDate))}</span>
        <span>Código: ${escapeHtml(certificate.verificationCode || '')}</span>
      </div>
    </div>
  `;
}

async function downloadCertificate(certificateId, overlay = null) {
  try {
    const cachedCertificate = state.certifications?.certificates?.find((item) => item.certificateId === certificateId);
    const model = cachedCertificate?.certificateType === 'PROFESSIONAL' ? 'professional' : 'participation';
    const blob = await api.certificatePdf(certificateId, model);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${certificateDisplayNumber(cachedCertificate) || certificateId}.pdf`;
    link.click();
    URL.revokeObjectURL(url);
    showToast('Certificado descarregado.', 'success');
    overlay?.remove();
    await renderCertifications();
  } catch (error) {
    handleError(error);
  }
}

function showReviewDialog(attemptData) {
  const overlay = document.createElement('div');
  overlay.className = 'dialog-overlay';
  overlay.innerHTML = `
    <div class="dialog-card">
      <button class="dialog-close" type="button" aria-label="Fechar">×</button>
      ${reviewStateTemplate(attemptData.attempt, attemptData.latestReview, attemptData)}
    </div>
  `;

  document.body.appendChild(overlay);
  overlay.querySelector('.dialog-close').addEventListener('click', () => overlay.remove());
  overlay.querySelector('#backReview')?.addEventListener('click', () => overlay.remove());
  reportHeight();
}

function loadingTemplate(message) {
  return `
    <div class="loading-state" role="status" aria-live="polite">
      <div class="spinner" aria-hidden="true"></div>
      <p>${escapeHtml(message)}</p>
    </div>
  `;
}

function renderStudentRouteError() {
  root.innerHTML = `
    <section class="view-state view-state-error" role="alert">
      <span class="view-state-icon" aria-hidden="true">
        <img src="${iconUrl('circle-alert', accentIcon)}" alt="">
      </span>
      <div>
        <p class="eyebrow">Ligação interrompida</p>
        <h1>Não foi possível carregar esta página</h1>
        <p>O seu progresso está preservado. Verifique a ligação e tente novamente.</p>
      </div>
      <button class="button button-primary" id="retryStudentView" type="button">Tentar novamente</button>
    </section>
  `;
  root.querySelector('#retryStudentView')?.addEventListener('click', () => route());
  focusPageHeading(root);
  reportHeight();
}

function initializeThemeToggle() {
  if (!themeToggle) return;

  const applyTheme = (theme) => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('lssTheme', theme);
    const icon = themeToggle.querySelector('.theme-toggle-icon img');
    if (icon) {
      icon.dataset.iconColor = blueIcon;
      icon.src = iconUrl(theme === 'dark' ? 'sun' : 'moon', blueIcon);
    }
    updateThemeIcons(theme);
    themeToggle.title = theme === 'dark' ? 'Usar modo claro' : 'Usar modo noturno';
    themeToggle.setAttribute('aria-label', themeToggle.title);
    if (mobileThemeButton) {
      mobileThemeButton.textContent = theme === 'dark' ? 'Modo claro' : 'Modo noturno';
    }
  };

  applyTheme(document.documentElement.dataset.theme || 'light');

  themeToggle.addEventListener('click', () => {
    const nextTheme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(nextTheme);
  });
}

function studentGreeting(fullName) {
  const hour = new Date().getHours();
  const period = hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite';
  return `${period}, ${fullName}`;
}

function iconUrl(name, color) {
  const resolvedColor = document.documentElement.dataset.theme === 'dark' ? 'ffffff' : color;
  const iconName = lucideIconAliases[name] || name;
  return `${lucideIconsBase}/${encodeURIComponent(iconName)}.svg?color=%23${resolvedColor}&width=20&height=20`;
}

function brandSymbolTemplate(className) {
  const logo = brandLogoUrl();
  return `
    <div class="${className}${logo ? ' has-brand-logo' : ''}">
      ${logo ? `<img src="${escapeHtml(logo)}" alt="LMTWEBNAIRS">` : 'LSS'}
    </div>
  `;
}

function applyBrandLogo() {
  const logo = brandLogoUrl();
  applyBrandFavicon(logo);
  document.querySelectorAll('.site-brand-symbol, .brand-mark, .admin-sidebar-symbol').forEach((symbol) => {
    symbol.classList.toggle('has-brand-logo', Boolean(logo));
    symbol.innerHTML = logo ? `<img src="${escapeHtml(logo)}" alt="LMTWEBNAIRS">` : 'LSS';
  });
}

function brandLogoUrl() {
  return imageDisplayUrl(state.media.logoUrl || '');
}

async function loadPublicMediaConfig() {
  try {
    const result = await api.publicMediaConfig();
    setMediaConfig(result.mediaConfig || result);
  } catch {
    setMediaConfig(localMediaConfig());
  }
}

async function loadStudentMediaConfig() {
  try {
    const result = await api.mediaConfig(state.selectedCourseId);
    setMediaConfig(result.mediaConfig || result);
  } catch {
    setMediaConfig(localMediaConfig());
  }
}

function setMediaConfig(mediaConfig = {}) {
  state.media.logoUrl = mediaConfig.logoUrl || '';
  state.media.videos = Array.isArray(mediaConfig.videos) ? mediaConfig.videos : [];
}

// Um navegador pode servir várias instituições: a cópia local nunca é partilhada.
function mediaCacheKey(name) {
  return `${name}:${localStorage.getItem('courseOrganizationId') || 'public'}`;
}

function localMediaConfig() {
  return {
    logoUrl: localStorage.getItem(mediaCacheKey('lssLogoUrl')) || '',
    videos: localVideoGallery()
  };
}

function localVideoGallery() {
  try {
    const parsed = JSON.parse(localStorage.getItem(mediaCacheKey('lssVideoGallery')) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function normalizeEmailList(value) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim().toLowerCase()).filter(Boolean);
  }

  return String(value || '')
    .split(/[\n,;]+/)
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

function imageDisplayUrl(rawUrl) {
  if (!rawUrl) return '';

  try {
    const url = new URL(rawUrl);
    const host = url.hostname.replace(/^www\./, '');

    if (host === 'drive.google.com') {
      const queryId = url.searchParams.get('id');
      const pathId = url.pathname.match(/\/file\/d\/([^/]+)/)?.[1];
      const id = queryId || pathId;
      return id ? `https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w400` : rawUrl;
    }

    return rawUrl;
  } catch {
    return '';
  }
}

function updateThemeIcons(theme) {
  document.querySelectorAll(`img[src^="${lucideIconsBase}/"]`).forEach((image) => {
    const url = new URL(image.src);
    const currentColor = (url.searchParams.get('color') || '').replace('#', '').toLowerCase();
    const originalColor = image.dataset.iconColor || (currentColor === 'ffffff' ? accentIcon : currentColor);
    image.dataset.iconColor = originalColor;
    url.searchParams.set('color', `#${theme === 'dark' ? 'ffffff' : originalColor}`);
    image.src = url.toString();
  });
}

function renderConfigurationError(error) {
  root.innerHTML = `
    <div class="configuration-error">
      <h1>Configuração incompleta</h1>
      <p>${escapeHtml(error.message)}</p>
      <code>public/config.js</code>
    </div>
  `;
}

function handleError(error, toast = true) {
  console.error(error);

  if (
    error instanceof ApiError &&
    ['INVALID_SESSION', 'SESSION_EXPIRED', 'SESSION_REQUIRED'].includes(error.code)
  ) {
    api.clearStudentSession();
    resetStudentAccountState({ clearSelection: true });
    renderLogin();
    return true;
  }

  if (toast) {
    showToast(error.message || 'Ocorreu um erro.', 'error');
  }
  return false;
}

