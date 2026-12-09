/* 内容脚本：采集文本、请求翻译、双语渲染、划词面板 */
(function () {
  'use strict';

  if (window.__FANYI_CONTENT__) return;
  window.__FANYI_CONTENT__ = true;

  var ext = FANYI.ext;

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

  var state = {
    settings: null,
    active: false,
    translating: false,
    observer: null,
    scanTimer: null,
    rescanQueued: false,
    units: new Map(),
    seq: 0,
    stats: { total: 0, done: 0 },
    lastError: '',
    providerUsed: '',
    panel: null,
    toastNode: null,
    toastTimer: null
  };

  // ---------------------------------------------------------------- 设置
  function getSettings() {
    return FANYI.storageGet('sync', 'settings').then(function (res) {
      var saved = (res && res.settings) || {};
      var s = {};
      Object.keys(DEFAULTS).forEach(function (k) { s[k] = DEFAULTS[k]; });
      Object.keys(saved).forEach(function (k) {
        if (saved[k] !== undefined) s[k] = saved[k];
      });
      return s;
    }).catch(function () {
      return Object.assign({}, DEFAULTS);
    });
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

  function isExcluded(settings, host) {
    return siteListed(settings.excludedSites, host);
  }

  function applyTheme(settings) {
    try {
      document.documentElement.style.setProperty('--fanyi-accent', settings.accentColor || '#2f6fed');
    } catch (e) {}
  }

  // ---------------------------------------------------------------- 工具
  var SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA', 'INPUT', 'SELECT',
    'OPTION', 'OPTGROUP', 'CODE', 'PRE', 'KBD', 'SAMP', 'VAR', 'SVG', 'CANVAS',
    'IFRAME', 'FRAME', 'FRAMESET', 'VIDEO', 'AUDIO', 'IMG', 'PICTURE', 'BR',
    'HR', 'META', 'LINK', 'TITLE', 'HEAD', 'OBJECT', 'EMBED', 'MAP', 'AREA',
    'TRACK', 'SOURCE', 'PROGRESS', 'METER', 'SCRIPT', 'MATH'
  ]);

  function shouldSkip(el) {
    if (!el || el.nodeType !== 1) return true;
    if (SKIP_TAGS.has(el.tagName)) return true;
    if (el === document.body || el === document.documentElement) return true;
    if (el.isContentEditable) return true;
    if (el.getAttribute('aria-hidden') === 'true') return true;
    try {
      if (el.closest('.fanyi-block, .fanyi-original, [data-fanyi-unit], [translate="no"], .notranslate')) return true;
    } catch (e) {}
    return false;
  }

  var BLOCK_DISPLAYS = new Set([
    'block', 'flow-root', 'list-item', 'table', 'table-row', 'table-cell',
    'table-caption', 'table-row-group', 'table-header-group', 'table-footer-group',
    'flex', 'grid', 'ruby'
  ]);

  function isBlockDisplay(el) {
    try {
      var d = getComputedStyle(el).display;
      return BLOCK_DISPLAYS.has(d) || d.indexOf('flex') === 0 || d.indexOf('grid') === 0;
    } catch (e) {
      return false;
    }
  }

  function isVisible(el) {
    try {
      var cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return false;
      if (parseFloat(cs.opacity) === 0) return false;
      if (el.getClientRects().length === 0) return false;
      return true;
    } catch (e) {
      return false;
    }
  }

  function normalizeText(t) {
    return String(t || '').replace(/\u00a0/g, ' ').replace(/[ \t\r\n]+/g, ' ').trim();
  }

  function meaningful(text, minLen) {
    if (!text) return false;
    if (text.length < Math.max(1, minLen || 1)) return false;
    if (!/\p{L}/u.test(text)) return false;
    if (/^(https?:\/\/|www\.)\S+$/i.test(text)) return false;
    if (/^[\w.+-]+@[\w.-]+\.\w+$/.test(text)) return false;
    return true;
  }

  function getText(el) {
    var t;
    try { t = el.innerText; } catch (e) { t = el.textContent; }
    return normalizeText(t);
  }

  function isUnit(el, settings) {
    if (shouldSkip(el)) return false;
    if (!isBlockDisplay(el)) return false;
    if (!isVisible(el)) return false;

    var text = getText(el);
    if (!meaningful(text, settings.minTextLength)) return false;

    // 容器元素：子级中存在“有内容的块级元素”时，交给子元素翻译
    var children = el.children;
    for (var i = 0; i < children.length; i++) {
      var c = children[i];
      if (c.nodeType !== 1) continue;
      if (isBlockDisplay(c)) {
        var ct = '';
        try { ct = c.innerText || c.textContent || ''; } catch (e) { ct = ''; }
        if (normalizeText(ct)) return false;
      }
    }
    return true;
  }

  function collectUnits(root, out, limit) {
    out = out || [];
    limit = limit || 4000;
    var stack = [];

    // body / html 本身要被跳过，但必须继续遍历其子节点
    if (root === document.body || root === document.documentElement) {
      for (var r = root.children.length - 1; r >= 0; r--) stack.push(root.children[r]);
    } else {
      stack.push(root);
    }

    while (stack.length && out.length < limit) {
      var el = stack.pop();
      if (!el || el.nodeType !== 1) continue;
      if (shouldSkip(el)) continue;
      if (isUnit(el, state.settings || DEFAULTS)) {
        out.push(el);
        continue;
      }
      for (var i = el.children.length - 1; i >= 0; i--) stack.push(el.children[i]);
    }
    return out;
  }

  // ---------------------------------------------------------------- 渲染
  function createTranslationNode(text, settings) {
    var node = document.createElement('span');
    node.className = 'fanyi-block' + (settings.highlightTranslation === false ? ' fanyi-plain' : '');
    node.setAttribute('dir', 'auto');
    node.setAttribute('translate', 'no');
    node.setAttribute('lang', settings.targetLang || 'zh-CN');
    node.textContent = text;
    return node;
  }

  function cleanupUnit(unit) {
    var el = unit.el;
    try {
      if (unit.node && unit.node.parentNode) unit.node.parentNode.removeChild(unit.node);
      if (unit.wrapper) {
        var w = unit.wrapper;
        if (w.parentNode) {
          while (w.firstChild) w.parentNode.insertBefore(w.firstChild, w);
          w.parentNode.removeChild(w);
        }
      }
      if (el) {
        delete el.dataset.fanyiUnit;
        el.classList.remove('fanyi-replaced');
        el.classList.remove('fanyi-skip');
      }
    } catch (e) {}
    unit.node = null;
    unit.wrapper = null;
  }

  function applyTranslation(el, sourceText, result, settings) {
    if (!el || el.dataset.fanyiUnit) return;

    // 容器里已经有翻译过的子元素时，不再把容器整体翻译一次，避免重复
    if (el.querySelector('[data-fanyi-unit]')) return;

    if (!result || result.same || !result.text || !result.text.trim()) {
      el.dataset.fanyiUnit = 'skip';
      try { el.classList.add('fanyi-skip'); } catch (e) {}
      return;
    }

    var text = result.text.trim();
    if (text === sourceText) {
      el.dataset.fanyiUnit = 'skip';
      return;
    }

    var id = 'u' + (++state.seq);
    var unit = { id: id, el: el, source: sourceText, node: null, wrapper: null };

    try {
      var node = createTranslationNode(text, settings);

      if (settings.displayMode === 'replace') {
        var wrapper = document.createElement('span');
        wrapper.className = 'fanyi-original';
        wrapper.setAttribute('translate', 'no');
        while (el.firstChild) wrapper.appendChild(el.firstChild);
        el.appendChild(wrapper);
        el.appendChild(node);
        el.classList.add('fanyi-replaced');
        unit.wrapper = wrapper;
      } else {
        el.appendChild(node);
      }

      unit.node = node;
      el.dataset.fanyiUnit = id;
      state.units.set(id, unit);
    } catch (e) {
      cleanupUnit(unit);
    }
  }

  function validateUnits() {
    state.units.forEach(function (unit, id) {
      if (!unit.el || !unit.el.isConnected) {
        state.units.delete(id);
        return;
      }
      if (unit.node && !unit.node.isConnected) {
        cleanupUnit(unit);
        state.units.delete(id);
      }
    });
  }

  function collectSubjects(settings) {
    validateUnits();
    var els = collectUnits(document.body, [], 5000);
    var subjects = [];
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (el.dataset.fanyiUnit) continue;
      var text = getText(el);
      if (!meaningful(text, settings.minTextLength)) continue;
      subjects.push({ el: el, text: text });
    }
    return subjects;
  }

  function chunkTexts(texts, size) {
    size = Math.max(1, Number(size) || 12);
    var chunks = [];
    for (var i = 0; i < texts.length; i += size) chunks.push(texts.slice(i, i + size));
    return chunks;
  }

  async function runSubjects(subjects, settings) {
    if (!subjects.length) return;
    if (state.translating) return;

    state.translating = true;
    state.stats.total += subjects.length;

    var byText = new Map();
    subjects.forEach(function (s) {
      var arr = byText.get(s.text);
      if (!arr) { arr = []; byText.set(s.text, arr); }
      arr.push(s.el);
    });

    var texts = Array.from(byText.keys());
    var chunks = chunkTexts(texts, settings.batchSize);

    try {
      for (var ci = 0; ci < chunks.length; ci++) {
        if (!state.active) break;
        var chunk = chunks[ci];
        try {
          var resp = await FANYI.sendMessage({
            type: 'fanyiTranslateBatch',
            texts: chunk,
            options: {
              provider: settings.provider,
              target: settings.targetLang,
              source: settings.sourceLang
            }
          });
          if (!resp || !resp.ok) throw new Error((resp && resp.error) || '翻译请求失败');

          var results = resp.results || [];
          for (var k = 0; k < chunk.length; k++) {
            var text = chunk[k];
            var res = results[k] || { text: '', same: true };
            if (res.error) {
              state.lastError = res.error;
              continue;
            }
            if (res.provider) state.providerUsed = res.provider;
            var list = byText.get(text) || [];
            for (var j = 0; j < list.length; j++) {
              applyTranslation(list[j], text, res, settings);
              state.stats.done++;
            }
          }
        } catch (e) {
          state.lastError = (e && e.message) || String(e);
          // 该批次失败，不计入完成数；用户可重试
        }
      }
    } finally {
      state.translating = false;
      if (state.rescanQueued) {
        state.rescanQueued = false;
        scheduleScan();
      }
    }
  }

  async function translatePage(opts) {
    opts = opts || {};
    if (state.translating) return;
    var settings = await getSettings();
    state.settings = settings;

    var host = location.hostname;
    if (isExcluded(settings, host)) {
      showToast('该网站已在“排除列表”中', 'warn');
      return;
    }

    if (state.active || document.querySelector('.fanyi-block')) {
      resetPage({ silent: true });
    }

    state.active = true;
    state.lastError = '';
    state.providerUsed = '';
    state.stats = { total: 0, done: 0 };
    state.rescanQueued = false;
    applyTheme(settings);
    startObserver();

    var subjects = collectSubjects(settings);
    if (!subjects.length) {
      showToast('未找到可翻译的文本');
      return;
    }

    await runSubjects(subjects, settings);

    if (state.lastError) {
      showToast('部分内容翻译失败：' + state.lastError, 'error');
    }
    if (opts.silent !== true) {
      // 无需提示成功，进度条已足够
    }
  }

  async function scanNew() {
    if (!state.active) return;
    if (state.translating) {
      state.rescanQueued = true;
      return;
    }
    var settings = state.settings || await getSettings();
    state.settings = settings;
    var subjects = collectSubjects(settings);
    if (!subjects.length) return;
    await runSubjects(subjects, settings);
    if (state.lastError) showToast('部分内容翻译失败：' + state.lastError, 'error');
  }

  function scheduleScan() {
    if (state.scanTimer) clearTimeout(state.scanTimer);
    state.scanTimer = setTimeout(function () {
      state.scanTimer = null;
      scanNew().catch(function () {});
    }, 700);
  }

  function startObserver() {
    if (state.observer) return;
    var target = document.body || document.documentElement;
    if (!target) return;

    state.observer = new MutationObserver(function (mutations) {
      if (!state.active) return;
      var relevant = false;
      outer:
      for (var i = 0; i < mutations.length; i++) {
        var m = mutations[i];
        if (m.type !== 'childList') continue;
        for (var j = 0; j < m.addedNodes.length; j++) {
          var n = m.addedNodes[j];
          if (n.nodeType !== 1) continue;
          if (n.classList && (n.classList.contains('fanyi-block') || n.classList.contains('fanyi-original'))) continue;
          relevant = true;
          break outer;
        }
      }
      if (relevant) scheduleScan();
    });

    state.observer.observe(target, { childList: true, subtree: true });
  }

  // ---------------------------------------------------------------- 还原
  function resetPage(opts) {
    opts = opts || {};
    state.active = false;
    state.translating = false;
    state.stats = { total: 0, done: 0 };
    state.lastError = '';
    state.providerUsed = '';

    if (state.observer) {
      state.observer.disconnect();
      state.observer = null;
    }
    if (state.scanTimer) {
      clearTimeout(state.scanTimer);
      state.scanTimer = null;
    }

    state.units.forEach(function (unit) { cleanupUnit(unit); });
    state.units.clear();

    // 清理页面中残留的节点
    try {
      document.querySelectorAll('.fanyi-block').forEach(function (n) { n.remove(); });
      document.querySelectorAll('.fanyi-original').forEach(function (w) {
        var p = w.parentNode;
        if (!p) return;
        while (w.firstChild) p.insertBefore(w.firstChild, w);
        p.removeChild(w);
      });
      document.querySelectorAll('[data-fanyi-unit]').forEach(function (el) {
        delete el.dataset.fanyiUnit;
        el.classList.remove('fanyi-replaced');
        el.classList.remove('fanyi-skip');
      });
    } catch (e) {}

    closePanel();
    if (!opts.silent) showToast('已还原为原文', 'ok');
  }

  function getStatus() {
    var s = state.settings || DEFAULTS;
    return {
      active: state.active,
      translating: state.translating,
      total: state.stats.total,
      done: state.stats.done,
      error: state.lastError,
      provider: state.providerUsed,
      displayMode: s.displayMode,
      targetLang: s.targetLang
    };
  }

  // ---------------------------------------------------------------- 划词面板 / 提示
  function attachStyles(shadow, css) {
    try {
      if ('adoptedStyleSheets' in shadow && typeof CSSStyleSheet === 'function') {
        var sheet = new CSSStyleSheet();
        sheet.replaceSync(css);
        shadow.adoptedStyleSheets = [sheet];
        return;
      }
    } catch (e) {}
    var style = document.createElement('style');
    style.textContent = css;
    shadow.appendChild(style);
  }

  function getSelectionRect() {
    try {
      var sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        var r = sel.getRangeAt(0).getBoundingClientRect();
        if (r && (r.width || r.height)) return r;
      }
    } catch (e) {}
    return null;
  }

  function closePanel() {
    if (state.panel && state.panel.host && state.panel.host.parentNode) {
      state.panel.host.parentNode.removeChild(state.panel.host);
    }
    if (state.panel && state.panel.cleanup) state.panel.cleanup();
    state.panel = null;
  }

  function showPanel(originalText) {
    closePanel();

    var host = document.createElement('div');
    host.setAttribute('data-fanyi-ui', 'selection');
    host.style.position = 'fixed';
    host.style.zIndex = '2147483647';
    host.style.left = '0px';
    host.style.top = '0px';

    var shadow = host.attachShadow({ mode: 'open' });
    attachStyles(shadow, [
      ':host{all:initial}',
      '*{box-sizing:border-box;margin:0;padding:0}',
      '.wrap{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;',
      'width:min(390px,calc(100vw - 24px));background:#ffffff;color:#1f2937;border:1px solid rgba(0,0,0,.12);',
      'border-radius:12px;box-shadow:0 12px 40px rgba(0,0,0,.22);overflow:hidden;font-size:14px;line-height:1.6}',
      '.head{display:flex;align-items:center;justify-content:space-between;padding:9px 12px;border-bottom:1px solid rgba(0,0,0,.07);',
      'background:rgba(47,111,237,.06)}',
      '.title{font-size:12px;font-weight:600;letter-spacing:.04em;color:#2f6fed;text-transform:uppercase}',
      '.close{border:0;background:transparent;color:#6b7280;font-size:16px;cursor:pointer;line-height:1;padding:4px 6px;border-radius:6px}',
      '.close:hover{background:rgba(0,0,0,.06)}',
      '.orig{padding:10px 12px 6px;font-size:13px;color:#6b7280;max-height:88px;overflow:auto;white-space:pre-wrap}',
      '.divider{height:1px;background:rgba(0,0,0,.07);margin:2px 12px 0}',
      '.trans{padding:8px 12px 12px;font-size:15px;color:#111827;white-space:pre-wrap;word-break:break-word;max-height:240px;overflow:auto}',
      '.trans.error{color:#b91c1c}',
      '.foot{display:flex;align-items:center;justify-content:space-between;padding:8px 12px;border-top:1px solid rgba(0,0,0,.07);',
      'background:rgba(0,0,0,.02)}',
      '.copy{border:1px solid rgba(47,111,237,.35);background:rgba(47,111,237,.08);color:#2f6fed;font-size:12px;',
      'padding:5px 10px;border-radius:7px;cursor:pointer}',
      '.copy:hover{background:rgba(47,111,237,.14)}',
      '.hint{font-size:11px;color:#9ca3af}',
      '@media (prefers-color-scheme: dark){',
      '.wrap{background:#1b202b;color:#e5e7eb;border-color:rgba(255,255,255,.14);box-shadow:0 12px 40px rgba(0,0,0,.55)}',
      '.head{background:rgba(96,146,255,.12);border-bottom-color:rgba(255,255,255,.08)}',
      '.orig{color:#9ca3af}',
      '.divider{background:rgba(255,255,255,.09)}',
      '.trans{color:#f3f4f6}',
      '.foot{background:rgba(255,255,255,.03);border-top-color:rgba(255,255,255,.08)}',
      '.copy{color:#93b4ff;border-color:rgba(147,180,255,.4);background:rgba(96,146,255,.15)}',
      '}'
    ].join(''));

    var wrap = document.createElement('div');
    wrap.className = 'wrap';

    var head = document.createElement('div');
    head.className = 'head';
    var title = document.createElement('span');
    title.className = 'title';
    title.textContent = '翻译';
    var closeBtn = document.createElement('button');
    closeBtn.className = 'close';
    closeBtn.type = 'button';
    closeBtn.textContent = '\u2715';
    closeBtn.title = '关闭';
    head.appendChild(title);
    head.appendChild(closeBtn);

    var orig = document.createElement('div');
    orig.className = 'orig';
    orig.textContent = originalText;

    var divider = document.createElement('div');
    divider.className = 'divider';

    var trans = document.createElement('div');
    trans.className = 'trans';
    trans.textContent = '翻译中…';

    var foot = document.createElement('div');
    foot.className = 'foot';
    var copyBtn = document.createElement('button');
    copyBtn.className = 'copy';
    copyBtn.type = 'button';
    copyBtn.textContent = '复制译文';
    var hint = document.createElement('span');
    hint.className = 'hint';
    hint.textContent = 'Esc 关闭';
    foot.appendChild(copyBtn);
    foot.appendChild(hint);

    wrap.appendChild(head);
    wrap.appendChild(orig);
    wrap.appendChild(divider);
    wrap.appendChild(trans);
    wrap.appendChild(foot);
    shadow.appendChild(wrap);
    document.documentElement.appendChild(host);

    var rect = getSelectionRect();
    var top = rect ? rect.bottom + 8 : 80;
    var left = rect ? rect.left : Math.max(12, (window.innerWidth - 390) / 2);
    var width = Math.min(390, window.innerWidth - 24);
    left = Math.max(12, Math.min(left, window.innerWidth - width - 12));
    if (top + 260 > window.innerHeight) {
      top = rect ? Math.max(12, rect.top - 268) : Math.max(12, window.innerHeight / 2 - 140);
    }
    host.style.left = left + 'px';
    host.style.top = top + 'px';

    var onKey = function (e) {
      if (e.key === 'Escape') closePanel();
    };
    var onDown = function (e) {
      var path = e.composedPath ? e.composedPath() : [];
      if (path.indexOf(host) === -1) closePanel();
    };
    setTimeout(function () {
      document.addEventListener('keydown', onKey, true);
      document.addEventListener('mousedown', onDown, true);
    }, 0);

    closeBtn.addEventListener('click', closePanel);
    copyBtn.addEventListener('click', function () {
      var txt = trans.textContent || '';
      function done() {
        copyBtn.textContent = '已复制';
        setTimeout(function () { copyBtn.textContent = '复制译文'; }, 1400);
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(done, done);
      } else {
        try {
          var ta = document.createElement('textarea');
          ta.value = txt;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
        } catch (e) {}
        done();
      }
    });

    state.panel = {
      host: host,
      cleanup: function () {
        document.removeEventListener('keydown', onKey, true);
        document.removeEventListener('mousedown', onDown, true);
      },
      setTranslation: function (text, note) {
        trans.classList.remove('error');
        trans.textContent = text;
        if (note) hint.textContent = note;
      },
      setError: function (text) {
        trans.classList.add('error');
        trans.textContent = '翻译失败：' + text;
      }
    };
    return state.panel;
  }

  async function translateSelection(explicitText) {
    var text = explicitText;
    if (!text) {
      try { text = window.getSelection().toString(); } catch (e) { text = ''; }
    }
    text = (text || '').trim();
    if (!text) {
      showToast('请先选中需要翻译的文本', 'warn');
      return;
    }
    if (text.length > 5000) text = text.slice(0, 5000);

    var panel = showPanel(text);
    var settings = state.settings || await getSettings();
    state.settings = settings;

    try {
      var resp = await FANYI.sendMessage({
        type: 'fanyiTranslateBatch',
        texts: [text],
        options: {
          provider: settings.provider,
          target: settings.targetLang,
          source: settings.sourceLang
        }
      });
      if (!resp || !resp.ok) throw new Error((resp && resp.error) || '翻译请求失败');
      var r = (resp.results && resp.results[0]) || {};
      if (!r.text || !r.text.trim()) {
        panel.setTranslation(text, '未检测到可翻译内容');
      } else if (r.same) {
        panel.setTranslation(text, '原文已是目标语言');
      } else {
        panel.setTranslation(r.text.trim(), (r.provider ? providerName(r.provider) : ''));
      }
    } catch (e) {
      panel.setError((e && e.message) || String(e));
    }
  }

  function providerName(p) {
    return ({ bing: '必应', google: '谷歌', mymemory: 'MyMemory', libre: 'LibreTranslate' })[p] || p;
  }

  function showToast(message, type) {
    if (state.toastNode && state.toastNode.parentNode) {
      state.toastNode.parentNode.removeChild(state.toastNode);
    }
    if (state.toastTimer) clearTimeout(state.toastTimer);

    var host = document.createElement('div');
    host.setAttribute('data-fanyi-ui', 'toast');
    host.style.position = 'fixed';
    host.style.left = '50%';
    host.style.bottom = '28px';
    host.style.transform = 'translateX(-50%)';
    host.style.zIndex = '2147483647';

    var shadow = host.attachShadow({ mode: 'open' });
    attachStyles(shadow, [
      ':host{all:initial}',
      '*{box-sizing:border-box}',
      '.toast{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;',
      'font-size:13px;line-height:1.5;color:#ffffff;background:rgba(31,41,55,.95);padding:9px 16px;border-radius:999px;',
      'box-shadow:0 8px 24px rgba(0,0,0,.28);max-width:min(560px,calc(100vw - 32px));text-align:center}',
      '.toast.error{background:rgba(185,28,28,.96)}',
      '.toast.warn{background:rgba(180,83,9,.96)}',
      '.toast.ok{background:rgba(22,101,52,.96)}'
    ].join(''));

    var box = document.createElement('div');
    box.className = 'toast' + (type ? ' ' + type : '');
    box.textContent = message;
    shadow.appendChild(box);
    document.documentElement.appendChild(host);
    state.toastNode = host;

    state.toastTimer = setTimeout(function () {
      if (host.parentNode) host.parentNode.removeChild(host);
      if (state.toastNode === host) state.toastNode = null;
    }, 3200);
  }

  // ---------------------------------------------------------------- 消息
  ext.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
    if (!msg || !msg.type) return;

    if (msg.type === 'fanyiPing') {
      sendResponse({ ok: true, active: state.active });
      return false;
    }

    if (msg.type === 'fanyiGetStatus') {
      sendResponse({ ok: true, status: getStatus() });
      return false;
    }

    if (msg.type === 'fanyiTranslatePage') {
      translatePage().catch(function (e) {
        state.lastError = (e && e.message) || String(e);
        showToast('翻译失败：' + state.lastError, 'error');
      });
      sendResponse({ ok: true, started: true });
      return false;
    }

    if (msg.type === 'fanyiRetranslate') {
      translatePage().catch(function (e) {
        state.lastError = (e && e.message) || String(e);
        showToast('翻译失败：' + state.lastError, 'error');
      });
      sendResponse({ ok: true, started: true });
      return false;
    }

    if (msg.type === 'fanyiToggle') {
      if (state.active || state.translating) {
        resetPage();
      } else {
        translatePage().catch(function () {});
      }
      sendResponse({ ok: true, active: state.active });
      return false;
    }

    if (msg.type === 'fanyiRestore') {
      resetPage();
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'fanyiTranslateSelection') {
      translateSelection(msg.text || '');
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'fanyiClosePanel') {
      closePanel();
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'fanyiDebug') {
      var dbg = { url: location.href };
      try {
        var body = document.body;
        var p = document.querySelector('p');
        var units = collectUnits(body, [], 5000);
        dbg.bodyExists = !!body;
        dbg.bodyTextLen = body ? body.innerText.length : -1;
        dbg.bodyTextSample = body ? body.innerText.slice(0, 120) : '';
        dbg.bodyDisplay = body ? getComputedStyle(body).display : '';
        dbg.pCount = document.querySelectorAll('p').length;
        dbg.pTextLen = p ? getText(p).length : -1;
        dbg.pDisplay = p ? getComputedStyle(p).display : '';
        dbg.pRects = p ? p.getClientRects().length : -1;
        dbg.pBlock = p ? isBlockDisplay(p) : null;
        dbg.pVisible = p ? isVisible(p) : null;
        dbg.pMeaningful = p ? meaningful(getText(p), 2) : null;
        dbg.pSkip = p ? shouldSkip(p) : null;
        dbg.unitCount = units.length;
        dbg.unitSample = units.slice(0, 6).map(function (e) { return e.tagName + ':' + getText(e).slice(0, 24); });
        dbg.settings = state.settings;
      } catch (e) {
        dbg.error = (e && e.stack) || String(e);
      }
      sendResponse({ ok: true, debug: dbg });
      return false;
    }
  });

  // ---------------------------------------------------------------- 初始化
  async function init() {
    var settings = await getSettings();
    state.settings = settings;

    var host = location.hostname;
    if (isExcluded(settings, host)) return;

    var auto = settings.autoTranslateAll === true ||
      siteListed(settings.autoTranslateSites, host);

    if (!auto) return;

    var run = function () {
      setTimeout(function () {
        if (!state.active && !state.translating) {
          translatePage({ silent: true }).catch(function () {});
        }
      }, 700);
    };

    if (document.readyState === 'complete') run();
    else window.addEventListener('load', run, { once: true });
  }

  init().catch(function () {});
})();
