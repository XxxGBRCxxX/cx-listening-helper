/* 题目提取 + 选项点击
 *
 * 针对超星考试页（mooc1.chaoxing.com/exam-ans/exam/test/...）实测结构：
 *
 *   <div class="questionLi">                          ← 大题容器
 *     <div class="reading_answer">                    ← 一个小问
 *       <div class="reader_answer_tit">(1)<span class="read_type">(单选题)</span>
 *         <p><iframe class="ans-insertaudio-module"
 *                    filename="Q1-1.mp3"
 *                    data="<objectid>">[音频]</iframe></p>
 *       </div>
 *       <input type="hidden" id="answer...">          ← 学生作答，不是标准答案
 *       <div class="stem_answer">                     ← ★ 选项组
 *         <div class="clearfix hoverDiv" onclick="addChoice(this)">
 *           <span data="C" class="num_option fl">A</span>   ← data=真实编号，显示字母可被打乱
 *           <div class="fl answer_p"><p>选项正文</p></div>
 *         </div>
 *         ...
 *       </div>
 *     </div>
 *   </div>
 *
 * 三个要点：
 *   1) 选项字母是独立徽标元素，正文里没有字母前缀
 *   2) 音频是 iframe，真正的 mp3 在 iframe 内部（同源，可直接读 contentDocument）
 *   3) span 上的 data 才是真实选项编号，显示字母可能被打乱 —— 点选只能按「显示顺序」点
 */
window.__CXH_EXTRACT = (function () {
  /* 选项组容器，超星的 .stem_answer 排最前 */
  var CLASS_GROUP_SELS = [
    '.stem_answer',
    'ul.Zy_ulTop',
    'ul.answerList',
    '.Zy_ulTop',
    '.answerList',
    'ul.mark_letter',
    'ol.Zy_ulTop',
    'ul[class*="answerLi"]',
    'ul[class*="zy_ul"]',
    'ul[class*="option"]'
  ];

  var WATERMARK_RE = /watermark|WaterMark|maskDiv|mask_div|screen-mask|screenshot/i;
  var LETTERS = 'ABCDEFGH';
  var lastStrategy = '';
  var lastAnchors = [];

  /* ---------------- 文字工具 ---------------- */

  /* 我们自己注入到页面上的节点（「显示文字」按钮、译文框、面板宿主）。
   * 这些必须从取文字里排除：TreeWalker 不跳过 display:none 的节点，
   * 一旦混进来，题干就会变成「显示文字 EN Twenty three. What is ...」。 */
  var OWN_UI_SEL = '[data-cxh],.cxh-tx-box,.cxh-tx-btn,#__cxh_host';

  function inOwnUi(node) {
    var el = node && node.nodeType === 3 ? node.parentNode : node;
    if (!el || !el.closest) return false;
    try { return !!el.closest(OWN_UI_SEL); } catch (e) { return false; }
  }

  function cleanText(root) {
    if (!root) return '';
    var c = root.cloneNode(true);
    c.querySelectorAll('script,style,noscript,img,audio,video,canvas,svg,iframe,' + OWN_UI_SEL)
      .forEach(function (n) { n.remove(); });
    var t = (c.innerText || c.textContent || '').replace(/\u00a0/g, ' ');
    return t.replace(/[ \t]+/g, ' ').trim();
  }

  function isJunk(s) {
    if (!s) return true;
    if (/^\d{10,14}$/.test(s)) return true;
    if (/^[\u4e00-\u9fa5]{2,4}\s*\d{10,14}$/.test(s)) return true;
    if (/^(姓名|学号|题量|满分|考试时间|剩余时间|答题卡|标记|整卷预览)\s*[：: ]/.test(s)) return true;
    if (/^\[(音频|视频|图片|附件)\]$/.test(s)) return true;
    if (/^[\s\d\-\/:：年月日]+$/.test(s)) return true;
    return false;
  }

  function isHeaderFragment(s) {
    if (!s) return false;
    if (/^[（(]\s*\d+\s*[)）]/.test(s)) return true;
    if (/^[（(]\s*(单选题|多选题|判断题|填空题|听力题|简答题|材料题|阅读理解)/.test(s)) return true;
    if (/^\d+\s*[\.、．]\s*[（(]?\s*(单选题|多选题|判断题|填空题|听力题|简答题|材料题)/.test(s)) return true;
    if (/^\d+\s*[\.、．]\s*$/.test(s)) return true;
    if (/^[一二三四五六七八九十]+\s*、/.test(s)) return true;
    return false;
  }

  function typeOf(s) {
    var m = String(s || '').match(/(单选题|多选题|判断题|填空题|听力题|简答题|材料题)/);
    return m ? m[1] : '';
  }

  function comesBefore(a, b) {
    if (!a || !b || a === b) return false;
    try { return !!(a.compareDocumentPosition(b) & 4); } catch (e) { return false; }
  }

  function isWatermark(node) {
    var el = node.nodeType === 3 ? node.parentNode : node;
    for (var i = 0; i < 9 && el && el !== document.body; i++, el = el.parentNode) {
      var c = el.className;
      if (c && typeof c === 'string' && WATERMARK_RE.test(c)) return true;
      if (el.id && WATERMARK_RE.test(el.id)) return true;
    }
    return false;
  }

  /* ---------------- 选项文本 ---------------- */

  function optionText(row) {
    if (!row) return '';
    var c = row.cloneNode(true);

    // 我们自己插进来的东西（译文框、按钮）一律不算选项内容
    c.querySelectorAll(OWN_UI_SEL).forEach(function (n) { n.remove(); });

    // 删掉「独立字母徽标」：整个元素只剩一个大写字母
    Array.prototype.slice.call(c.querySelectorAll('*')).forEach(function (el) {
      var t = (el.textContent || '').replace(/\s+/g, '');
      if (/^[A-H]$/.test(t)) el.remove();
    });

    var t = (c.innerText || c.textContent || '').replace(/\u00a0/g, ' ');
    t = t.replace(/[ \t]+/g, ' ').trim();
    t = t.replace(/^\s*[A-H]\s*[\.、\)．：:]\s*/, '');
    return t.replace(/\s+/g, ' ').trim();
  }

  /* 超星会把选项顺序打乱：显示字母 ≠ 真实编号，真实编号在 span[data] 上 */
  function optionRealId(row) {
    var s = row && row.querySelector('[data]');
    return s ? (s.getAttribute('data') || '') : '';
  }

  /* ---------------- 三种选项组探测 ---------------- */

  function rowsOf(container) {
    var kids = Array.prototype.slice.call(container.children || []);
    var rows = kids.filter(function (k) { return /^(LI|DIV|P|DD|TR|LABEL)$/i.test(k.tagName); });
    rows = rows.filter(function (r) { return cleanText(r).length > 0; });
    return rows.length >= 2 ? rows : [];
  }

  function classBasedGroups() {
    for (var i = 0; i < CLASS_GROUP_SELS.length; i++) {
      var found = Array.prototype.slice.call(document.querySelectorAll(CLASS_GROUP_SELS[i]))
        .filter(function (el) { return rowsOf(el).length >= 2; });
      if (!found.length) continue;

      found = found.filter(function (el) {
        return !found.some(function (o) { return o !== el && o.contains(el); });
      });
      return found.map(function (el) { return { anchor: el, rows: rowsOf(el) }; });
    }
    return [];
  }

  function badgeBasedGroups() {
    var all = document.querySelectorAll('span,em,i,b,strong,div,label,p,a,td');
    var byParent = new Map();

    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el.children && el.children.length) continue;
      var t = (el.textContent || '').replace(/\s+/g, '');
      if (t.length !== 1 || LETTERS.indexOf(t) < 0) continue;

      var row = el.parentElement;
      if (!row) continue;
      var group = row.parentElement;
      if (!group) continue;

      var arr = byParent.get(group);
      if (!arr) { arr = []; byParent.set(group, arr); }
      if (arr.some(function (x) { return x.row === row; })) continue;
      arr.push({ row: row, letter: t });
    }

    var out = [];
    byParent.forEach(function (rows, group) {
      if (rows.length < 2 || rows.length > LETTERS.length) return;
      rows.sort(function (a, b) { return a.letter.charCodeAt(0) - b.letter.charCodeAt(0); });
      var seq = rows.map(function (r) { return r.letter; }).join('');
      if (seq !== LETTERS.slice(0, rows.length)) return;

      var rowEls = rows.map(function (r) { return r.row; });
      if (rowEls.some(function (r) { return cleanText(r).length < 2; })) return;

      out.push({ anchor: group, rows: rowEls });
    });

    out = out.filter(function (g) {
      return !out.some(function (o) { return o !== g && o.anchor !== g.anchor && g.anchor.contains(o.anchor); });
    });
    out.sort(function (a, b) { return comesBefore(a.anchor, b.anchor) ? -1 : 1; });
    return out;
  }

  function prefixBasedGroups() {
    var byParent = new Map();
    Array.prototype.slice.call(document.querySelectorAll('li,div,p,label')).forEach(function (el) {
      if (!/^\s*[A-H]\s*[\.、\)．：:]/.test(cleanText(el))) return;
      var p = el.parentElement;
      if (!p) return;
      var arr = byParent.get(p);
      if (!arr) { arr = []; byParent.set(p, arr); }
      arr.push(el);
    });

    var out = [];
    byParent.forEach(function (rows, group) {
      if (rows.length < 2) return;
      out.push({ anchor: group, rows: rows });
    });
    out.sort(function (a, b) { return comesBefore(a.anchor, b.anchor) ? -1 : 1; });
    return out;
  }

  function optionGroups() {
    var g = classBasedGroups();
    if (g.length) { lastStrategy = 'class'; return g; }

    g = badgeBasedGroups();
    if (g.length) { lastStrategy = 'badge'; return g; }

    g = prefixBasedGroups();
    if (g.length) { lastStrategy = 'prefix'; return g; }

    lastStrategy = 'none';
    return [];
  }

  /* ---------------- 取锚点之间的文字 ---------------- */

  function fragmentsBetween(prevEl, endEl) {
    var out = [];
    var walker;
    try {
      walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
    } catch (e) { return out; }

    var n;
    while ((n = walker.nextNode())) {
      if (endEl && comesBefore(endEl, n)) break;
      if (prevEl && !comesBefore(prevEl, n)) continue;
      if (!n.nodeValue) continue;
      if (inOwnUi(n)) continue;
      var t = n.nodeValue.replace(/\s+/g, ' ').trim();
      if (!t || isJunk(t)) continue;
      var p = n.parentNode;
      var tag = p ? (p.nodeName || '').toLowerCase() : '';
      if (tag === 'script' || tag === 'style' || tag === 'audio' || tag === 'video') continue;
      if (isWatermark(n)) continue;
      if (out.length && out[out.length - 1] === t) continue;
      out.push(t);
    }
    return out;
  }

  function stemOf(frags) {
    var stem = [];
    for (var i = frags.length - 1; i >= 0; i--) {
      if (isHeaderFragment(frags[i])) break;
      stem.unshift(frags[i]);
      if (stem.length >= 6) break;
    }
    return stem.join(' ').replace(/\s+/g, ' ').trim();
  }

  function headerTypeOf(frags) {
    for (var i = frags.length - 1; i >= 0; i--) {
      var t = typeOf(frags[i]);
      if (t) return t;
    }
    return '';
  }

  /* ---------------- 音频 ---------------- */

  function audioSrc(a) {
    var s = a.currentSrc || a.getAttribute('src');
    if (!s) {
      var src = a.querySelector && a.querySelector('source');
      if (src) s = src.src || src.getAttribute('src');
    }
    return s || '';
  }

  /* 超星的音频 iframe 与考试页同源，可以直接读它内部的 <audio><source> */
  function readIframeAudio(f) {
    try {
      var d = f.contentDocument;
      if (!d) return '';
      var s = d.querySelector('audio source') || d.querySelector('source');
      if (s) {
        var u = s.src || s.getAttribute('src') || '';
        if (u) return u;
      }
      var a = d.querySelector('audio');
      if (a) return a.currentSrc || a.src || '';
    } catch (e) {}
    return '';
  }

  function isAudioIframe(f) {
    var cls = f.className || '';
    var mod = f.getAttribute('module') || '';
    var src = f.getAttribute('src') || '';
    if (/ans-insertaudio/i.test(cls)) return true;
    if (/_insertaudio/i.test(mod)) return true;
    if (/\/module\/audioplay/i.test(src)) return true;
    if (f.getAttribute('filename') || f.getAttribute('fileName')) return true;
    return false;
  }

  /* 返回按文档顺序排好的音频锚点：<audio>/<video> 与超星音频 iframe 都算 */
  function audioAnchors() {
    var out = [];

    Array.prototype.slice.call(document.querySelectorAll('audio, video')).forEach(function (a) {
      var s = audioSrc(a);
      if (s) out.push({ el: a, url: s, name: '', objectid: '' });
    });

    Array.prototype.slice.call(document.querySelectorAll('iframe')).forEach(function (f) {
      if (!isAudioIframe(f)) return;
      var name = f.getAttribute('filename') || f.getAttribute('fileName') || '';
      var oid = f.getAttribute('data') || '';
      out.push({ el: f, url: readIframeAudio(f), name: name, objectid: oid });
    });

    out.sort(function (a, b) { return comesBefore(a.el, b.el) ? -1 : 1; });
    lastAnchors = out;
    return out;
  }

  /* ---------------- 主入口 ---------------- */

  /* 同一个 anchor 可能被两套选择器重复收进来，按 url / objectid 去重 */
  function uniqAudios(list) {
    var seen = {};
    var out = [];
    (list || []).forEach(function (a) {
      if (!a) return;
      var k = a.url || a.objectid || a.name;
      if (!k || seen[k]) return;
      seen[k] = 1;
      out.push(a);
    });
    return out;
  }

  function questions() {
    var groups = optionGroups();
    var anchors = audioAnchors();

    /* 子题容器存在时，只认 .reading_answer 里的音频。
     * 真实页面把整段 passage 的播放器放在大题头部（.mark_name 里），
     * 不排掉的话它会被算进第一题的窗口，公共材料就永远进不了 commonTranscript。 */
    var scoped = anchors.filter(function (a) {
      try { return !!(a.el && a.el.closest && a.el.closest('.reading_answer')); }
      catch (e) { return false; }
    });
    if (scoped.length) anchors = scoped;
    var out = [];
    var prevAnchor = null;
    var lastAudio = null;

    groups.forEach(function (g, i) {
      var frags = fragmentsBetween(prevAnchor, g.anchor);

      var windowAudios = anchors.filter(function (a) {
        if (prevAnchor && !comesBefore(prevAnchor, a.el)) return false;
        return comesBefore(a.el, g.anchor);
      });

      // 一道题可能挂两段音频（Q1-1、Q1-2），窗口里的全要，不能只留最后一个
      var list = windowAudios.length
        ? windowAudios
        : (lastAudio ? [lastAudio] : []);
      if (windowAudios.length) lastAudio = windowAudios[windowAudios.length - 1];

      var options = g.rows.map(optionText);
      var realIds = g.rows.map(optionRealId);
      var stem = stemOf(frags);

      out.push({
        index: i,
        node: g.anchor,
        title: stem,
        questionMissing: !stem,
        type: headerTypeOf(frags),
        options: options,
        realIds: realIds,
        audios: uniqAudios(list).map(function (a) {
          return { url: a.url || '', name: a.name || '', objectid: a.objectid || '' };
        })
      });

      prevAnchor = g.anchor;
    });

    return out;
  }

  /* ---------------- 点选 ---------------- */

  function isSelected(row) {
    if (!row) return false;
    if (row.querySelector('input[type=radio]:checked, input[type=checkbox]:checked')) return true;
    var cls = row.className || '';
    if (typeof cls === 'string' && /(^|\s)(cur|checked|selected|active|on)(\s|$)/i.test(cls)) return true;
    if (row.getAttribute('aria-checked') === 'true') return true;
    return false;
  }

  function humanClick(el) {
    var r = el.getBoundingClientRect();
    var x = r.left + r.width / 2 + (Math.random() - 0.5) * 6;
    var y = r.top + r.height / 2 + (Math.random() - 0.5) * 6;
    var base = { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y };
    ['pointerover', 'mouseover', 'pointerdown', 'mousedown', 'pointerup', 'mouseup'].forEach(function (t) {
      try {
        if (t.indexOf('pointer') === 0) el.dispatchEvent(new PointerEvent(t, base));
        else el.dispatchEvent(new MouseEvent(t, base));
      } catch (e) {}
    });
    el.click();
  }

  function applyOption(qIndex, optIndex) {
    var groups = optionGroups();
    var g = groups[qIndex];
    if (!g) return { ok: false, reason: '第 ' + (qIndex + 1) + ' 题没找到' };

    var row = g.rows[optIndex];
    if (!row) return { ok: false, reason: '第 ' + (qIndex + 1) + ' 题没有第 ' + (optIndex + 1) + ' 个选项' };

    if (isSelected(row)) return { ok: true, already: true };

    var input = row.querySelector('input[type=radio], input[type=checkbox]');
    var label = row.querySelector('label');

    if (input) { input.click(); if (isSelected(row)) return { ok: true }; }
    if (label) { label.click(); if (isSelected(row)) return { ok: true }; }
    humanClick(row);
    if (isSelected(row)) return { ok: true };

    humanClick(row.querySelector('span,div,a') || row);
    return { ok: isSelected(row), reason: isSelected(row) ? '' : '点不动，可能被页面脚本拦了' };
  }

  function scrollToQuestion(qIndex) {
    var groups = optionGroups();
    var g = groups[qIndex];
    if (g) g.anchor.scrollIntoView({ block: 'center' });
  }

  /* ---------------- 诊断 ---------------- */

  function diagnose() {
    var groups = optionGroups();
    var anchors = lastAnchors.length ? lastAnchors : audioAnchors();
    var qs = questions();

    return {
      strategy: lastStrategy,
      optionGroups: groups.length,
      audioAnchors: anchors.length,
      audioResolved: anchors.filter(function (a) { return !!a.url; }).length,
      audioPending: anchors.filter(function (a) { return !a.url && !!a.objectid; }).length,
      anchors: anchors.slice(0, 12).map(function (a) {
        return (a.name || (a.url ? a.url.split('/').pop().split('?')[0] : '(无名)')) +
               (a.url ? '' : (a.objectid ? ' [待解析 ' + a.objectid.slice(0, 8) + ']' : ' [无地址]'));
      }),
      items: qs.map(function (q) {
        return {
          n: q.index + 1,
          type: q.type,
          title: (q.title || '').slice(0, 60) || '(无题干)',
          options: q.options.length,
          first: (q.options[0] || '').slice(0, 40),
          audio: q.audios[0]
            ? (q.audios[0].name || q.audios[0].url.split('/').pop().split('?')[0] || '(未解析)')
            : '(无)'
        };
      })
    };
  }

  return {
    questions: questions,
    applyOption: applyOption,
    cleanText: cleanText,
    scrollToQuestion: scrollToQuestion,
    diagnose: diagnose,
    optionGroups: optionGroups,
    audioAnchors: audioAnchors
  };
})();
