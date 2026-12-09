/* 跨浏览器兼容层：统一 Chrome / Edge 与 Firefox 的扩展 API 调用方式 */
(function (root) {
  'use strict';

  var isFirefox = typeof browser !== 'undefined' &&
    browser.runtime &&
    typeof browser.runtime.getBrowserInfo === 'function';

  var ext = isFirefox ? browser : (typeof chrome !== 'undefined' ? chrome : browser);

  /**
   * 兼容回调与 Promise 两种 API 风格。
   * Firefox 的 browser.* 只返回 Promise；Chrome/Edge 的 chrome.* 同时支持回调。
   */
  function apiCall(fn, thisArg) {
    var args = Array.prototype.slice.call(arguments, 2);

    if (isFirefox) {
      try {
        return Promise.resolve(fn.apply(thisArg, args));
      } catch (e) {
        return Promise.reject(e);
      }
    }

    return new Promise(function (resolve, reject) {
      var done = false;

      function cb(result) {
        if (done) return;
        done = true;
        var err = ext.runtime && ext.runtime.lastError;
        if (err) reject(new Error(err.message || String(err)));
        else resolve(result);
      }

      var ret;
      try {
        ret = fn.apply(thisArg, args.concat([cb]));
      } catch (e) {
        if (!done) { done = true; reject(e); }
        return;
      }

      // 部分 Chromium 版本即使传了回调也会返回 Promise
      if (ret && typeof ret.then === 'function') {
        ret.then(function (r) {
          if (!done) { done = true; resolve(r); }
        }, function (e) {
          if (!done) { done = true; reject(e); }
        });
      }
    });
  }

  function storageGet(area, keys) {
    return apiCall(ext.storage[area].get, ext.storage[area], keys);
  }

  function storageSet(area, obj) {
    return apiCall(ext.storage[area].set, ext.storage[area], obj);
  }

  function storageRemove(area, keys) {
    return apiCall(ext.storage[area].remove, ext.storage[area], keys);
  }

  function sendMessage(msg) {
    return apiCall(ext.runtime.sendMessage, ext.runtime, msg);
  }

  function tabsQuery(query) {
    return apiCall(ext.tabs.query, ext.tabs, query);
  }

  function tabSend(tabId, msg) {
    return apiCall(ext.tabs.sendMessage, ext.tabs, tabId, msg);
  }

  function executeScript(details) {
    return apiCall(ext.scripting.executeScript, ext.scripting, details);
  }

  function insertCSS(details) {
    return apiCall(ext.scripting.insertCSS, ext.scripting, details);
  }

  function openOptions() {
    try {
      var p = ext.runtime.openOptionsPage();
      return p && p.then ? p : Promise.resolve();
    } catch (e) {
      return Promise.reject(e);
    }
  }

  root.FANYI = {
    ext: ext,
    isFirefox: isFirefox,
    apiCall: apiCall,
    storageGet: storageGet,
    storageSet: storageSet,
    storageRemove: storageRemove,
    sendMessage: sendMessage,
    tabsQuery: tabsQuery,
    tabSend: tabSend,
    executeScript: executeScript,
    insertCSS: insertCSS,
    openOptions: openOptions
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
