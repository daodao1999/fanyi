'use strict';

(function () {
  var DEFAULTS = {
    provider: 'bing',
    bingHost: 'cn.bing.com',
    targetLang: 'zh-CN',
    sourceLang: 'auto',
    displayMode: 'bilingual',
    concurrency: 3,
    batchSize: 12,
    minTextLength: 2,
    highlightTranslation: true,
    accentColor: '#2f6fed',
    autoTranslateAll: false,
    autoTranslateSites: [],
    excludedSites: [],
    googleEndpoint: 'https://translate.googleapis.com/translate_a/single',
    libreUrl: '',
    libreKey: ''
  };

  var els = {
    provider: document.getElementById('provider'),
    bingHost: document.getElementById('bingHost'),
    concurrency: document.getElementById('concurrency'),
    batchSize: document.getElementById('batchSize'),
    googleEndpoint: document.getElementById('googleEndpoint'),
    libreUrl: document.getElementById('libreUrl'),
    libreKey: document.getElementById('libreKey'),
    targetLang: document.getElementById('targetLang'),
    sourceLang: document.getElementById('sourceLang'),
    displayMode: document.getElementById('displayMode'),
    minTextLength: document.getElementById('minTextLength'),
    accentColor: document.getElementById('accentColor'),
    highlightTranslation: document.getElementById('highlightTranslation'),
    autoTranslateAll: document.getElementById('autoTranslateAll'),
    autoTranslateSites: document.getElementById('autoTranslateSites'),
    excludedSites: document.getElementById('excludedSites'),
    saveTop: document.getElementById('saveTop'),
    saveBtn: document.getElementById('saveBtn'),
    resetBtn: document.getElementById('resetBtn'),
    toast: document.getElementById('toast')
  };

  var toastTimer = null;

  function mergeSettings(saved) {
    var s = Object.assign({}, DEFAULTS);
    if (saved && typeof saved === 'object') {
      Object.keys(saved).forEach(function (k) {
        if (saved[k] !== undefined) s[k] = saved[k];
      });
    }
    return s;
  }

  function populateSelect(select, includeAuto) {
    select.innerHTML = '';
    FANYI_LANG.languages.forEach(function (l) {
      if (!includeAuto && l.code === 'auto') return;
      var opt = document.createElement('option');
      opt.value = l.code;
      opt.textContent = l.name;
      select.appendChild(opt);
    });
  }

  function setSelect(select, value) {
    if (!value) return;
    var exists = Array.prototype.some.call(select.options, function (o) { return o.value === value; });
    if (!exists) {
      var opt = document.createElement('option');
      opt.value = value;
      opt.textContent = value;
      select.appendChild(opt);
    }
    select.value = value;
  }

  function markMode(mode) {
    els.displayMode.querySelectorAll('button').forEach(function (b) {
      b.classList.toggle('active', b.dataset.mode === mode);
    });
  }

  function fillForm(s) {
    s = mergeSettings(s);
    setSelect(els.provider, s.provider);
    els.bingHost.value = s.bingHost || 'cn.bing.com';
    els.concurrency.value = s.concurrency;
    els.batchSize.value = s.batchSize;
    els.googleEndpoint.value = s.googleEndpoint || '';
    els.libreUrl.value = s.libreUrl || '';
    els.libreKey.value = s.libreKey || '';
    setSelect(els.targetLang, s.targetLang);
    setSelect(els.sourceLang, s.sourceLang);
    markMode(s.displayMode || 'bilingual');
    els.minTextLength.value = s.minTextLength;
    els.accentColor.value = /^#[0-9a-f]{6}$/i.test(s.accentColor || '') ? s.accentColor : '#2f6fed';
    els.highlightTranslation.checked = s.highlightTranslation !== false;
    els.autoTranslateAll.checked = s.autoTranslateAll === true;
    els.autoTranslateSites.value = (s.autoTranslateSites || []).join('\n');
    els.excludedSites.value = (s.excludedSites || []).join('\n');
  }

  function normalizeRule(line) {
    return String(line || '')
      .trim()
      .toLowerCase()
      .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
      .replace(/^www\./, '')
      .split('/')[0]
      .split('?')[0]
      .split('#')[0]
      .replace(/:\d+$/, '')
      .trim();
  }

  function parseLines(text) {
    var seen = {};
    var out = [];
    String(text || '').split(/\r?\n/).forEach(function (line) {
      var rule = normalizeRule(line);
      if (!rule) return;
      if (seen[rule]) return;
      seen[rule] = true;
      out.push(rule);
    });
    return out;
  }

  function clampInt(value, min, max, fallback) {
    var n = parseInt(value, 10);
    if (!isFinite(n)) n = fallback;
    return Math.max(min, Math.min(max, n));
  }

  function normalizeHostInput(value) {
    var host = String(value || '')
      .trim()
      .toLowerCase()
      .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
      .split('/')[0]
      .trim();
    return host || 'cn.bing.com';
  }

  function collectForm() {
    var accent = els.accentColor.value;
    if (!/^#[0-9a-f]{6}$/i.test(accent)) accent = DEFAULTS.accentColor;
    return {
      provider: els.provider.value,
      bingHost: normalizeHostInput(els.bingHost.value),
      concurrency: clampInt(els.concurrency.value, 1, 6, DEFAULTS.concurrency),
      batchSize: clampInt(els.batchSize.value, 1, 40, DEFAULTS.batchSize),
      googleEndpoint: els.googleEndpoint.value.trim() || DEFAULTS.googleEndpoint,
      libreUrl: els.libreUrl.value.trim(),
      libreKey: els.libreKey.value.trim(),
      targetLang: els.targetLang.value || DEFAULTS.targetLang,
      sourceLang: els.sourceLang.value || 'auto',
      displayMode: getMode(),
      minTextLength: clampInt(els.minTextLength.value, 1, 20, DEFAULTS.minTextLength),
      accentColor: accent,
      highlightTranslation: els.highlightTranslation.checked,
      autoTranslateAll: els.autoTranslateAll.checked,
      autoTranslateSites: parseLines(els.autoTranslateSites.value),
      excludedSites: parseLines(els.excludedSites.value)
    };
  }

  function getMode() {
    var active = els.displayMode.querySelector('button.active');
    return (active && active.dataset.mode) || 'bilingual';
  }

  function showToast(text, type) {
    els.toast.textContent = text;
    els.toast.className = 'toast' + (type === 'error' ? ' error' : '');
    els.toast.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      els.toast.classList.add('hidden');
    }, 2200);
  }

  async function save() {
    var settings = collectForm();
    try {
      await FANYI.storageSet('sync', { settings: settings });
      fillForm(settings);
      showToast('已保存');
    } catch (e) {
      showToast('保存失败：' + (e.message || e), 'error');
    }
  }

  async function reset() {
    if (!window.confirm('确定恢复默认设置吗？')) return;
    try {
      await FANYI.storageRemove('sync', 'settings');
      fillForm(DEFAULTS);
      showToast('已恢复默认设置');
    } catch (e) {
      showToast('操作失败：' + (e.message || e), 'error');
    }
  }

  async function load() {
    var res = await FANYI.storageGet('sync', 'settings').catch(function () { return null; });
    fillForm(res && res.settings);
  }

  els.displayMode.addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-mode]');
    if (!btn) return;
    markMode(btn.dataset.mode);
  });

  els.saveBtn.addEventListener('click', save);
  els.saveTop.addEventListener('click', save);
  els.resetBtn.addEventListener('click', reset);

  populateSelect(els.targetLang, false);
  populateSelect(els.sourceLang, true);
  load();
})();
