/* 页面主世界（MAIN world）脚本
 * 目的：在页面自己的上下文里挂 XHR / fetch / media.src 的钩子，
 *       把音频地址捞出来。学习通有些播放器用 blob: 或者运行时赋值，
 *       content script 的隔离世界拿不到。
 *       本文件不能用任何 chrome.* API，只能 postMessage。
 */
(function () {
  if (window.__CXH_INJECTED__) return;
  window.__CXH_INJECTED__ = true;

  var AUDIO_RE = /\.(mp3|m4a|wav|aac|ogg|oga|opus|flac|amr)(\?|#|$)/i;

  function post(u) {
    if (!u) return;
    var s = String(u);
    if (s.length > 4000) return;
    if (!/^(https?:|blob:)/i.test(s) && !AUDIO_RE.test(s)) return;
    if (/\.(png|jpe?g|gif|webp|css|js|woff2?|svg|ico)(\?|#|$)/i.test(s)) return;
    try {
      window.top.postMessage({ __cxh: 1, type: 'AUD', url: s }, '*');
    } catch (e) {
      try { window.postMessage({ __cxh: 1, type: 'AUD', url: s }, '*'); } catch (e2) {}
    }
  }

  /* ---- HTMLMediaElement.src 赋值 ---- */
  try {
    var d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
    if (d && d.set) {
      Object.defineProperty(HTMLMediaElement.prototype, 'src', {
        configurable: true,
        get: function () { return d.get.call(this); },
        set: function (v) { post(v); return d.set.call(this, v); }
      });
    }
  } catch (e) {}

  /* ---- setAttribute ---- */
  try {
    var sa = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (n, v) {
      try {
        if (/^(src|data-url|data-src|data-audio|data-mp3)$/i.test(n) && AUDIO_RE.test(String(v))) post(v);
      } catch (e) {}
      return sa.call(this, n, v);
    };
  } catch (e) {}

  /* ---- fetch ---- */
  try {
    var of = window.fetch;
    window.fetch = function (a) {
      try {
        var u = typeof a === 'string' ? a : (a && a.url);
        if (u && (AUDIO_RE.test(u) || /audio|media|sound|voice|listen/i.test(u))) post(u);
      } catch (e) {}
      return of.apply(this, arguments);
    };
  } catch (e) {}

  /* ---- XMLHttpRequest ---- */
  try {
    var oo = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (m, u) {
      try {
        if (u && (AUDIO_RE.test(u) || /audio|media|sound|voice|listen/i.test(u))) post(u);
      } catch (e) {}
      return oo.apply(this, arguments);
    };
  } catch (e) {}

  /* ---- 已有 audio 元素 ---- */
  function scan() {
    try {
      document.querySelectorAll('audio,video').forEach(function (el) {
        var s = el.currentSrc || el.src || el.getAttribute('src');
        if (s) post(s);
      });
    } catch (e) {}
  }
  scan();
  try { new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true }); } catch (e) {}
})();
