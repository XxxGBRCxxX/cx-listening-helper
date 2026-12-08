/* 工具栏弹窗控制台 */
(function () {
  var tabId = null;
  var isChaoxing = false;
  var state = null;

  var $ = function (id) { return document.getElementById(id); };

  var toastTimer = null;
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('on'); }, 1900);
  }

  function send(msg) {
    return new Promise(function (res) {
      chrome.runtime.sendMessage(msg, function (r) { res(r); });
    });
  }

  function toTab(msg) {
    return new Promise(function (res, rej) {
      if (tabId == null) return rej(new Error('没有 tab'));
      chrome.tabs.sendMessage(tabId, msg, function (r) {
        if (chrome.runtime.lastError) return rej(new Error(chrome.runtime.lastError.message));
        res(r);
      });
    });
  }

  /* ---------- 初始化 ---------- */
  async function init() {
    var tab = null;
    try {
      var tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      tab = tabs && tabs[0];
    } catch (e) {}

    if (!tab) {
      setPill('bad', '未就绪');
      $('target').textContent = '读不到当前标签页，关掉弹窗再开一次。';
      $('status').textContent = '扩展刚装好或刚更新时，需要刷新一下目标页面。';
      return;
    }

    tabId = tab.id;
    isChaoxing = /^https?:\/\/[^/]*chaoxing\.com\//i.test(tab.url || '');

    $('target').innerHTML = isChaoxing
      ? '当前页面：<b>' + escapeHtml(shortTitle(tab.title) || '学习通') + '</b>'
      : '当前页面不是学习通（<b>' + escapeHtml(hostOf(tab.url)) + '</b>），先打开听力页面。';

    setPill(isChaoxing ? 'ok' : 'warn', isChaoxing ? '已连接' : '未连接');

    if (!isChaoxing) {
      $('status').textContent = '打开学习通听力页面后，这里会显示进度。';
      $('status').className = 'status';
      return;
    }

    $('run').disabled = false;
    $('panel').disabled = false;

    try {
      var r = await send({ type: 'CXH_GET_STATE', tabId: tabId });
      if (r && r.state) render(r.state);
    } catch (e) {}

    // 读配置，判断 key 有没有配
    try {
      chrome.storage.local.get(['asrProvider', 'asrKey', 'aiProvider'], function (c) {
        if (c && c.asrProvider !== 'off' && !c.asrKey) {
          setPill('warn', '缺 Key');
          $('status').textContent = '还没配语音识别 key，点下面的「设置」填一下（或选「关闭识别」自己贴原文）。';
          $('status').className = 'status';
        }
      });
    } catch (e) {}
  }

  function hostOf(u) {
    try { return new URL(u).hostname; } catch (e) { return '未知'; }
  }
  function shortTitle(t) {
    return String(t || '').replace(/^\(\d+\)\s*/, '').slice(0, 28);
  }
  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function setPill(kind, text) {
    var p = $('pill');
    p.className = 'pill ' + (kind || '');
    p.textContent = text;
  }

  /* ---------- 渲染 ---------- */
  function render(s) {
    state = s;
    if (!s) return;

    var pct = Math.max(0, Math.min(100, s.pct || 0));
    var fill = $('fill');
    fill.style.width = pct + '%';
    fill.className = 'fill' + (s.kind === 'err' ? ' err' : (s.phase === 4 ? ' ok' : ''));

    var st = $('status');
    st.textContent = s.text || '准备就绪';
    st.className = 'status' + (s.kind === 'err' ? ' err' : '');

    document.querySelectorAll('.steps .s').forEach(function (n) {
      var i = Number(n.dataset.step);
      n.classList.toggle('on', s.running && s.phase === i);
      n.classList.toggle('done', s.phase > i || s.phase === 4);
    });

    var c = s.counts || {};
    $('nAudio').textContent = c.audios || 0;
    $('nQ').textContent = c.questions || 0;
    $('nAns').textContent = c.answered || 0;

    var run = $('run');
    if (s.running) {
      run.textContent = '取消';
      run.classList.add('warn');
      run.disabled = false;
    } else {
      run.textContent = '开始识别';
      run.classList.remove('warn');
      run.disabled = !isChaoxing;
    }

    $('applyAll').disabled = !(s.result && s.result.pairs && s.result.pairs.length);
    $('expTx').disabled = !(s.result && s.result.globalTranscript);
    $('dlAudio').disabled = !(s.result && s.result.audios && s.result.audios.length);

    if (s.result) renderAnswers(s.result);
  }

  function renderAnswers(result) {
    var box = $('answers');
    if (!result.pairs || !result.pairs.length) {
      box.innerHTML = '<div class="empty">没有题目</div>';
      return;
    }
    box.innerHTML = result.pairs.map(function (p) {
      var stem = p.questionMissing || !p.title ? '（无题干）' : p.title;
      return '<div class="line">' +
        '<span class="no">' + (p.index + 1) + '</span>' +
        '<span class="tt">' + escapeHtml(stem) + '</span>' +
        '<span class="an' + (p.answer ? '' : ' none') + '">' + escapeHtml(p.answer || '—') + '</span>' +
        '</div>';
    }).join('');
  }

  /* ---------- 事件 ---------- */
  $('run').onclick = async function () {
    if (!isChaoxing) return;
    if (state && state.running) {
      await send({ type: 'CXH_CANCEL', tabId: tabId });
      toast('已请求取消');
      return;
    }
    try {
      await toTab({ type: 'CXH_RUN_REMOTE' });
      $('run').textContent = '取消';
      $('run').classList.add('warn');
      toast('已开始，看进度');
    } catch (e) {
      toast('页面未就绪，刷新一下再试');
    }
  };

  $('panel').onclick = async function () {
    try {
      await toTab({ type: 'CXH_SHOW_PANEL' });
      window.close();
    } catch (e) { toast('面板唤不出，刷新页面'); }
  };

  $('applyAll').onclick = async function () {
    try {
      await toTab({ type: 'CXH_APPLY_ALL_REMOTE' });
      toast('已发送，看页面上有没有选中');
      window.close();
    } catch (e) { toast('页面未就绪'); }
  };

  $('expTx').onclick = async function () {
    var r = await send({ type: 'CXH_EXPORT_TEXT', tabId: tabId, kind: 'transcript' });
    if (r && r.ok) toast('已导出：' + r.filename);
    else toast('导出失败：' + ((r && r.error) || '还没结果'));
  };

  $('dlAudio').onclick = async function () {
    var r = await send({ type: 'CXH_DOWNLOAD_AUDIO', tabId: tabId });
    if (r && r.ok) toast('已下载 ' + r.saved + ' 个音频');
    else toast('下载失败：' + ((r && r.error) || '还没结果'));
  };

  $('app').onclick = function () {
    chrome.tabs.create({ url: chrome.runtime.getURL('app.html') });
    window.close();
  };
  $('options').onclick = function () {
    chrome.runtime.openOptionsPage();
    window.close();
  };

  /* 后台推送 */
  chrome.runtime.onMessage.addListener(function (msg) {
    if (msg && msg.type === 'CXH_STATE' && (tabId == null || msg.tabId === tabId)) {
      render(msg.state);
    }
  });

  // 版本号跟着 manifest 走，别在 HTML 里写死
  try {
    var mf = chrome.runtime.getManifest();
    if (mf && mf.version && $('ver')) $('ver').textContent = 'v' + mf.version;
  } catch (e) {}

  init();
})();
