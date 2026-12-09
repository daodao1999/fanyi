'use strict';

(function () {
  var els = {
    targetLang: document.getElementById('targetLang'),
    provider: document.getElementById('provider'),
    displayMode: document.getElementById('displayMode'),
    translateBtn: document.getElementById('translateBtn'),
    restoreBtn: document.getElementById('restoreBtn'),
    progressWrap: document.getElementById('progressWrap'),
    progressBar: document.getElementById('progressBar'),
    statusText: document.getElementById('statusText'),
    notice: document.getElementById('notice'),
    autoSite: document.getElementById('autoSite'),
    openOptions: document.getElementById('openOptions')
  };

  var DEFAULTS = {
    provider: 'bing',
    targetLang: 'zh-CN',
    displayMode: 'bilingual',
    autoTranslateAll: false,
    autoTranslateSites: [],
    excludedSites: [],
    libreUrl: ''
  };

  var state = {
    tabId: null,
    tabUrl: '',
    host: '',
    supported: false,
    settings: Object.assign({}, DEFAULTS),
    status: null,
    poll: null,
    busy: false
  };

  var PROVIDER_NAMES = {
    bing: '必应',
    google: '谷歌',
    mymemory: 'MyMemory',
    libre: 'LibreTranslate',
    auto: '自动'
  };

  function providerName(key) {
    return PROVIDER_NAMES[key] || key;
  }

  function normalizeHost(h) {
    return String(h || '').toLowerCase().replace(/^www\./, '');
  }

  function hostMatches(host, rule) {
    host = normalizeHost(host);
    rule = normalizeHost(rule);
    if (!rule) return false;
    return host === rule || host.endsWith('.' + rule);
  }

  function siteListed(list, host) {
    if (!Array.isArray(list)) return false;
    for (var i = 0; i < list.length; i++) {
      if (hostMatches(host, list[i])) return true;
    }
    return false;
  }

  function isSupportedUrl(url) {
    if (!url) return false;
    return /^(https?|file):/i.test(url);
  }

  function setNotice(text, type) {
    if (!text) {
      els.notice.classList.add('hidden');
      els.notice.textContent = '';
      return;
    }
    els.notice.textContent = text;
    els.notice.className = 'notice' + (type === 'info' ? ' info' : '');
    els.notice.classList.remove('hidden');
  }

  function mergeSettings(saved) {
    var s = Object.assign({}, DEFAULTS);
    if (saved && typeof saved === 'object') {
      Object.keys(saved).forEach(function (k) {
        if (saved[k] !== undefined) s[k] = saved[k];
      });
    }
    return s;
  }

  async function loadSettings() {
    var res = await FANYI.storageGet('sync', 'settings').catch(function () { return null; });
    return mergeSettings(res && res.settings);
  }

  async function persist(patch) {
    var res = await FANYI.storageGet('sync', 'settings').catch(function () { return null; });
    var current = (res && res.settings) || {};
    var next = Object.assign({}, current, patch);
    await FANYI.storageSet('sync', { settings: next });
    state.settings = mergeSettings(next);
  }

  function populateLanguages() {
    var langs = FANYI_LANG.languages.filter(function (l) { return l.code !== 'auto'; });
    els.targetLang.innerHTML = '';
    langs.forEach(function (l) {
      var opt = document.createElement('option');
      opt.value = l.code;
      opt.textContent = l.name;
      els.targetLang.appendChild(opt);
    });
  }

  function markMode(mode) {
    var buttons = els.displayMode.querySelectorAll('button');
    buttons.forEach(function (b) {
      b.classList.toggle('active', b.dataset.mode === mode);
    });
  }

  function syncControls() {
    var s = state.settings || DEFAULTS;
    els.targetLang.value = s.targetLang || 'zh-CN';
    els.provider.value = s.provider || 'bing';
    markMode(s.displayMode || 'bilingual');

    var autoAll = s.autoTranslateAll === true;
    var listed = siteListed(s.autoTranslateSites, state.host);
    els.autoSite.checked = autoAll || listed;
    els.autoSite.disabled = autoAll;
    els.autoSite.closest('.switch-row').title = autoAll
      ? '已在设置中开启“所有网站自动翻译”'
      : '打开此网站时自动翻译';

    if (!state.supported) {
      els.translateBtn.disabled = true;
      els.restoreBtn.disabled = true;
      return;
    }

    if (s.provider === 'libre' && !(s.libreUrl || '').trim()) {
      setNotice('尚未配置 LibreTranslate 地址，请到设置中填写，或改用必应服务。', 'info');
    } else if (s.provider === 'google') {
      setNotice('谷歌翻译在部分地区可能无法访问，如失败可切换到必应。', 'info');
    } else {
      setNotice('');
    }
  }

  async function getActiveTab() {
    var tabs = await FANYI.tabsQuery({ active: true, currentWindow: true });
    return tabs && tabs[0];
  }

  async function sendToTab(message, allowInject) {
    if (state.tabId == null) throw new Error('没有可用的标签页');
    try {
      return await FANYI.tabSend(state.tabId, message);
    } catch (e) {
      if (!allowInject) throw e;
      await FANYI.executeScript({
        target: { tabId: state.tabId },
        files: ['lib/compat.js', 'lib/languages.js', 'content.js']
      });
      await FANYI.insertCSS({ target: { tabId: state.tabId }, files: ['content.css'] });
      return await FANYI.tabSend(state.tabId, message);
    }
  }

  function renderStatus() {
    var st = state.status;
    if (!st) {
      els.progressWrap.classList.add('hidden');
      return;
    }

    var total = Number(st.total) || 0;
    var done = Number(st.done) || 0;
    var active = !!st.active;
    var translating = !!st.translating;

    if (active && total > 0) {
      els.progressWrap.classList.remove('hidden');
      var pct = Math.min(100, Math.round((done / total) * 100));
      els.progressBar.style.width = pct + '%';

      var msg;
      if (translating) {
        msg = '正在翻译 ' + done + ' / ' + total + ' 段…';
      } else if (done >= total) {
        msg = '已翻译 ' + total + ' 段' + (st.provider ? ' · ' + providerName(st.provider) : '');
      } else if (done > 0) {
        msg = '已翻译 ' + done + ' / ' + total + ' 段';
      } else {
        msg = '准备翻译…';
      }
      els.statusText.classList.remove('error');
      els.statusText.textContent = msg;
    } else {
      els.progressWrap.classList.add('hidden');
      els.statusText.textContent = '';
    }

    if (st.error) {
      els.statusText.classList.add('error');
      els.statusText.textContent = '部分翻译失败：' + st.error;
      els.progressWrap.classList.remove('hidden');
    }

    if (translating) {
      els.translateBtn.disabled = true;
      els.translateBtn.textContent = '翻译中…';
    } else if (active) {
      els.translateBtn.disabled = false;
      els.translateBtn.textContent = '重新翻译';
    } else {
      els.translateBtn.disabled = !state.supported;
      els.translateBtn.textContent = '翻译此页';
    }

    els.restoreBtn.disabled = !active && !translating;
  }

  async function refreshStatus(allowInject) {
    if (!state.supported || state.tabId == null) return;
    try {
      var resp = await sendToTab({ type: 'fanyiGetStatus' }, allowInject === true);
      if (resp && resp.status) {
        state.status = resp.status;
        renderStatus();
      }
    } catch (e) {
      stopPolling();
    }
  }

  function startPolling() {
    if (state.poll) return;
    state.poll = setInterval(function () {
      refreshStatus(false);
    }, 650);
  }

  function stopPolling() {
    if (state.poll) {
      clearInterval(state.poll);
      state.poll = null;
    }
  }

  async function translate() {
    if (!state.supported || state.busy) return;
    state.busy = true;
    els.translateBtn.disabled = true;
    els.translateBtn.textContent = '翻译中…';
    els.progressWrap.classList.remove('hidden');
    els.statusText.classList.remove('error');
    els.statusText.textContent = '准备翻译…';
    els.progressBar.style.width = '0%';
    setNotice('');

    try {
      await persist({
        targetLang: els.targetLang.value,
        provider: els.provider.value,
        displayMode: state.settings.displayMode
      });
      await sendToTab({ type: 'fanyiTranslatePage' }, true);
      startPolling();
      setTimeout(function () { refreshStatus(false); }, 120);
    } catch (e) {
      els.statusText.classList.add('error');
      els.statusText.textContent = '无法在当前页面运行：' + (e.message || e);
      els.progressWrap.classList.add('hidden');
      els.translateBtn.disabled = !state.supported;
      els.translateBtn.textContent = '翻译此页';
    } finally {
      state.busy = false;
    }
  }

  async function restore() {
    if (state.tabId == null) return;
    try {
      await sendToTab({ type: 'fanyiRestore' }, false);
      if (state.status) {
        state.status.active = false;
        state.status.translating = false;
        state.status.total = 0;
        state.status.done = 0;
        state.status.error = '';
      }
      renderStatus();
    } catch (e) {
      setNotice('还原失败：' + (e.message || e));
    }
  }

  async function changeSetting(patch) {
    await persist(patch);
    syncControls();
    if (state.status && (state.status.active || state.status.translating) && !state.busy) {
      try {
        await sendToTab({ type: 'fanyiRetranslate' }, false);
        startPolling();
      } catch (e) {}
    }
  }

  function onModeClick(mode) {
    if (!mode || state.settings.displayMode === mode) return;
    state.settings.displayMode = mode;
    markMode(mode);
    changeSetting({ displayMode: mode });
  }

  async function toggleAutoSite() {
    var current = state.settings.autoTranslateSites || [];
    var host = normalizeHost(state.host);
    if (!host) return;
    var checked = els.autoSite.checked;
    var next = current.filter(function (h) { return !hostMatches(host, h); });
    if (checked) next.push(host);
    state.settings.autoTranslateSites = next;
    await persist({ autoTranslateSites: next });
    syncControls();

    if (checked && state.supported) {
      try {
        await sendToTab({ type: 'fanyiTranslatePage' }, true);
        startPolling();
        setTimeout(function () { refreshStatus(false); }, 120);
      } catch (e) {}
    }
  }

  async function init() {
    populateLanguages();
    state.settings = await loadSettings();

    try {
      var tab = await getActiveTab();
      if (tab) {
        state.tabId = tab.id;
        state.tabUrl = tab.url || '';
        state.supported = isSupportedUrl(state.tabUrl);
        try { state.host = normalizeHost(new URL(state.tabUrl).hostname); } catch (e) { state.host = ''; }
      }
    } catch (e) {}

    if (!state.supported) {
      setNotice('当前页面无法翻译（仅支持普通网页）。', 'info');
    }

    syncControls();
    renderStatus();

    if (state.supported) {
      await refreshStatus(true);
      startPolling();
    }
  }

  // ---------------- 事件 ----------------
  els.translateBtn.addEventListener('click', translate);
  els.restoreBtn.addEventListener('click', restore);
  els.openOptions.addEventListener('click', function () { FANYI.openOptions(); });

  els.displayMode.addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-mode]');
    if (btn) onModeClick(btn.dataset.mode);
  });

  els.targetLang.addEventListener('change', function () {
    changeSetting({ targetLang: els.targetLang.value });
  });

  els.provider.addEventListener('change', function () {
    changeSetting({ provider: els.provider.value });
  });

  els.autoSite.addEventListener('change', toggleAutoSite);

  window.addEventListener('pagehide', stopPolling);
  window.addEventListener('unload', stopPolling);

  init().catch(function () {});
})();
