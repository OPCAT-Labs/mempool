// Shared preference for independent OP_CAT frontends. Only explicit choices persist.
(function (w) {
  'use strict';
  const codes = Object.freeze(['zh', 'en', 'fr', 'ru', 'es', 'ar', 'ja', 'ko']);
  const names = Object.freeze({
    zh: '简体中文', 'zh-TW': '繁體中文', en: 'English', fr: 'Français',
    ru: 'Русский', es: 'Español', ar: 'العربية', ja: '日本語', ko: '한국어'
  });
  const key = 'opcat.lang';
  function normalize(value) {
    if (typeof value !== 'string') return '';
    const tag = value.trim().replace(/_/g, '-').toLowerCase();
    if (!/^[a-z]{2}(?:-[a-z0-9]{2,8})*$/.test(tag)) return '';
    if (/^zh-(?:tw|hk|mo|hant)(?:-|$)/.test(tag)) return 'zh-TW';
    return codes.includes(tag.split('-')[0]) ? tag.split('-')[0] : '';
  }
  function preferred(legacyValue, fallback = 'en') {
    let chosen;
    try { chosen = normalize(new URLSearchParams(w.location.search).get('lang')); } catch (_) {}
    try {
      const cookie = w.document.cookie.match(/(?:^|;\s*)opcat_lang=([^;]+)/);
      chosen ||= normalize(cookie && cookie[1]);
    } catch (_) {}
    try { chosen ||= normalize(w.localStorage.getItem(key)); } catch (_) {}
    chosen ||= normalize(legacyValue);
    if (chosen) return chosen;
    const nav = w.navigator || {};
    return (nav.languages || []).map(normalize).find(Boolean) || normalize(nav.language) || normalize(fallback);
  }
  function store(code) {
    try {
      if (code) w.localStorage.setItem(key, code);
      else w.localStorage.removeItem(key);
    } catch (_) {}
    try {
      if (/(^|\.)opcatlabs\.io$/i.test(w.location.hostname)) {
        const secure = w.location.protocol === 'https:' ? '; Secure' : '';
        w.document.cookie = 'opcat_lang=' + code + '; Domain=opcatlabs.io; Path=/; Max-Age=' +
          (code ? 31536000 : 0) + '; SameSite=Lax' + secure;
      }
    } catch (_) {}
  }
  function save(value) {
    const code = normalize(value);
    if (code) store(code);
    return code;
  }
  function apply(value) {
    const code = normalize(value);
    if (code) {
      const root = w.document.documentElement;
      root.lang = code === 'zh' ? 'zh-CN' : code;
      root.dir = code === 'ar' ? 'rtl' : 'ltr';
    }
    return code;
  }
  w.OpCatLanguage = Object.freeze({ codes, names, normalize, preferred, save, clear: () => store(''), apply });
})(window);
