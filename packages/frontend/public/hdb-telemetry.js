(function () {
  'use strict';
  const config = document.getElementById('hdb-telemetry-client') || document.currentScript;
  const project = config && config.dataset.project;
  const version = config && config.dataset.version;
  const endpointMeta = document.querySelector('meta[name="hdb-telemetry-endpoint"]');
  const raw = endpointMeta ? endpointMeta.content.trim() : '';
  const originMeta = document.querySelector('meta[name="hdb-telemetry-origin"]');
  const allowedOrigin = originMeta ? originMeta.content.trim() : '';
  const loopback = (hostname) => ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
  function validatedEndpoint(value) {
    if (!value) return null;
    try {
      const url = new URL(value);
      if (url.pathname !== '/v1/events' || url.search || url.hash || url.username || url.password) return null;
      const isTest = loopback(location.hostname) && loopback(url.hostname) &&
        ['http:', 'https:'].includes(location.protocol) && ['http:', 'https:'].includes(url.protocol);
      // Do not POST from unverified, copied, file://, or Google Apps Script origins.
      const site = allowedOrigin ? new URL(allowedOrigin) : null;
      const isProduction = url.protocol === 'https:' && !loopback(url.hostname) &&
        site && site.protocol === 'https:' && !loopback(site.hostname) &&
        site.origin === allowedOrigin && location.origin === allowedOrigin;
      return isTest || isProduction ? url.href : null;
    } catch { return null; }
  }
  const endpoint = validatedEndpoint(raw);
  if (!project || !/^[a-z0-9-]+$/.test(project) || !version ||
      !/^\d+(?:\.\d+)*(?:-[a-zA-Z0-9.-]+)?$/.test(version) || version.length > 40) return;
  const key = 'hdb-telemetry-consent-v1:' + project;
  const rateKey = 'hdb-telemetry-rate-v1:' + project;
  const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const supports = !!(endpoint && globalThis.crypto && typeof crypto.randomUUID === 'function' &&
    typeof fetch === 'function' && typeof AbortController === 'function');
  function preference() {
    if (!supports) return null;
    try {
      const record = JSON.parse(localStorage.getItem(key) || 'null');
      if (!record || record.endpoint !== endpoint || record.origin !== location.origin) return null;
      if (record.allowed === false && !Object.prototype.hasOwnProperty.call(record,'id')) return record;
      if (record.allowed === true && typeof record.id === 'string' && uuidV4.test(record.id)) return record;
      return null;
    } catch { return null; }
  }
  function consent() {
    const record = preference();
    return record && record.allowed === true ? record : null;
  }
  let suppress = false, currentId = null, heartbeat = null, inFlight = null, banner = null;
  let bannerStatus = null;
  const minInterval = {startup:3600000, heartbeat:21600000, error:600000};
  function claimRateSlot(record, event) {
    // Shared localStorage guard is best-effort across tabs, not an identifier sent to the server.
    // Separate key cannot restore a revoked consent even if writes race.
    try {
      const now = Date.now();
      let rate;
      try { rate = JSON.parse(localStorage.getItem(rateKey) || 'null'); } catch {}
      if (!rate || rate.id !== record.id) rate={id:record.id};
      const last = rate[event];
      if (typeof last === 'number' && now-last < minInterval[event]) return false;
      rate[event] = now;
      localStorage.setItem(rateKey,JSON.stringify(rate));
      const latest=activeConsent();
      if (!latest || latest.id !== record.id) return false;
      return true;
    } catch { return false; }
  }
  function activeConsent() { return suppress ? null : consent(); }
  function stop() {
    currentId = null;
    if (heartbeat !== null) clearInterval(heartbeat);
    heartbeat = null;
    if (inFlight) { const pending=inFlight; inFlight=null; pending.abort(); }
  }
  function send(event, code) {
    const record = activeConsent();
    if (!record || record.id !== currentId || inFlight || document.visibilityState === 'hidden') return;
    if (!['startup','heartbeat','error'].includes(event)) return;
    const payload={ project, version, install_id:record.id, event, consent:true, os:'web' };
    if (event === 'error') {
      if (code !== 'UNHANDLED_EXCEPTION') return;
      payload.error_code = code;
    }
    if (!claimRateSlot(record,event)) return;
    const controller = new AbortController();
    inFlight = controller;
    const timeout = setTimeout(() => controller.abort(), 4000);
    // No headers with identity, no credentials, no referrer, no full errors, no retry queue.
    try {
      Promise.resolve(fetch(endpoint, {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload),
        credentials:'omit', referrerPolicy:'no-referrer', cache:'no-store',
        redirect:'error', mode:'cors', signal:controller.signal
      })).catch(() => {}).finally(() => {
        clearTimeout(timeout);
        if (inFlight === controller) inFlight = null;
      });
    } catch {
      clearTimeout(timeout);
      if (inFlight === controller) inFlight = null;
    }
  }
  function updateControls() {
    const record = activeConsent();
    for (const control of document.querySelectorAll('[data-hdb-telemetry-toggle]')) {
      control.checked = !!record;
      control.setAttribute('aria-checked', String(control.checked));
      control.disabled = !supports && !record;
    }
  }
  function sync() {
    const record = activeConsent();
    if (!record) { stop(); updateControls(); updateBanner(); return; }
    if (record.id !== currentId) {
      stop();
      currentId = record.id;
      send('startup');
      heartbeat = setInterval(() => send('heartbeat'), 21600000);
    }
    updateControls();
    updateBanner();
  }
  function choose(enabled) {
    if (!supports) { updateControls(); updateBanner(); return; }
    if (!enabled) {
      suppress = true;
      stop();
      // Persist a decline without an installation ID, so a refusal is never repeatedly prompted.
      try { localStorage.setItem(key, JSON.stringify({allowed:false, endpoint, origin:location.origin})); }
      catch { try { localStorage.removeItem(key); } catch {} }
      try { localStorage.removeItem(rateKey); } catch {}
      updateControls();
      updateBanner();
      return;
    }
    try {
      const id = crypto.randomUUID();
      if (!uuidV4.test(id)) throw new Error('uuid');
      localStorage.setItem(key, JSON.stringify({allowed:true, endpoint, origin:location.origin, id}));
      suppress = false;
    } catch {
      suppress = true;
      stop();
      updateControls();
      if (bannerStatus) {
        const en=(document.documentElement.lang || '').toLowerCase().startsWith('en');
        bannerStatus.textContent=en?'Could not save your choice. Diagnostics remain off.':'Не удалось сохранить выбор. Диагностика отключена.';
      }
      return;
    }
    sync();
  }
  // First-visit notice does not block the site, no choice is preselected and both buttons are equal.
  function updateBanner() {
    if (!supports || suppress || preference()) {
      if (banner) { banner.remove(); banner=null; bannerStatus=null; }
      return;
    }
    if (banner || !document.body) return;
    const en=(document.documentElement.lang || '').toLowerCase().startsWith('en');
    const box=document.createElement('section');
    box.setAttribute('data-hdb-telemetry-notice','');
    box.setAttribute('role','region');
    box.setAttribute('aria-label',en?'Optional diagnostics':'Добровольная диагностика');
    box.className='hdb-diag hdb-diag-notice';
    const title=document.createElement('strong');
    title.textContent=en?'Help improve the project?':'Помочь улучшить проект?';
    title.className='hdb-diag-title';
    const p=document.createElement('p');
    p.className='hdb-diag-copy';
    p.textContent=en ? 'Optional diagnostics send project and version, a random browser-install ID, launch/activity and a fixed error category. The network IP is used separately only to prevent misuse. No account data, content, full error text, device fingerprints or URLs. After allowing, activity is sent automatically at most every six hours. Change your choice anytime in Diagnostics.' : 'Добровольная диагностика отправляет проект, версию, случайный ID установки, запуск/активность и фиксированную категорию ошибки. Сетевой IP используется отдельно только для защиты от злоупотреблений. Учётные данные, содержимое, тексты ошибок, отпечатки устройства и URL не отправляются. После согласия активность отправляется автоматически не чаще раза в шесть часов. Выбор можно изменить в разделе «Диагностика».';
    const row=document.createElement('div');
    row.className='hdb-diag-actions';
    const allow=document.createElement('button');
    allow.type='button';
    allow.setAttribute('data-hdb-telemetry-allow','');
    allow.textContent=en?'Allow diagnostics':'Разрешить диагностику';
    allow.className='hdb-diag-action';
    allow.addEventListener('click',evt=>{if(evt.isTrusted)choose(true);});
    const deny=document.createElement('button');
    deny.type='button';
    deny.setAttribute('data-hdb-telemetry-deny','');
    deny.textContent=en?'No, thanks':'Нет, спасибо';
    deny.className='hdb-diag-action';
    deny.addEventListener('click',evt=>{if(evt.isTrusted)choose(false);});
    const status=document.createElement('p');
    status.setAttribute('role','status');
    status.className='hdb-diag-status';
    row.append(allow,deny);
    box.append(title,p,row,status);
    bannerStatus=status;
    banner=box;
    document.body.append(box);
  }
  function mount(node) {
    if (node.dataset.hdbTelemetryMounted === '1') return;
    node.dataset.hdbTelemetryMounted = '1';
    const en = (document.documentElement.lang || '').toLowerCase().startsWith('en');
    const details=document.createElement('details');
    details.className='hdb-diag hdb-diag-prefs';
    const title=document.createElement('summary');
    title.textContent=en?'Optional diagnostics':'Диагностика (необязательно)';
    title.className='hdb-diag-summary';
    const p=document.createElement('p');
    p.className='hdb-diag-copy';
    p.textContent=en ? 'Optional diagnostics send project and version, random browser-install ID, launch/heartbeat and a fixed error category. The server uses network IP only to prevent misuse, separately from statistics. No account data, content, full errors, device fingerprints or URLs. Heartbeat at most every six hours per installation. Opt out here at any time.' : 'Добровольная диагностика отправляет проект, версию, случайный ID установки в браузере, запуск/активность и фиксированную категорию ошибки. Сервер использует сетевой IP только для защиты от злоупотреблений, отдельно от статистики. Учётные данные, содержимое, тексты ошибок, отпечатки устройства и URL не отправляются. Активность отправляется не чаще раза в шесть часов на установку. Отключить отправку можно здесь в любой момент.';
    const label=document.createElement('label');
    label.className='hdb-diag-choice';
    const input=document.createElement('input');
    input.type='checkbox';
    input.setAttribute('role','switch');
    input.setAttribute('aria-checked','false');
    input.setAttribute('data-hdb-telemetry-toggle','');
    input.className='hdb-diag-check';
    input.addEventListener('change', (evt) => {
      if (evt.isTrusted) choose(input.checked); else updateControls();
    });
    const text=document.createElement('span');
    text.className='hdb-diag-choice-copy';
    text.textContent=en?'I agree to send diagnostics':'Согласен отправлять диагностику';
    const switchBox=document.createElement('span');
    switchBox.className='hdb-diag-switch';
    const switchTrack=document.createElement('span');
    switchTrack.className='hdb-diag-switch-ui';
    switchTrack.setAttribute('aria-hidden','true');
    switchBox.append(input,switchTrack);
    label.append(text,switchBox);
    details.append(title,p,label);
    if (!supports) {
      const note=document.createElement('p');
      note.className='hdb-diag-note';
      note.textContent=en?'Diagnostics server is not configured or available for this origin. Nothing is sent.':'Сервер диагностики не настроен или недоступен для этого адреса. Данные не отправляются.';
      details.append(note);
    }
    node.append(details);
  }
  function mountNew(root) {
    if (!root || root.nodeType !== 1) return;
    if (root.matches('[data-hdb-telemetry]')) mount(root);
    for (const node of root.querySelectorAll('[data-hdb-telemetry]')) mount(node);
  }
  for (const node of document.querySelectorAll('[data-hdb-telemetry]')) mount(node);
  if (typeof MutationObserver === 'function' && document.body) {
    new MutationObserver((mutations) => {
      let hasNew = false;
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (node.nodeType === 1 && (node.matches('[data-hdb-telemetry]') || node.querySelector('[data-hdb-telemetry]'))) {
            mountNew(node); hasNew = true;
          }
        }
      }
      if (hasNew) updateControls();
    }).observe(document.body,{childList:true,subtree:true});
  }
  addEventListener('storage', (event) => {
    if (event.key === key || event.key === null) { suppress=false; sync(); }
  });
  // Category only. Never copy exception objects, error messages, filenames, URLs, stack or rejection reasons.
  addEventListener('error', () => send('error','UNHANDLED_EXCEPTION'));
  addEventListener('unhandledrejection', () => send('error','UNHANDLED_EXCEPTION'));
  addEventListener('pagehide', stop);
  addEventListener('pageshow', () => sync());
  sync();
})();
