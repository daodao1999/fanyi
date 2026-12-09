/* 后台脚本：翻译请求、令牌管理、右键菜单与快捷键 */
'use strict';

if (typeof importScripts === 'function' && !globalThis.FANYI) {
  importScripts('lib/compat.js', 'lib/languages.js');
}

var FANYI_BG = (function () {
  var ext = FANYI.ext;

  var SETTINGS_KEY = 'settings';

  var DEFAULTS = {
    provider: 'bing',            // bing | google | mymemory | libre | auto
    bingHost: 'cn.bing.com',
    targetLang: 'zh-CN',
    sourceLang: 'auto',
    displayMode: 'bilingual',    // bilingual | replace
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

  // ---------------- 设置 ----------------
  function mergeSettings(saved) {
    var out = {};
    Object.keys(DEFAULTS).forEach(function (k) { out[k] = DEFAULTS[k]; });
    if (saved && typeof saved === 'object') {
      Object.keys(saved).forEach(function (k) {
        if (saved[k] !== undefined) out[k] = saved[k];
      });
    }
    return out;
  }

  function getSettings() {
    return FANYI.storageGet('sync', SETTINGS_KEY).then(function (res) {
      return mergeSettings(res && res[SETTINGS_KEY]);
    }).catch(function () {
      return mergeSettings(null);
    });
  }

  function saveSettings(patch) {
    return getSettings().then(function (current) {
      var next = mergeSettings(Object.assign({}, current, patch));
      return FANYI.storageSet('sync', { settings: next }).then(function () { return next; });
    });
  }

  // ---------------- 小工具 ----------------
  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function clamp(n, min, max) {
    n = Number(n) || 0;
    return Math.max(min, Math.min(max, n));
  }

  function sanitizeHost(host) {
    if (!host) return 'cn.bing.com';
    return String(host).replace(/^https?:\/\//i, '').replace(/\/.*$/, '').trim() || 'cn.bing.com';
  }

  // 简单的 LRU 缓存，避免同一段文字重复请求
  var CACHE_MAX = 3000;
  var translationCache = new Map();

  function cacheKey(provider, source, target, text) {
    return provider + '\u0001' + source + '\u0001' + target + '\u0001' + text;
  }

  function cacheGet(key) {
    if (!translationCache.has(key)) return null;
    var value = translationCache.get(key);
    translationCache.delete(key);
    translationCache.set(key, value);
    return value;
  }

  function cacheSet(key, value) {
    if (translationCache.has(key)) translationCache.delete(key);
    translationCache.set(key, value);
    if (translationCache.size > CACHE_MAX) {
      translationCache.delete(translationCache.keys().next().value);
    }
  }

  // ---------------- 必应翻译（免费、国内可用） ----------------
  var bingTokens = { reqHost: '', host: '', ig: '', iid: '', key: '', token: '', exp: 0 };
  var bingRefresh = null;

  function parseBingTokens(html) {
    var ig = /IG\s*:\s*"([^"]+)"/.exec(html);
    var iid = /data-iid="(translator\.\d+)"/.exec(html);
    var abuse = /params_AbusePreventionHelper\s*=\s*\[(\d+)\s*,\s*"([^"]+)"/.exec(html);
    if (!ig || !iid || !abuse) return null;
    return { ig: ig[1], iid: iid[1], key: abuse[1], token: abuse[2] };
  }

  function refreshBingTokens(host) {
    if (bingRefresh) return bingRefresh;
    bingRefresh = (async function () {
      var hosts = [host];
      var alt = host === 'cn.bing.com' ? 'www.bing.com' : 'cn.bing.com';
      if (hosts.indexOf(alt) === -1) hosts.push(alt);

      var lastError = null;
      for (var i = 0; i < hosts.length; i++) {
        try {
          var res = await fetch('https://' + hosts[i] + '/translator', {
            cache: 'no-store',
            credentials: 'omit'
          });
          if (!res.ok) {
            lastError = new Error('无法打开必应翻译页面 (' + res.status + ')');
            continue;
          }
          var html = await res.text();
          var parsed = parseBingTokens(html);
          if (!parsed) {
            lastError = new Error('无法解析必应翻译令牌，请稍后重试');
            continue;
          }
          var finalHost = hosts[i];
          try {
            if (res.url) finalHost = new URL(res.url).host || finalHost;
          } catch (e) {}
          bingTokens = {
            reqHost: host,
            host: finalHost,
            ig: parsed.ig,
            iid: parsed.iid,
            key: parsed.key,
            token: parsed.token,
            exp: Date.now() + 25 * 60 * 1000,
            refreshedAt: Date.now()
          };
          return bingTokens;
        } catch (e) {
          lastError = e;
        }
      }
      throw lastError || new Error('无法获取必应翻译令牌');
    })().finally(function () {
      bingRefresh = null;
    });
    return bingRefresh;
  }

  function getBingTokens(host, force) {
    if (!force && bingTokens.reqHost === host && bingTokens.token && Date.now() < bingTokens.exp) {
      return Promise.resolve(bingTokens);
    }
    return refreshBingTokens(host);
  }

  async function bingTranslateOne(text, source, target, settings) {
    var host = sanitizeHost(settings.bingHost);
    var attempt = 0;
    var lastError = null;

    while (attempt < 2) {
      try {
        var tokens = await getBingTokens(host, attempt > 0);
        var body = new URLSearchParams();
        body.set('fromLang', source && source !== 'auto' ? FANYI_LANG.bing(source) : 'auto-detect');
        body.set('to', FANYI_LANG.bing(target));
        body.set('text', text);
        body.set('token', tokens.token);
        body.set('key', tokens.key);

        var url = 'https://' + tokens.host + '/ttranslatev3?isVertical=1&IG=' +
          encodeURIComponent(tokens.ig) + '&IID=' + encodeURIComponent(tokens.iid);

        var res = await fetch(url, {
          method: 'POST',
          credentials: 'omit',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString()
        });

        if (res.status === 401 || res.status === 403 || res.status === 429) {
          lastError = new Error('必应翻译请求被限制 (' + res.status + ')');
          attempt++;
          await sleep(500);
          continue;
        }
        if (!res.ok) throw new Error('必应翻译请求失败 (' + res.status + ')');

        var data = await res.json().catch(function () { return null; });
        if (!Array.isArray(data) || !data[0]) {
          lastError = new Error('必应翻译返回异常');
          attempt++;
          await sleep(500);
          continue;
        }

        var tr = data[0].translations && data[0].translations[0];
        return {
          text: (tr && tr.text) || '',
          detected: (data[0].detectedLanguage && data[0].detectedLanguage.language) || ''
        };
      } catch (e) {
        lastError = e;
        attempt++;
        if (attempt < 2) await sleep(400);
      }
    }
    throw lastError || new Error('必应翻译失败');
  }

  // ---------------- 谷歌翻译（非官方免费接口） ----------------
  async function googleTranslateOne(text, source, target, settings) {
    var endpoint = (settings.googleEndpoint || DEFAULTS.googleEndpoint).trim();
    var params = new URLSearchParams();
    params.set('client', 'gtx');
    params.set('sl', source && source !== 'auto' ? FANYI_LANG.google(source) : 'auto');
    params.set('tl', FANYI_LANG.google(target));
    params.set('dt', 't');
    params.set('q', text);

    var url = endpoint + (endpoint.indexOf('?') >= 0 ? '&' : '?') + params.toString();
    var res = await fetch(url, {
      headers: { 'Accept': 'application/json,text/plain,*/*' }
    });

    if (!res.ok && text.length > 800) {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: params.toString()
      });
    }
    if (!res.ok) throw new Error('谷歌翻译请求失败 (' + res.status + ')');

    var data = await res.json();
    var translated = (data && data[0] ? data[0] : []).map(function (seg) {
      return seg && seg[0] || '';
    }).join('');

    return { text: translated, detected: (data && data[2]) || '' };
  }

  // ---------------- MyMemory（兜底免费接口） ----------------
  function guessSource(text) {
    if (/[\u4e00-\u9fff]/.test(text)) return 'zh-CN';
    if (/[\u3040-\u30ff]/.test(text)) return 'ja';
    if (/[\uac00-\ud7af]/.test(text)) return 'ko';
    if (/[\u0400-\u04ff]/.test(text)) return 'ru';
    return 'en';
  }

  async function myMemoryTranslateOne(text, source, target) {
    if (text.length > 500) throw new Error('文本过长，MyMemory 不支持');
    var from = source && source !== 'auto' ? source : guessSource(text);
    var url = 'https://api.mymemory.translated.net/get?q=' + encodeURIComponent(text) +
      '&langpair=' + encodeURIComponent(from + '|' + target);
    var res = await fetch(url);
    if (!res.ok) throw new Error('MyMemory 请求失败 (' + res.status + ')');
    var data = await res.json();
    if (data && data.responseStatus && Number(data.responseStatus) !== 200) {
      throw new Error(data.responseDetails || 'MyMemory 返回异常');
    }
    return {
      text: (data && data.responseData && data.responseData.translatedText) || '',
      detected: (data && data.responseData && data.responseData.detectedLanguage) || ''
    };
  }

  // ---------------- LibreTranslate（可自建） ----------------
  async function libreTranslateOne(text, source, target, settings) {
    var base = (settings.libreUrl || '').trim().replace(/\/+$/, '');
    if (!base) throw new Error('未配置 LibreTranslate 地址');

    var payload = {
      q: text,
      source: source && source !== 'auto' ? FANYI_LANG.libre(source) : 'auto',
      target: FANYI_LANG.libre(target),
      format: 'text'
    };
    if (settings.libreKey) payload.api_key = settings.libreKey;

    var res = await fetch(base + '/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error('LibreTranslate 请求失败 (' + res.status + ')');
    var data = await res.json();
    return {
      text: data.translatedText || '',
      detected: (data.detectedLanguage && data.detectedLanguage.language) || ''
    };
  }

  // ---------------- 单个文本、按顺序尝试服务 ----------------
  function translateOne(provider, text, source, target, settings) {
    switch (provider) {
      case 'bing': return bingTranslateOne(text, source, target, settings);
      case 'google': return googleTranslateOne(text, source, target, settings);
      case 'mymemory': return myMemoryTranslateOne(text, source, target);
      case 'libre': return libreTranslateOne(text, source, target, settings);
      default: return Promise.reject(new Error('未知翻译服务: ' + provider));
    }
  }

  async function translateOneWithFallback(text, chain, source, target, settings) {
    var lastError = null;
    for (var i = 0; i < chain.length; i++) {
      try {
        var r = await translateOne(chain[i], text, source, target, settings);
        if (r && typeof r.text === 'string') {
          return { text: r.text, detected: r.detected || '', provider: chain[i] };
        }
      } catch (e) {
        lastError = e;
      }
    }
    throw lastError || new Error('翻译失败');
  }

  // ---------------- 批量翻译 ----------------
  async function translateBatch(texts, options, settings) {
    options = options || {};
    var provider = options.provider || settings.provider || 'bing';
    var source = options.source || settings.sourceLang || 'auto';
    var target = options.target || settings.targetLang || 'zh-CN';
    var chain = provider === 'auto' ? ['bing', 'google', 'mymemory'] : [provider];

    var results = new Array(texts.length);
    var pending = [];
    var sameLang = source !== 'auto' && FANYI_LANG.sameLanguage(source, target);

    texts.forEach(function (text, i) {
      if (!text || !text.trim()) {
        results[i] = { text: '', detected: '', same: true, provider: '' };
        return;
      }
      if (sameLang) {
        results[i] = { text: text, detected: source, same: true, provider: '' };
        return;
      }
      var ck = cacheKey(provider, source, target, text);
      var hit = cacheGet(ck);
      if (hit) {
        results[i] = hit;
      } else {
        pending.push(i);
      }
    });

    if (pending.length) {
      var conc = clamp(settings.concurrency || 3, 1, 6);
      var cursor = 0;

      async function worker() {
        while (cursor < pending.length) {
          var i = pending[cursor++];
          var text = texts[i];
          try {
            var r = await translateOneWithFallback(text, chain, source, target, settings);
            var normalized = {
              text: r.text || '',
              detected: r.detected || '',
              same: false,
              provider: r.provider || ''
            };
            normalized.same = FANYI_LANG.sameLanguage(normalized.detected, target);
            if (!normalized.same && normalized.text && normalized.text.trim() === text.trim()) {
              normalized.same = true;
            }
            cacheSet(cacheKey(provider, source, target, text), normalized);
            results[i] = normalized;
          } catch (e) {
            // 单条失败不影响其它段落，内容脚本会保留原文并提示
            results[i] = {
              text: '',
              detected: '',
              same: false,
              provider: '',
              error: (e && e.message) || String(e)
            };
          }
        }
      }

      var workers = [];
      for (var w = 0; w < Math.min(conc, pending.length); w++) workers.push(worker());
      await Promise.all(workers);
    }

    return results;
  }

  // ---------------- 内容脚本注入 ----------------
  async function ensureContent(tabId) {
    try {
      await FANYI.tabSend(tabId, { type: 'fanyiPing' });
      return;
    } catch (e) {
      // 页面在扩展安装/更新之前打开，需要手动注入
    }
    await FANYI.executeScript({
      target: { tabId: tabId },
      files: ['lib/compat.js', 'lib/languages.js', 'content.js']
    });
    await FANYI.insertCSS({ target: { tabId: tabId }, files: ['content.css'] });
  }

  // ---------------- 消息处理 ----------------
  ext.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
    if (!msg || !msg.type) return;

    if (msg.type === 'fanyiTranslateBatch') {
      getSettings().then(function (settings) {
        return translateBatch(msg.texts || [], msg.options || {}, settings);
      }).then(function (results) {
        sendResponse({ ok: true, results: results });
      }).catch(function (e) {
        sendResponse({ ok: false, error: (e && e.message) || String(e) });
      });
      return true;
    }

    if (msg.type === 'fanyiGetSettings') {
      getSettings().then(function (settings) {
        sendResponse({ ok: true, settings: settings });
      });
      return true;
    }

    if (msg.type === 'fanyiSaveSettings') {
      saveSettings(msg.patch || {}).then(function (settings) {
        sendResponse({ ok: true, settings: settings });
      }).catch(function (e) {
        sendResponse({ ok: false, error: (e && e.message) || String(e) });
      });
      return true;
    }

    if (msg.type === 'fanyiOpenOptions') {
      FANYI.openOptions().catch(function () {});
      sendResponse({ ok: true });
      return false;
    }
  });

  // ---------------- 右键菜单 ----------------
  var menuApi = ext.menus || ext.contextMenus;

  function setupMenus() {
    if (!menuApi) return;
    FANYI.apiCall(menuApi.removeAll, menuApi).then(function () {
      try {
        menuApi.create({ id: 'fanyi-page', title: '翻译此页面', contexts: ['page', 'frame'] });
        menuApi.create({ id: 'fanyi-selection', title: '翻译选中文本', contexts: ['selection'] });
        menuApi.create({ id: 'fanyi-restore', title: '还原原文', contexts: ['page', 'frame'] });
      } catch (e) {
        // 忽略重复创建
      }
    }).catch(function () {});
  }

  if (ext.runtime.onInstalled) {
    ext.runtime.onInstalled.addListener(function () { setupMenus(); });
  }
  if (ext.runtime.onStartup) {
    ext.runtime.onStartup.addListener(function () { setupMenus(); });
  }

  if (menuApi) {
    menuApi.onClicked.addListener(function (info, tab) {
      if (!tab || tab.id == null) return;
      var job;
      if (info.menuItemId === 'fanyi-page') {
        job = ensureContent(tab.id).then(function () {
          return FANYI.tabSend(tab.id, { type: 'fanyiTranslatePage' });
        });
      } else if (info.menuItemId === 'fanyi-selection') {
        job = ensureContent(tab.id).then(function () {
          return FANYI.tabSend(tab.id, { type: 'fanyiTranslateSelection', text: info.selectionText || '' });
        });
      } else if (info.menuItemId === 'fanyi-restore') {
        job = ensureContent(tab.id).then(function () {
          return FANYI.tabSend(tab.id, { type: 'fanyiRestore' });
        });
      }
      if (job) job.catch(function () {});
    });
  }

  // ---------------- 快捷键 ----------------
  if (ext.commands) {
    ext.commands.onCommand.addListener(function (command) {
      if (command !== 'toggle-translate') return;
      FANYI.tabsQuery({ active: true, currentWindow: true }).then(function (tabs) {
        var tab = tabs && tabs[0];
        if (!tab || tab.id == null) return;
        return ensureContent(tab.id).then(function () {
          return FANYI.tabSend(tab.id, { type: 'fanyiToggle' });
        });
      }).catch(function () {});
    });
  }

  return {
    getSettings: getSettings,
    saveSettings: saveSettings,
    translateBatch: translateBatch
  };
})();
