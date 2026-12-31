export class ApiError extends Error {
  constructor(message, code = 'API_ERROR', details = null) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.details = details;
  }
}

function stableStringify(value) {
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function isCacheOptions(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  return Boolean(keys.length) && keys.every((key) => ['force', 'ttlMs'].includes(key));
}

function splitPayloadOptions(payload = {}, options = {}) {
  if (isCacheOptions(payload) && !Object.keys(options || {}).length) {
    return [{}, payload];
  }
  return [payload || {}, options || {}];
}

export class CoursePlatformApi {
  constructor(config) {
    this.config = config;
    this.apiUrl = String(config.apiUrl || '').trim();
    this.courseId = config.courseId || '';
    this.cache = new Map();
    this.cacheVersions = new Map();
    this.cacheTtlMs = Number(config.apiCacheTtlMs || 45000);
    this.requestTimeoutMs = Math.max(1, Number(config.requestTimeoutMs || 30000));

    if (!this.apiUrl || this.apiUrl.includes('CHANGE_ME') || this.apiUrl.includes('YOUR_API_URL')) {
      throw new ApiError(
        'A URL da API ainda não foi configurada em config.js.',
        'API_URL_NOT_CONFIGURED'
      );
    }
  }

  async publicGet(action, params = {}) {
    const url = new URL(this.apiUrl);
    url.searchParams.set('action', action);

    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') {
        url.searchParams.set(key, String(value));
      }
    });

    let response;
    try {
      response = await this.fetchWithTimeout(url.toString(), {
        method: 'GET',
        redirect: 'follow',
        cache: 'no-store'
      });
    } catch (error) {
      throw this.networkError(error);
    }

    return this.parseResponse(response);
  }

  async request(action, payload = {}, options = {}) {
    let response;

    try {
      response = await this.fetchWithTimeout(this.apiUrl, {
        method: 'POST',
        redirect: 'follow',
        cache: 'no-store',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8'
        },
        signal: options.signal,
        body: JSON.stringify({ action, ...payload })
      });
    } catch (error) {
      throw this.networkError(error);
    }

    return this.parseResponse(response);
  }

  async versionedGet(path, params = {}, headers = {}) {
    const apiUrl = new URL(this.apiUrl);
    const url = new URL(path, apiUrl.origin);
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') {
        url.searchParams.set(key, String(value));
      }
    });

    let response;
    try {
      response = await this.fetchWithTimeout(url.toString(), {
        method: 'GET',
        redirect: 'follow',
        cache: 'no-store',
        headers: {
          Accept: 'application/json',
          ...headers
        }
      });
    } catch (error) {
      throw this.networkError(error);
    }

    if (response.status === 404 || response.status === 405) {
      let body = null;
      try {
        body = await response.clone().json();
      } catch {
        // An older deployment may return its static HTML 404 page.
      }
      const code = body?.error?.code || '';
      if (!code || code === 'NOT_FOUND' || code === 'METHOD_NOT_ALLOWED') {
        throw new ApiError(
          'A rota tipada ainda não está disponível neste ambiente.',
          'VERSIONED_ROUTE_UNAVAILABLE',
          { status: response.status }
        );
      }
    }

    return this.parseResponse(response);
  }

  async versionedPost(path, payload = {}, headers = {}) {
    const apiUrl = new URL(this.apiUrl);
    const url = new URL(path, apiUrl.origin);
    let response;
    try {
      response = await this.fetchWithTimeout(url.toString(), {
        method: 'POST',
        redirect: 'follow',
        cache: 'no-store',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          ...headers
        },
        body: JSON.stringify(payload)
      });
    } catch (error) {
      throw this.networkError(error);
    }
    if (response.status === 404 || response.status === 405) {
      let body = null;
      try {
        body = await response.clone().json();
      } catch {
        // An older deployment may return its static HTML 404 page.
      }
      const code = body?.error?.code || '';
      if (!code || code === 'NOT_FOUND' || code === 'METHOD_NOT_ALLOWED') {
        throw new ApiError(
          'A rota tipada ainda não está disponível neste ambiente.',
          'VERSIONED_ROUTE_UNAVAILABLE',
          { status: response.status }
        );
      }
    }
    return this.parseResponse(response);
  }

  async versionedRead(path, params, headers, legacyRead) {
    try {
      return await this.versionedGet(path, params, headers);
    } catch (error) {
      if (error?.code !== 'VERSIONED_ROUTE_UNAVAILABLE') throw error;
      return legacyRead();
    }
  }

  async versionedWrite(path, payload, headers, legacyWrite) {
    try {
      return await this.versionedPost(path, payload, headers);
    } catch (error) {
      if (error?.code !== 'VERSIONED_ROUTE_UNAVAILABLE') throw error;
      return legacyWrite();
    }
  }

  networkError(error) {
    if (error instanceof ApiError) return error;
    if (error?.name === 'AbortError') {
      return new ApiError('Pedido cancelado.', 'REQUEST_ABORTED');
    }
    return new ApiError(
      'Não foi possível comunicar com a API. Confirme a URL em config.js e as variáveis do backend.',
      'NETWORK_ERROR',
      { originalMessage: error.message }
    );
  }

  async fetchWithTimeout(url, options = {}) {
    const controller = new AbortController();
    const externalSignal = options.signal;
    let timedOut = false;
    const abortFromCaller = () => controller.abort(externalSignal?.reason);

    if (externalSignal?.aborted) {
      abortFromCaller();
    } else {
      externalSignal?.addEventListener('abort', abortFromCaller, { once: true });
    }

    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.requestTimeoutMs);

    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } catch (error) {
      if (timedOut) {
        throw new ApiError(
          'A API demorou demasiado a responder. Tente novamente.',
          'REQUEST_TIMEOUT'
        );
      }
      throw error;
    } finally {
      clearTimeout(timeoutId);
      externalSignal?.removeEventListener('abort', abortFromCaller);
    }
  }

  async parseResponse(response) {
    let result;
    try {
      result = await response.json();
    } catch {
      if (!response.ok) {
        throw new ApiError(`Erro HTTP ${response.status}.`, 'HTTP_ERROR');
      }
      throw new ApiError(
        'A API não devolveu JSON válido. Confirme que a URL aponta para /api/index no backend Python.',
        'INVALID_API_RESPONSE'
      );
    }

    if (!response.ok || !result.success) {
      throw new ApiError(
        result.error?.message || `Erro HTTP ${response.status}.`,
        result.error?.code || 'HTTP_ERROR',
        result.error?.details || null
      );
    }

    return result.data;
  }

  health() {
    return this.publicGet('health');
  }

  publicCourseConfig() {
    const legacyRead = () => this.publicGet('publicCourseConfig', { courseId: this.courseId });
    if (!this.courseId) return legacyRead();
    return this.versionedRead(
      `/api/v1/catalog/courses/${encodeURIComponent(this.courseId)}`,
      {},
      {},
      legacyRead
    );
  }

  publicMediaConfig() {
    const legacyRead = () => this.publicGet('publicMediaConfig', { courseId: this.courseId });
    if (!this.courseId) return legacyRead();
    return this.versionedRead(
      `/api/v1/catalog/courses/${encodeURIComponent(this.courseId)}/media`,
      {},
      {},
      legacyRead
    );
  }

  verifyCertificate(code) {
    return this.publicGet('verifyCertificate', { code });
  }

  async login(email, accessCode, organizationId = '') {
    const payload = {
      email,
      accessCode,
      courseId: this.courseId,
      organizationId
    };
    const data = await this.versionedWrite(
      '/api/v1/auth/students/sessions',
      payload,
      {},
      () => this.request('login', { ...payload, userAgent: navigator.userAgent })
    );
    if (data.sessionToken) {
      localStorage.setItem('courseSessionToken', data.sessionToken);
      localStorage.setItem('courseOrganizationId', data.organization?.organizationId || '');
      localStorage.setItem('courseSessionExpiresAt', data.expiresAt || '');
    }
    return data;
  }

  async switchStudentOrganization(organizationId) {
    const sessionToken = this.studentToken();
    const payload = { organizationId };
    const data = await this.versionedWrite(
      '/api/v1/auth/students/sessions/current/organization',
      payload,
      { 'x-session-token': sessionToken },
      () => this.request('switchStudentOrganization', { sessionToken, ...payload })
    );
    localStorage.setItem('courseSessionToken', data.sessionToken);
    localStorage.setItem('courseOrganizationId', data.organization?.organizationId || '');
    localStorage.setItem('courseSessionExpiresAt', data.expiresAt || '');
    return data;
  }

  currentStudentSession() {
    const sessionToken = this.studentToken();
    return this.versionedRead(
      '/api/v1/auth/students/sessions/current',
      {},
      { 'x-session-token': sessionToken },
      () => this.request('currentStudentSession', { sessionToken })
    ).then((data) => {
      localStorage.setItem('courseSessionExpiresAt', data.expiresAt || '');
      return data;
    });
  }

  recoverStudentAccess(email) {
    const payload = { email };
    return this.versionedWrite(
      '/api/v1/auth/password-resets',
      payload,
      {},
      () => this.request('recoverStudentAccess', payload)
    );
  }

  completeStudentPasswordReset(token, newPassword, confirmPassword) {
    const payload = {
      token,
      newPassword,
      confirmPassword
    };
    return this.versionedWrite(
      '/api/v1/auth/password-resets/complete',
      payload,
      {},
      () => this.request('completeStudentPasswordReset', payload)
    );
  }

  registerStudentAccount(payload) {
    return this.versionedWrite(
      '/api/v1/auth/registrations',
      payload,
      {},
      () => this.request('registerStudentAccount', payload)
    );
  }

  completeStudentAccountVerification(token) {
    const payload = { token };
    return this.versionedWrite(
      '/api/v1/auth/registrations/verify',
      payload,
      {},
      () => this.request('completeStudentAccountVerification', payload)
    );
  }

  async logout() {
    const sessionToken = this.studentToken();
    try {
      return await this.request('logout', { sessionToken });
    } finally {
      this.clearStudentSession();
    }
  }

  dashboard(courseId = this.courseId, enrollmentId = '') {
    const sessionToken = this.studentToken();
    const legacyRead = () => this.request('getDashboard', {
      sessionToken,
      courseId,
      enrollmentId
    });
    return this.versionedRead(
      '/api/v1/students/me/dashboard',
      { courseId, enrollmentId },
      { 'x-session-token': sessionToken },
      legacyRead
    );
  }

  studentHome(courseId = this.courseId, enrollmentId = '') {
    const sessionToken = this.studentToken();
    const legacyRead = () => this.request('getStudentHome', {
      sessionToken,
      courseId,
      enrollmentId
    });
    return this.versionedRead(
      '/api/v1/students/me/home',
      { courseId, enrollmentId },
      { 'x-session-token': sessionToken },
      legacyRead
    );
  }

  myCourses() {
    const sessionToken = this.studentToken();
    const legacyRead = () => this.request('getMyCourses', {
      sessionToken,
      courseId: this.courseId
    });
    return this.versionedRead(
      '/api/v1/students/me/courses',
      {},
      { 'x-session-token': sessionToken },
      legacyRead
    );
  }

  async updateMyProfile(profile) {
    const payload = { ...profile };
    const profilePhotoFile = payload.profilePhotoFile;
    delete payload.profilePhotoFile;

    if (profilePhotoFile && profilePhotoFile.size) {
      const prepared = await prepareProfilePhoto(profilePhotoFile, this.config);
      payload.profilePhotoFileName = prepared.fileName;
      payload.profilePhotoMimeType = prepared.mimeType;
      payload.profilePhotoBase64 = prepared.base64Data;
    }

    return this.studentRequest('updateMyProfile', payload);
  }

  startTelegramLink() {
    return this.studentRequest('studentStartTelegramLink');
  }

  confirmTelegramLink(linkToken) {
    return this.studentRequest('studentConfirmTelegramLink', { linkToken });
  }

  unlinkTelegram() {
    return this.studentRequest('studentUnlinkTelegram');
  }

  pushConfiguration() {
    return this.studentRequest('getPushConfiguration');
  }

  subscribePush(subscription, deviceLabel = '') {
    return this.studentRequest('subscribePush', {
      subscription,
      deviceLabel,
      userAgent: navigator.userAgent
    });
  }

  unsubscribePush(endpoint = '', allDevices = false) {
    return this.studentRequest('unsubscribePush', { endpoint, allDevices });
  }

  notifications(filters = {}) {
    return this.studentRequest('getMyNotifications', filters);
  }

  markNotificationRead(notificationId = '', markAll = false) {
    return this.studentRequest('markNotificationRead', {
      notificationId,
      markAll
    });
  }

  chatRooms() {
    return this.studentRequest('getChatRooms');
  }

  chatRealtimeConfiguration() {
    return this.studentRequest('getChatRealtimeConfiguration');
  }

  chatContacts() {
    return this.studentRequest('getChatContacts');
  }

  startDirectChat(publicStudentId) {
    return this.studentRequest('startDirectChat', { publicStudentId });
  }

  updatePresence(currentRoomId = '') {
    return this.studentRequest('updatePresence', { currentRoomId });
  }

  chatMessages(roomId, options = {}) {
    return this.studentRequest('getChatMessages', {
      roomId,
      limit: options.limit || 80,
      since: options.since || ''
    });
  }

  sendChatMessage(roomId, body, replyToMessageId = '') {
    return this.studentRequest('sendChatMessage', { roomId, body, replyToMessageId });
  }

  editChatMessage(messageId, body) {
    return this.studentRequest('editChatMessage', { messageId, body });
  }

  deleteChatMessage(messageId) {
    return this.studentRequest('deleteChatMessage', { messageId });
  }

  markChatRoomRead(roomId) {
    return this.studentRequest('markChatRoomRead', { roomId });
  }

  reportChatMessage(messageId, reason) {
    return this.studentRequest('reportChatMessage', { messageId, reason });
  }

  async changeMyAccessCode(currentAccessCode, newAccessCode) {
    const result = await this.studentRequest('changeMyAccessCode', {
      currentAccessCode,
      newAccessCode
    });

    if (result.requiresLogin) {
      this.clearStudentSession();
    }

    return result;
  }

  async changeMyEmail(currentAccessCode, newEmail, confirmEmail, acknowledgeSecurityImpact = false) {
    const result = await this.studentRequest('changeMyEmail', {
      currentAccessCode,
      newEmail,
      confirmEmail,
      acknowledgeSecurityImpact
    });

    if (result.requiresLogin) {
      this.clearStudentSession();
    }

    return result;
  }

  getLesson(lessonId, enrollmentId = '') {
    const sessionToken = this.studentToken();
    const legacyRead = () => this.request('getLesson', {
      sessionToken,
      lessonId,
      enrollmentId
    });
    return this.versionedRead(
      `/api/v1/students/me/lessons/${encodeURIComponent(lessonId)}`,
      { enrollmentId },
      { 'x-session-token': sessionToken },
      legacyRead
    );
  }

  startAttempt(lessonId, enrollmentId = '') {
    return this.studentRequest('startAttempt', { lessonId, enrollmentId });
  }

  saveAnswer(attemptId, questionId, values = {}) {
    return this.studentRequest('saveAnswer', {
      attemptId,
      questionId,
      answerText: values.answerText || '',
      selectedOptionId: values.selectedOptionId || ''
    });
  }

  async uploadFile(attemptId, file) {
    const prepared = await prepareFileForUpload(file, this.config);
    return this.studentRequest('uploadFile', {
      attemptId,
      fileName: prepared.fileName,
      mimeType: prepared.mimeType,
      base64Data: prepared.base64Data
    });
  }

  deleteUploadedFile(fileId) {
    return this.studentRequest('deleteUploadedFile', { fileId });
  }

  submitAttempt(attemptId) {
    return this.studentRequest('submitAttempt', { attemptId });
  }

  attemptStatus(attemptId) {
    const sessionToken = this.studentToken();
    const legacyRead = () => this.request('getAttemptStatus', {
      sessionToken,
      attemptId
    });
    if (!attemptId) return legacyRead();
    return this.versionedRead(
      `/api/v1/students/me/attempts/${encodeURIComponent(attemptId)}`,
      {},
      { 'x-session-token': sessionToken },
      legacyRead
    );
  }

  studentFileContent(fileId, download = false) {
    return this.protectedBlob(`/api/files/${encodeURIComponent(fileId)}/content`, {
      'x-session-token': this.studentToken()
    }, download);
  }

  certificate(courseId = this.courseId, enrollmentId = '') {
    return this.studentRequest('getMyCertificate', { courseId, enrollmentId });
  }

  certifications(courseId = this.courseId, enrollmentId = '') {
    return this.studentRequest('getMyCertifications', { courseId, enrollmentId });
  }

  requestProfessionalCertificate(courseId = this.courseId, surveyAnswers = {}, enrollmentId = '') {
    return this.studentRequest('requestProfessionalCertificate', {
      courseId,
      enrollmentId,
      surveyAnswers
    });
  }

  requestParticipationCertificate(courseId = this.courseId, enrollmentId = '') {
    return this.studentRequest('requestParticipationCertificate', { courseId, enrollmentId });
  }

  async submitProfessionalCertificatePayment(requestId, file) {
    const prepared = await prepareFileForUpload(file, this.config);
    return this.studentRequest('submitProfessionalCertificatePayment', {
      requestId,
      receiptFileName: prepared.fileName,
      receiptMimeType: prepared.mimeType,
      receiptBase64: prepared.base64Data
    });
  }

  recordCertificateDownload(certificateId) {
    return this.studentRequest('recordCertificateDownload', { certificateId });
  }

  async certificatePdf(certificateId, model = 'auto') {
    const apiUrl = new URL(this.apiUrl);
    const url = new URL(`/api/certificates/${encodeURIComponent(certificateId)}/pdf`, apiUrl.origin);
    url.searchParams.set('model', model);

    let response;
    try {
      response = await fetch(url.toString(), {
        method: 'GET',
        redirect: 'follow',
        cache: 'no-store',
        headers: {
          'x-session-token': this.studentToken()
        }
      });
    } catch (error) {
      throw this.networkError(error);
    }

    const contentType = response.headers.get('content-type') || '';
    if (response.ok && contentType.includes('application/pdf')) {
      return response.blob();
    }

    return this.parseResponse(response);
  }

  async adminCertificatePdf(certificateId, model = 'auto') {
    const apiUrl = new URL(this.apiUrl);
    const url = new URL(`/api/certificates/${encodeURIComponent(certificateId)}/pdf`, apiUrl.origin);
    url.searchParams.set('model', model);

    let response;
    try {
      response = await fetch(url.toString(), {
        method: 'GET',
        redirect: 'follow',
        cache: 'no-store',
        headers: {
          'x-admin-token': this.adminToken()
        }
      });
    } catch (error) {
      throw this.networkError(error);
    }

    const contentType = response.headers.get('content-type') || '';
    if (response.ok && contentType.includes('application/pdf')) {
      return response.blob();
    }

    return this.parseResponse(response);
  }

  adminFileContent(fileId, download = false) {
    return this.protectedBlob(`/api/files/${encodeURIComponent(fileId)}/content`, {
      'x-admin-token': this.adminToken()
    }, download);
  }

  adminCertificateReceipt(requestId, download = false) {
    return this.protectedBlob(`/api/certificate-requests/${encodeURIComponent(requestId)}/receipt`, {
      'x-admin-token': this.adminToken()
    }, download);
  }

  async protectedBlob(path, headers, download = false) {
    const apiUrl = new URL(this.apiUrl);
    const url = new URL(path, apiUrl.origin);
    if (download) url.searchParams.set('download', '1');
    let response;
    try {
      response = await fetch(url.toString(), {
        method: 'GET',
        redirect: 'follow',
        cache: 'no-store',
        headers
      });
    } catch (error) {
      throw this.networkError(error);
    }
    if (response.ok) return response.blob();
    return this.parseResponse(response);
  }

  mediaConfig(courseId = this.courseId) {
    const sessionToken = this.studentToken();
    const legacyRead = () => this.request('getMediaConfig', {
      sessionToken,
      courseId
    });
    if (!courseId) return legacyRead();
    return this.versionedRead(
      `/api/v1/students/me/courses/${encodeURIComponent(courseId)}/media`,
      {},
      { 'x-session-token': sessionToken },
      legacyRead
    );
  }

  studentRequest(action, payload = {}) {
    return this.request(action, {
      sessionToken: this.studentToken(),
      ...payload
    });
  }

  studentToken() {
    const token = localStorage.getItem('courseSessionToken');
    if (!token) {
      throw new ApiError('Inicie sessão para continuar.', 'SESSION_REQUIRED');
    }
    return token;
  }

  clearStudentSession() {
    localStorage.removeItem('courseSessionToken');
    localStorage.removeItem('courseOrganizationId');
    localStorage.removeItem('courseSessionExpiresAt');
  }

  hasStudentSession() {
    const token = localStorage.getItem('courseSessionToken');
    if (!token) return false;
    const expiresAt = Date.parse(localStorage.getItem('courseSessionExpiresAt') || '');
    if (Number.isFinite(expiresAt) && expiresAt <= Date.now()) {
      this.clearStudentSession();
      return false;
    }
    return true;
  }

  async adminLogin(email, adminKey, organizationId = '') {
    const payload = {
      email,
      adminKey,
      organizationId
    };
    const data = await this.versionedWrite(
      '/api/v1/auth/administrators/sessions',
      payload,
      {},
      () => this.request('adminLogin', { ...payload, userAgent: navigator.userAgent })
    );
    if (data.adminToken) {
      sessionStorage.setItem('courseAdminToken', data.adminToken);
      sessionStorage.setItem('courseAdminOrganizationId', data.organization?.organizationId || '');
      this.clearCache(this.adminCacheNamespace());
    }
    return data;
  }

  async switchAdminOrganization(organizationId) {
    const adminToken = this.adminToken();
    const payload = { organizationId };
    const data = await this.versionedWrite(
      '/api/v1/auth/administrators/sessions/current/organization',
      payload,
      { 'x-admin-token': adminToken },
      () => this.request('switchAdminOrganization', { adminToken, ...payload })
    );
    sessionStorage.setItem('courseAdminToken', data.adminToken);
    sessionStorage.setItem('courseAdminOrganizationId', data.organization?.organizationId || '');
    this.clearCache(this.adminCacheNamespace());
    return data;
  }

  recoverAdminAccess(email, recoveryKey) {
    return this.request('recoverAdminAccess', {
      email,
      recoveryKey
    });
  }

  async adminLogout() {
    const adminToken = this.adminToken();
    const cacheNamespace = this.adminCacheNamespace();
    try {
      return await this.request('adminLogout', { adminToken });
    } finally {
      this.clearCache(cacheNamespace);
      sessionStorage.removeItem('courseAdminToken');
      sessionStorage.removeItem('courseAdminOrganizationId');
    }
  }

  adminMe() {
    return this.adminRequest('adminMe');
  }

  adminStaff(filters = {}, options = {}) {
    const [payload, cacheOptions] = splitPayloadOptions(filters, options);
    return this.cachedAdminRequest('adminListStaff', payload, cacheOptions);
  }

  adminstaff(filters = {}, options = {}) {
    return this.adminStaff(filters, options);
  }

  adminSaveStaff(payload) {
    const { adminId, ...rest } = payload;
    return this.mutateAdmin('adminSaveStaff', {
      ...rest,
      targetAdminId: adminId || ''
    });
  }

  adminReviewerScopeOptions(options = {}) {
    return this.cachedAdminRequest('adminReviewerScopeOptions', {}, options);
  }

  adminSetStaffStatus(adminId, status) {
    return this.mutateAdmin('adminSetStaffStatus', {
      targetAdminId: adminId,
      status
    });
  }

  adminPending(filters = {}, options = {}) {
    const [payload, cacheOptions] = splitPayloadOptions(filters, options);
    return this.cachedAdminRequest('adminListPendingSubmissions', payload, cacheOptions);
  }

  adminPlatformStatistics(options = {}) {
    return this.cachedAdminRequest('adminGetPlatformStatistics', {}, options);
  }

  adminSubmissions(filters = {}, options = {}) {
    return this.cachedAdminRequest('adminListSubmissions', filters, options);
  }

  adminGradebook(filters = {}, options = {}) {
    return this.cachedAdminRequest('adminListGradebook', filters, options);
  }

  adminAcademicCalendar(filters = {}, options = {}) {
    return this.cachedAdminRequest('adminListAcademicCalendar', filters, options);
  }

  adminSaveAcademicCalendar(offeringId, events) {
    return this.mutateAdmin('adminSaveAcademicCalendar', { offeringId, events });
  }

  adminSubmission(attemptId, options = {}) {
    return this.cachedAdminRequest('adminGetSubmission', { attemptId }, options);
  }

  adminReview(payload) {
    return this.mutateAdmin('adminReviewSubmission', payload);
  }

  adminAuthorizeRetry(attemptId, options = {}) {
    return this.mutateAdmin('adminAuthorizeRetry', { ...options, attemptId });
  }

  adminSetAssessmentException(payload) {
    return this.mutateAdmin('adminSetAssessmentException', payload);
  }

  adminUpdateAttempt(payload) {
    return this.mutateAdmin('adminUpdateAttempt', payload);
  }

  adminStudents(filters = {}, options = {}) {
    const [payload, cacheOptions] = splitPayloadOptions(filters, options);
    return this.cachedAdminRequest('adminListStudents', payload, cacheOptions);
  }

  adminStudentDetails(studentId, options = {}) {
    return this.cachedAdminRequest('adminGetStudentDetails', { studentId }, options);
  }

  adminCreateStudent(payload) {
    return this.mutateAdmin('adminCreateStudent', payload);
  }

  adminChangeStudentEmail(payload) {
    return this.mutateAdmin('adminChangeStudentEmail', payload);
  }

  adminSetStudentStatus(studentId, status) {
    return this.mutateAdmin('adminSetStudentStatus', { studentId, status });
  }

  adminResetAccess(studentId) {
    return this.mutateAdmin('adminResetStudentAccessCode', { studentId });
  }

  adminRestoreCredentials(payload = {}) {
    return this.mutateAdmin('adminRestoreCredentials', payload);
  }

  adminCourseStructure(options = {}) {
    return this.cachedAdminRequest('adminGetCourseStructure', {
      courseId: this.courseId
    }, options);
  }

  adminCourses(filters = {}, options = {}) {
    const [payload, cacheOptions] = splitPayloadOptions(filters, options);
    return this.cachedAdminRequest('adminListCourses', payload, cacheOptions);
  }

  adminCourseStructureFor(courseId, options = {}) {
    return this.cachedAdminRequest('adminGetCourseStructure', {
      courseId: courseId || this.courseId
    }, options);
  }

  async editorialRequest(method, path, payload = null, params = {}) {
    const url = new URL(path, new URL(this.apiUrl).origin);
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
    });
    let response;
    try {
      response = await this.fetchWithTimeout(url.toString(), {
        method,
        redirect: 'follow',
        cache: 'no-store',
        headers: {
          Accept: 'application/json',
          'x-admin-token': this.adminToken(),
          ...(payload === null ? {} : { 'Content-Type': 'application/json' })
        },
        ...(payload === null ? {} : { body: JSON.stringify(payload) })
      });
    } catch (error) {
      throw this.networkError(error);
    }
    const data = await this.parseResponse(response);
    if (method !== 'GET') this.clearCache(this.adminCacheNamespace());
    return data;
  }

  editorialEntries(limit = 50, cursor = '') {
    return this.editorialRequest('GET', '/api/v1/admin/catalog-entries', null, { limit, cursor });
  }

  editorialCreateEntry(payload) {
    return this.editorialRequest('POST', '/api/v1/admin/catalog-entries', payload);
  }

  editorialUpdateEntry(entryId, payload) {
    return this.editorialRequest('PATCH', `/api/v1/admin/catalog-entries/${encodeURIComponent(entryId)}`, payload);
  }

  editorialPreviewEntry(entryId) {
    return this.editorialRequest('GET', `/api/v1/admin/catalog-entries/${encodeURIComponent(entryId)}/preview`);
  }

  editorialTransitionEntry(entryId, action, expectedUpdatedAt) {
    return this.editorialRequest('POST',
      `/api/v1/admin/catalog-entries/${encodeURIComponent(entryId)}/transitions`,
      { action, expectedUpdatedAt });
  }

  institutionProfile() {
    return this.editorialRequest('GET', '/api/v1/admin/institution-profile');
  }

  institutionUpdateProfile(payload) {
    return this.editorialRequest('PATCH', '/api/v1/admin/institution-profile', payload);
  }

  institutionSetListing(action, expectedUpdatedAt) {
    return this.editorialRequest('POST', '/api/v1/admin/institution-profile/listing',
      { action, expectedUpdatedAt });
  }

  adminCreateCourseVersion(courseId) {
    return this.mutateAdmin('adminCreateCourseVersion', { courseId });
  }

  adminRefreshCourseVersionDraft(courseVersionId) {
    return this.mutateAdmin('adminRefreshCourseVersionDraft', { courseVersionId });
  }

  adminEditCourseVersionDraft(courseVersionId, operation, changes, expectedUpdatedAt = '') {
    return this.mutateAdmin('adminEditCourseVersionDraft', {
      courseVersionId,
      operation,
      changes,
      expectedUpdatedAt
    });
  }

  adminQuestionBank(filters = {}, options = {}) {
    const [payload, cacheOptions] = splitPayloadOptions(filters, options);
    return this.cachedAdminRequest('adminListQuestionBank', payload, cacheOptions);
  }

  adminQuestionBankItem(bankQuestionId) {
    return this.adminRequest('adminGetQuestionBankItem', { bankQuestionId });
  }

  adminSaveQuestionBankDraft(payload) {
    return this.mutateAdmin('adminSaveQuestionBankDraft', payload);
  }

  adminPublishQuestionBankVersion(bankQuestionVersionId) {
    return this.mutateAdmin('adminPublishQuestionBankVersion', { bankQuestionVersionId });
  }

  adminAttachQuestionBankVersion(courseVersionId, lessonId, bankQuestionVersionId) {
    return this.mutateAdmin('adminAttachQuestionBankVersion', {
      courseVersionId,
      lessonId,
      bankQuestionVersionId
    });
  }

  adminPreviewCourseVersion(courseVersionId) {
    return this.adminRequest('adminPreviewCourseVersion', { courseVersionId });
  }

  adminApproveCourseVersionDraft(courseVersionId, approvalNote, confirmed, expectedUpdatedAt = '') {
    return this.mutateAdmin('adminApproveCourseVersionDraft', {
      courseVersionId,
      approvalNote,
      confirmed,
      expectedUpdatedAt
    });
  }

  adminPublishCourseVersion(courseVersionId) {
    return this.mutateAdmin('adminPublishCourseVersion', { courseVersionId });
  }

  adminSaveCourseOffering(payload) {
    return this.mutateAdmin('adminSaveCourseOffering', payload);
  }

  adminEnrollStudentsInOffering(offeringId, studentIds, groupId = '') {
    return this.mutateAdmin('adminEnrollStudentsInOffering', {
      offeringId,
      studentIds,
      groupId
    });
  }

  adminSetEnrollmentStatus(enrollmentId, status) {
    return this.mutateAdmin('adminSetEnrollmentStatus', { enrollmentId, status });
  }

  adminCourseReconciliationIssues(status = 'OPEN', filters = {}, options = {}) {
    const [payload, cacheOptions] = splitPayloadOptions(filters, options);
    return this.cachedAdminRequest('adminListCourseReconciliationIssues', { status, ...payload }, cacheOptions);
  }

  adminSaveCourse(payload) {
    return this.mutateAdmin('adminSaveCourse', payload);
  }

  adminSaveLesson(payload) {
    return this.mutateAdmin('adminSaveLesson', payload);
  }

  adminSaveLessonContent(payload) {
    return this.mutateAdmin('adminSaveLessonContent', payload);
  }

  adminGroups(courseId = '', filters = {}, options = {}) {
    const [payload, cacheOptions] = splitPayloadOptions(filters, options);
    return this.cachedAdminRequest('adminListGroups', {
      courseId,
      ...payload
    }, cacheOptions);
  }

  adminSaveGroup(payload) {
    return this.mutateAdmin('adminSaveGroup', payload);
  }

  adminAssignStudentsToGroup(groupId, studentIds) {
    return this.mutateAdmin('adminAssignStudentsToGroup', { groupId, studentIds });
  }

  adminSetLessonAccess(payload) {
    return this.mutateAdmin('adminSetLessonAccess', payload);
  }

  adminManageLessonProgress(payload) {
    return this.mutateAdmin('adminManageLessonProgress', payload);
  }

  adminNotifications(filters = {}, options = {}) {
    return this.cachedAdminRequest('adminListNotifications', filters, options);
  }

  adminCreateNotification(payload) {
    return this.mutateAdmin('adminCreateNotification', payload);
  }

  adminChatRooms() {
    return this.adminRequest('adminListChatRooms');
  }

  adminChatRealtimeConfiguration() {
    return this.adminRequest('adminGetChatRealtimeConfiguration');
  }

  adminUpdatePresence(currentRoomId = '') {
    return this.adminRequest('adminUpdatePresence', { currentRoomId });
  }

  adminChatMessages(roomId, options = {}) {
    return this.adminRequest('adminGetChatMessages', {
      roomId,
      limit: options.limit || 80,
      since: options.since || ''
    });
  }

  adminSendChatMessage(roomId, body, replyToMessageId = '') {
    return this.adminRequest('adminSendChatMessage', { roomId, body, replyToMessageId });
  }

  adminEditChatMessage(messageId, body) {
    return this.adminRequest('adminEditChatMessage', { messageId, body });
  }

  adminDeleteChatMessage(messageId) {
    return this.adminRequest('adminDeleteChatMessage', { messageId });
  }

  adminMarkChatRoomRead(roomId) {
    return this.adminRequest('adminMarkChatRoomRead', { roomId });
  }

  adminSaveNotificationTemplate(notificationTemplate) {
    return this.mutateAdmin('adminSaveNotificationTemplate', { notificationTemplate });
  }

  adminResetNotificationTemplate(templateKey) {
    return this.mutateAdmin('adminResetNotificationTemplate', { templateKey });
  }

  adminSaveWhatsAppConfiguration(whatsappConfiguration) {
    return this.mutateAdmin('adminSaveWhatsAppConfiguration', { whatsappConfiguration });
  }

  adminSaveEmailConfiguration(emailConfiguration) {
    return this.mutateAdmin('adminSaveEmailConfiguration', { emailConfiguration });
  }

  adminSaveTelegramConfiguration(telegramConfiguration) {
    return this.mutateAdmin('adminSaveTelegramConfiguration', { telegramConfiguration });
  }

  adminRetryNotificationDeliveries(limit = 20) {
    return this.mutateAdmin('adminRetryNotificationDeliveries', { limit });
  }

  adminCertificateRequests(filters = {}, options = {}) {
    return this.cachedAdminRequest('adminListCertificateRequests', filters, options);
  }

  adminCertificates(filters = {}, options = {}) {
    return this.cachedAdminRequest('adminListCertificates', filters, options);
  }

  adminSetCertificateStatus(certificateId, status, statusNote = '', resetDownloads = false) {
    return this.mutateAdmin('adminSetCertificateStatus', { certificateId, status, statusNote, resetDownloads });
  }

  adminRefreshCertificateFormat(payload = {}) {
    return this.mutateAdmin('adminRefreshCertificateFormat', payload);
  }

  adminDeleteCertificate(certificateId, statusNote = '') {
    return this.mutateAdmin('adminDeleteCertificate', { certificateId, statusNote });
  }

  adminReviewCertificateRequest(payload) {
    return this.mutateAdmin('adminReviewCertificateRequest', payload);
  }

  adminDeleteCertificateRequest(requestId) {
    return this.mutateAdmin('adminDeleteCertificateRequest', { requestId });
  }

  adminCertificateSettings(courseId = this.courseId, options = {}) {
    return this.cachedAdminRequest('adminGetCertificateSettings', { courseId }, options);
  }

  adminSaveCertificateSettings(payload) {
    return this.mutateAdmin('adminSaveCertificateSettings', payload);
  }

  adminCertificateSurveys(filters = {}, options = {}) {
    const [payload, cacheOptions] = splitPayloadOptions(filters, options);
    return this.cachedAdminRequest('adminListCertificateSurveys', payload, cacheOptions);
  }

  adminSaveCertificateSurvey(payload) {
    return this.mutateAdmin('adminSaveCertificateSurvey', payload);
  }

  adminUploadCertificateAsset(payload) {
    return this.mutateAdmin('adminUploadCertificateAsset', payload);
  }

  adminUploadBrandLogo(payload) {
    return this.mutateAdmin('adminUploadBrandLogo', {
      courseId: this.courseId,
      ...payload
    });
  }

  adminMediaConfig(options = {}) {
    return this.cachedAdminRequest('adminGetMediaConfig', {
      courseId: this.courseId
    }, options);
  }

  adminSaveMediaConfig(mediaConfig) {
    return this.mutateAdmin('adminSaveMediaConfig', {
      courseId: this.courseId,
      mediaConfig
    });
  }

  cachedAdminRequest(action, payload = {}, options = {}) {
    const ttlMs = Number(options.ttlMs || this.cacheTtlMs);
    const cacheNamespace = this.adminCacheNamespace();
    const key = this.cacheKey(cacheNamespace, action, {
      adminToken: this.adminToken(),
      ...payload
    });
    const cached = this.cache.get(key);
    const now = Date.now();
    const cacheVersion = this.cacheNamespaceVersion(cacheNamespace);

    if (!options.force && cached) {
      if (cached.promise) return cached.promise;
      if (cached.expiresAt > now) return Promise.resolve(cached.data);
    }

    const promise = this.adminRequest(action, payload, options)
      .then((data) => {
        if (this.cacheNamespaceVersion(cacheNamespace) === cacheVersion) {
          this.cache.set(key, {
            namespace: cacheNamespace,
            data,
            expiresAt: Date.now() + ttlMs
          });
        }
        return data;
      })
      .catch((error) => {
        this.cache.delete(key);
        throw error;
      });

    this.cache.set(key, {
      namespace: cacheNamespace,
      promise,
      expiresAt: now + ttlMs
    });

    return promise;
  }

  mutateAdmin(action, payload = {}) {
    return this.adminRequest(action, payload).then((data) => {
      this.clearCache(this.adminCacheNamespace());
      return data;
    });
  }

  adminRequest(action, payload = {}, options = {}) {
    return this.request(action, {
      adminToken: this.adminToken(),
      ...payload
    }, options);
  }

  cacheKey(scope, action, payload = {}) {
    return `${scope}:${action}:${stableStringify(payload)}`;
  }

  adminCacheNamespace() {
    const organizationId = String(sessionStorage.getItem('courseAdminOrganizationId') || '').trim();
    return `organization:${organizationId || 'unscoped'}`;
  }

  cacheNamespaceVersion(namespace) {
    return Number(this.cacheVersions.get(namespace) || 0);
  }

  clearCache(namespace = this.adminCacheNamespace()) {
    this.cacheVersions.set(namespace, this.cacheNamespaceVersion(namespace) + 1);
    for (const [key, entry] of this.cache.entries()) {
      if (entry?.namespace === namespace) this.cache.delete(key);
    }
  }

  adminToken() {
    const token = sessionStorage.getItem('courseAdminToken');
    if (!token) {
      throw new ApiError('Inicie sessão como administrador.', 'ADMIN_SESSION_REQUIRED');
    }
    return token;
  }

  hasAdminSession() {
    return Boolean(sessionStorage.getItem('courseAdminToken'));
  }
}

async function prepareFileForUpload(file, config) {
  if (file.type.startsWith('image/') && file.type !== 'image/gif') {
    const optimized = await optimizeImage(
      file,
      config.maxImageDimension || 1800,
      config.imageQuality || 0.84
    );

    return {
      fileName: normalizedImageName(file.name, optimized.type),
      mimeType: optimized.type,
      base64Data: await blobToBase64(optimized)
    };
  }

  return {
    fileName: file.name,
    mimeType: file.type || 'application/octet-stream',
    base64Data: await blobToBase64(file)
  };
}

async function prepareProfilePhoto(file, config) {
  if (!file.type.startsWith('image/')) {
    throw new ApiError('Selecione uma imagem JPG, PNG ou WebP.', 'INVALID_PROFILE_PHOTO');
  }

  const optimized = await optimizeImage(
    file,
    config.profilePhotoMaxDimension || 720,
    config.profilePhotoQuality || 0.82
  );

  return {
    fileName: normalizedImageName(file.name || 'profile-photo', optimized.type),
    mimeType: optimized.type,
    base64Data: await blobToBase64(optimized)
  };
}

function normalizedImageName(originalName, mimeType) {
  const stem = originalName.replace(/\.[^.]+$/, '');
  const extension = mimeType === 'image/png' ? 'png' : 'jpg';
  return `${stem}.${extension}`;
}

function optimizeImage(file, maxDimension, quality) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const objectUrl = URL.createObjectURL(file);

    image.onload = () => {
      try {
        const scale = Math.min(
          1,
          maxDimension / Math.max(image.naturalWidth, image.naturalHeight)
        );
        const width = Math.round(image.naturalWidth * scale);
        const height = Math.round(image.naturalHeight * scale);
        const canvas = document.createElement('canvas');

        canvas.width = width;
        canvas.height = height;

        const context = canvas.getContext('2d', { alpha: false });
        context.drawImage(image, 0, 0, width, height);

        canvas.toBlob(
          (blob) => {
            URL.revokeObjectURL(objectUrl);
            if (!blob) {
              reject(new Error('Não foi possível otimizar a imagem.'));
              return;
            }
            resolve(blob);
          },
          'image/jpeg',
          quality
        );
      } catch (error) {
        URL.revokeObjectURL(objectUrl);
        reject(error);
      }
    };

    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('A imagem selecionada não pode ser lida.'));
    };

    image.src = objectUrl;
  });
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || '').split(',').pop());
    reader.onerror = () => reject(reader.error || new Error('Falha ao ler o ficheiro.'));
    reader.readAsDataURL(blob);
  });
}
