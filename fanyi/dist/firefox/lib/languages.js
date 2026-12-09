/* 语言表与各翻译服务之间的语言代码映射 */
(function (root) {
  'use strict';

  var languages = [
    { code: 'auto', name: '自动检测', bing: 'auto-detect', google: 'auto', libre: 'auto' },
    { code: 'zh-CN', name: '简体中文', bing: 'zh-Hans', google: 'zh-CN', libre: 'zh' },
    { code: 'zh-TW', name: '繁體中文', bing: 'zh-Hant', google: 'zh-TW', libre: 'zt' },
    { code: 'en', name: '英语 English', bing: 'en', google: 'en', libre: 'en' },
    { code: 'ja', name: '日语 日本語', bing: 'ja', google: 'ja', libre: 'ja' },
    { code: 'ko', name: '韩语 한국어', bing: 'ko', google: 'ko', libre: 'ko' },
    { code: 'fr', name: '法语 Français', bing: 'fr', google: 'fr', libre: 'fr' },
    { code: 'de', name: '德语 Deutsch', bing: 'de', google: 'de', libre: 'de' },
    { code: 'es', name: '西班牙语 Español', bing: 'es', google: 'es', libre: 'es' },
    { code: 'pt', name: '葡萄牙语 Português', bing: 'pt', google: 'pt', libre: 'pt' },
    { code: 'ru', name: '俄语 Русский', bing: 'ru', google: 'ru', libre: 'ru' },
    { code: 'it', name: '意大利语 Italiano', bing: 'it', google: 'it', libre: 'it' },
    { code: 'ar', name: '阿拉伯语 العربية', bing: 'ar', google: 'ar', libre: 'ar' },
    { code: 'th', name: '泰语 ไทย', bing: 'th', google: 'th', libre: 'th' },
    { code: 'vi', name: '越南语 Tiếng Việt', bing: 'vi', google: 'vi', libre: 'vi' },
    { code: 'id', name: '印尼语 Indonesia', bing: 'id', google: 'id', libre: 'id' },
    { code: 'tr', name: '土耳其语 Türkçe', bing: 'tr', google: 'tr', libre: 'tr' },
    { code: 'nl', name: '荷兰语 Nederlands', bing: 'nl', google: 'nl', libre: 'nl' },
    { code: 'pl', name: '波兰语 Polski', bing: 'pl', google: 'pl', libre: 'pl' },
    { code: 'hi', name: '印地语 हिन्दी', bing: 'hi', google: 'hi', libre: 'hi' },
    { code: 'uk', name: '乌克兰语 Українська', bing: 'uk', google: 'uk', libre: 'uk' },
    { code: 'sv', name: '瑞典语 Svenska', bing: 'sv', google: 'sv', libre: 'sv' },
    { code: 'da', name: '丹麦语 Dansk', bing: 'da', google: 'da', libre: 'da' },
    { code: 'fi', name: '芬兰语 Suomi', bing: 'fi', google: 'fi', libre: 'fi' },
    { code: 'no', name: '挪威语 Norsk', bing: 'no', google: 'no', libre: 'no' },
    { code: 'cs', name: '捷克语 Čeština', bing: 'cs', google: 'cs', libre: 'cs' },
    { code: 'el', name: '希腊语 Ελληνικά', bing: 'el', google: 'el', libre: 'el' },
    { code: 'he', name: '希伯来语 עברית', bing: 'he', google: 'iw', libre: 'he' },
    { code: 'ms', name: '马来语 Melayu', bing: 'ms', google: 'ms', libre: 'ms' },
    { code: 'fa', name: '波斯语 فارسی', bing: 'fa', google: 'fa', libre: 'fa' },
    { code: 'ro', name: '罗马尼亚语 Română', bing: 'ro', google: 'ro', libre: 'ro' },
    { code: 'hu', name: '匈牙利语 Magyar', bing: 'hu', google: 'hu', libre: 'hu' }
  ];

  var byCode = {};
  languages.forEach(function (l) { byCode[l.code] = l; });

  function pick(code, field) {
    var item = byCode[code];
    if (!item) return code;
    return item[field] || code;
  }

  function name(code) {
    var item = byCode[code];
    return item ? item.name : code;
  }

  // 将检测到的语言代码规范化为本表使用的代码
  function normalize(code) {
    if (!code) return '';
    var c = String(code).trim().toLowerCase();
    if (c === 'zh' || c === 'zh-cn' || c === 'zh-hans' || c === 'zh-chs') return 'zh-CN';
    if (c === 'zh-tw' || c === 'zh-hant' || c === 'zh-cht' || c === 'zh-hk') return 'zh-TW';
    if (c === 'iw') return 'he';
    if (c === 'in') return 'id';
    var primary = c.split('-')[0];
    // 本表里存在的直接返回
    if (byCode[primary]) return primary;
    return primary;
  }

  function targetGroup(code) {
    var n = normalize(code);
    if (n === 'zh-CN') return 'zh-hans';
    if (n === 'zh-TW') return 'zh-hant';
    return n.split('-')[0];
  }

  function sameLanguage(detected, target) {
    if (!detected || !target) return false;
    var d = normalize(detected);
    var t = normalize(target);
    if (!d || !t) return false;
    // 中文需要区分简繁
    if (t === 'zh-CN' || t === 'zh-TW') {
      return targetGroup(d) === targetGroup(t) && (d === t || d === 'zh-CN' || d === 'zh-TW');
    }
    return d.split('-')[0] === t.split('-')[0];
  }

  root.FANYI_LANG = {
    languages: languages,
    byCode: byCode,
    pick: pick,
    name: name,
    normalize: normalize,
    sameLanguage: sameLanguage,
    bing: function (code) { return pick(code, 'bing'); },
    google: function (code) { return pick(code, 'google'); },
    libre: function (code) { return pick(code, 'libre'); }
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
