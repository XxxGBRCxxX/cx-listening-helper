/* 音频采集：DOM 扫描 + 页面钩子消息 + 后台 webRequest 汇总
 * 全部结果汇总到 window.__CXH_AUDIO（有序数组，DOM 顺序在前）
 */
window.__CXH_SNIFF = (function () {
  var AUDIO_RE = /\.(mp3|m4a|wav|aac|ogg|oga|opus|flac|amr)(\?|#|$)/i;
  var urlSet = new Set();

  function norm(u) {
    if (!u) return null;
    try {
      var abs = new URL(String(u), location.href).href;
      if (!/^(https?|blob):/i.test(abs)) return null;
      return abs;
    } catch (e) {
      return null;
    }
  }

  /* 页面钩子 / iframe 转发过来的 */
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || !d.__cxh || d.type !== 'AUD') return;
    var u = norm(d.url);
    if (u) urlSet.add(u);
  });

  /* DOM 里现成的 audio / video / data-* */
  function scanDom() {
    var out = [];
    var nodes = document.querySelectorAll(
      'audio, video, source, [data-url], [data-src], [data-audio], [data-mp3]'
    );
    nodes.forEach(function (el) {
      var cands = [
        el.currentSrc,
        el.src,
        el.getAttribute && el.getAttribute('src'),
        el.getAttribute && el.getAttribute('data-url'),
        el.getAttribute && el.getAttribute('data-src'),
        el.getAttribute && el.getAttribute('data-audio'),
        el.getAttribute && el.getAttribute('data-mp3')
      ];
      cands.forEach(function (c) {
        var u = norm(c);
        if (u && !/\.(png|jpe?g|gif|webp|css|js|woff2?|svg|ico)(\?|#|$)/i.test(u)) {
          if (AUDIO_RE.test(u) || el.tagName === 'AUDIO' || el.tagName === 'VIDEO' || el.tagName === 'SOURCE') {
            out.push(u);
          }
        }
      });
    });
    return out;
  }

  /* 把 blob: 转成可上传的数据（在页面主世界做不到，这里也不行）
   * 所以遇到 blob 只做标记，交给后台尝试 fetch —— content script 的 fetch
   * 受页面 CSP 限制，这里只负责记录。 */
  function collect(onExtra) {
    var ordered = [];
    scanDom().forEach(function (u) {
      if (ordered.indexOf(u) < 0) ordered.push(u);
    });
    urlSet.forEach(function (u) {
      if (ordered.indexOf(u) < 0) ordered.push(u);
    });

    if (onExtra) {
      chrome.runtime.sendMessage({ type: 'CXH_TAB_AUDIO' }, function (r) {
        var extra = (r && r.urls) || [];
        var merged = ordered.slice();
        extra.forEach(function (u) {
          var n = norm(u);
          if (n && merged.indexOf(n) < 0) merged.push(n);
        });
        onExtra(merged);
      });
    }
    return ordered;
  }

  /* 找到每道题自己那块里的音频（用于逐题配对） */
  function audiosInside(node) {
    var out = [];
    if (!node) return out;
    node.querySelectorAll('audio, video, source, [data-url], [data-src]').forEach(function (el) {
      var c = el.currentSrc || el.src ||
        (el.getAttribute && (el.getAttribute('src') || el.getAttribute('data-url') || el.getAttribute('data-src')));
      var u = norm(c);
      if (u && out.indexOf(u) < 0) out.push(u);
    });
    return out;
  }

  return { scanDom: scanDom, collect: collect, audiosInside: audiosInside, norm: norm };
})();
