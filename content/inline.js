/* 页面上把听力播放器换成文字（可在英文 / 中文之间点按切换）
 *
 * 超星的音频是嵌在题目里的 iframe，这里在它后面插一个「显示文字」按钮：
 *   - 点按钮：隐藏 iframe，原地显示转写文本（"把听力替换成文本"）
 *   - 点文本：英文 ↔ 中文 切换
 *   - 再点按钮：恢复播放器
 */
window.__CXH_INLINE = (function () {
  var CSS_ID = '__cxh_inline_css';
  var records = [];      // { iframe, btn, box, en, zh, lang, open, key }
  var byKey = {};

  var CSS = [
    '.cxh-tx-btn{display:inline-block;margin:2px 6px 2px 4px;padding:2px 10px;',
    'font:12px/1.7 -apple-system,"Microsoft YaHei",sans-serif;color:#1d4ed8;',
    'background:#eef4ff;border:1px solid #c7d7fe;border-radius:999px;cursor:pointer;',
    'vertical-align:middle;user-select:none;white-space:nowrap}',
    '.cxh-tx-btn:hover{background:#dbe7ff}',
    '.cxh-tx-btn.on{background:#1d4ed8;color:#fff;border-color:#1d4ed8}',
    '.cxh-tx-box{display:none;margin:6px 0 10px;padding:10px 12px;background:#f8fafc;',
    'border:1px solid #dbe3ec;border-left:3px solid #1d4ed8;border-radius:6px;',
    'font:13px/1.8 -apple-system,"Microsoft YaHei",sans-serif;color:#1f2328;',
    'white-space:pre-wrap;word-break:break-word;cursor:pointer;max-width:100%;box-sizing:border-box}',
    '.cxh-tx-box:hover{background:#f1f5fb}',
    '.cxh-tx-box .cxh-lang{float:right;font-size:11px;color:#6e7781;background:#fff;',
    'border:1px solid #e1e7ee;border-radius:4px;padding:0 6px;margin:-2px 0 4px 8px;cursor:pointer}',
    '.cxh-tx-box .cxh-lang.zh{color:#1d4ed8;border-color:#c7d7fe;background:#eef4ff}',
    '.cxh-tx-box .cxh-empty{color:#8c959f;font-style:italic}'
  ].join('');

  function ensureStyle() {
    if (document.getElementById(CSS_ID)) return;
    var s = document.createElement('style');
    s.id = CSS_ID;
    s.textContent = CSS;
    document.documentElement.appendChild(s);
  }

  function currentText(rec) {
    if (rec.lang === 'zh') return rec.zh || '';
    return rec.en || '';
  }

  function paint(rec) {
    if (!rec.box) return;
    rec.box.textContent = '';

    var tag = document.createElement('span');
    tag.className = 'cxh-lang' + (rec.lang === 'zh' ? ' zh' : '');
    tag.textContent = rec.lang === 'zh' ? '中文' : 'EN';
    tag.title = rec.zh ? '点击切换中英文' : '还没有译文';
    rec.box.appendChild(tag);

    var body = currentText(rec);
    if (body) {
      rec.box.appendChild(document.createTextNode(body));
    } else {
      var em = document.createElement('span');
      em.className = 'cxh-empty';
      em.textContent = '（这段没有转写出内容）';
      rec.box.appendChild(em);
    }
  }

  function setOpen(rec, open) {
    rec.open = !!open;
    if (rec.btn) {
      rec.btn.classList.toggle('on', rec.open);
      rec.btn.textContent = rec.open ? '收起文字' : '显示文字';
    }
    if (rec.box) rec.box.style.display = rec.open ? 'block' : 'none';
    // 把听力换成文本：显示文字时把播放器藏起来
    if (rec.iframe) rec.iframe.style.display = rec.open ? 'none' : '';
    if (rec.open) paint(rec);
  }

  function build(rec) {
    var iframe = rec.iframe;

    var btn = document.createElement('span');
    btn.className = 'cxh-tx-btn';
    btn.textContent = '显示文字';
    btn.setAttribute('data-cxh', 'btn');
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(rec, !rec.open);
    });

    if (iframe && iframe.parentNode) {
      iframe.parentNode.insertBefore(btn, iframe.nextSibling);
    } else {
      return null;
    }

    var box = document.createElement('div');
    box.className = 'cxh-tx-box';
    box.setAttribute('data-cxh', 'box');
    box.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      if (!rec.zh) return;
      rec.lang = rec.lang === 'zh' ? 'en' : 'zh';
      paint(rec);
    });

    // 插到题目块后面（别塞进 <p>，否则浏览器会把段落拆开）
    var block = null;
    try { block = iframe.closest('.reader_answer_tit'); } catch (e) {}
    if (!block) { try { block = iframe.closest('p'); } catch (e) {} }
    if (!block) block = iframe.parentElement;

    if (block && block.parentNode) {
      block.parentNode.insertBefore(box, block.nextSibling);
    } else if (iframe.parentNode) {
      iframe.parentNode.appendChild(box);
    }

    rec.btn = btn;
    rec.box = box;
    paint(rec);
    return rec;
  }

  function remove(rec) {
    if (rec.btn && rec.btn.parentNode) rec.btn.parentNode.removeChild(rec.btn);
    if (rec.box && rec.box.parentNode) rec.box.parentNode.removeChild(rec.box);
    if (rec.iframe) rec.iframe.style.display = '';
  }

  function clear() {
    records.forEach(remove);
    records = [];
    byKey = {};
  }

  /**
   * list: [{ iframe, key, name, en, zh }]
   */
  function mount(list) {
    ensureStyle();

    // 已挂过的按 key 更新内容，不重建
    var seen = {};
    (list || []).forEach(function (item) {
      if (!item || !item.iframe) return;
      var key = String(item.key || '');
      seen[key] = true;

      var rec = byKey[key];
      if (rec && rec.iframe === item.iframe) {
        rec.en = item.en || rec.en;
        if (item.zh) rec.zh = item.zh;
        paint(rec);
        return;
      }

      if (rec) remove(rec);

      rec = { iframe: item.iframe, key: key, en: item.en || '', zh: item.zh || '', lang: 'en', open: false };
      if (build(rec)) {
        byKey[key] = rec;
        records.push(rec);
      }
    });

    // 已经不存在的移除
    records.slice().forEach(function (rec) {
      if (!seen[rec.key]) {
        remove(rec);
        records.splice(records.indexOf(rec), 1);
        delete byKey[rec.key];
      }
    });
  }

  /* 只更新译文，不改变展开状态 */
  function setTranslation(key, zh) {
    var rec = byKey[String(key)];
    if (!rec || !zh) return;
    rec.zh = zh;
    paint(rec);
  }

  function openAll(lang) {
    records.forEach(function (rec) {
      if (lang) rec.lang = lang;
      setOpen(rec, true);
    });
  }

  function closeAll() {
    records.forEach(function (rec) { setOpen(rec, false); });
  }

  function count() { return records.length; }

  return {
    mount: mount,
    setTranslation: setTranslation,
    openAll: openAll,
    closeAll: closeAll,
    clear: clear,
    count: count
  };
})();
