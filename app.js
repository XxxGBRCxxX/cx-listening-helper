/* 控制台 */
(function () {
  var FIELDS = [
    'asrProvider', 'asrBase', 'asrKey', 'asrModel', 'asrLang',
    'aiProvider', 'aiBase', 'aiKey', 'aiModel',
    'autoApplyDelay', 'downloadFolder',
    'translateLang', 'speakerStyle', 'trBase', 'trKey', 'trModel'
  ];
  var CHECKS = ['autoShow', 'keepTab', 'autoApply', 'translate'];

  var PRESETS_ASR = {
    siliconflow: {
      asrProvider: 'openai',
      asrBase: 'https://api.siliconflow.cn/v1',
      asrModel: 'FunAudioLLM/SenseVoiceSmall',
      asrLang: ''
    },
    openai: {
      asrProvider: 'openai',
      asrBase: 'https://api.openai.com/v1',
      asrModel: 'whisper-1',
      asrLang: 'en'
    },
    groq: {
      asrProvider: 'openai',
      asrBase: 'https://api.groq.com/openai/v1',
      asrModel: 'whisper-large-v3',
      asrLang: 'en'
    },
    dashscope: {
      asrProvider: 'dashscope',
      asrBase: '',
      asrModel: 'qwen3-asr-flash',
      asrLang: ''
    },
    off: { asrProvider: 'off' }
  };

  var PRESETS_AI = {
    deepseek: { aiProvider: 'deepseek', aiBase: 'https://api.deepseek.com', aiModel: 'deepseek-chat' },
    openai: { aiProvider: 'openai', aiBase: 'https://api.openai.com/v1', aiModel: 'gpt-4o-mini' },
    siliconflow: { aiProvider: 'openai', aiBase: 'https://api.siliconflow.cn/v1', aiModel: 'Qwen/Qwen2.5-7B-Instruct' },
    web: { aiProvider: 'web', aiBase: '', aiModel: '' }
  };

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
      chrome.runtime.sendMessage(msg, function (r) {
        if (chrome.runtime.lastError) return res(null);
        res(r);
      });
    });
  }

  /* ---------------- 导航 ---------------- */
  document.querySelectorAll('nav button').forEach(function (b) {
    b.onclick = function () {
      document.querySelectorAll('nav button').forEach(function (x) { x.classList.remove('on'); });
      document.querySelectorAll('.page').forEach(function (x) { x.classList.remove('on'); });
      b.classList.add('on');
      var p = $('page-' + b.dataset.page);
      if (p) p.classList.add('on');
      if (b.dataset.page === 'hist') loadHistory();
      if (b.dataset.page === 'home') loadOverview();
    };
  });

  /* ---------------- 读写配置 ---------------- */
  function readForm() {
    var out = {};
    FIELDS.forEach(function (k) {
      var el = $(k);
      if (el) out[k] = el.value.trim();
    });
    CHECKS.forEach(function (k) {
      var el = $(k);
      if (el) out[k] = el.checked;
    });
    return out;
  }

  function cfgForTest() {
    var f = readForm();
    return {
      asrProvider: f.asrProvider, asrBase: f.asrBase, asrKey: f.asrKey,
      asrModel: f.asrModel, asrLang: f.asrLang,
      aiProvider: f.aiProvider, aiBase: f.aiBase, aiKey: f.aiKey, aiModel: f.aiModel,
      translate: f.translate,
      translateLang: f.translateLang, speakerStyle: f.speakerStyle,
      trBase: f.trBase, trKey: f.trKey, trModel: f.trModel,
      keepTab: f.keepTab
    };
  }

  function save() {
    var out = readForm();
    chrome.storage.local.set(out, function () {
      toast('已保存');
      loadOverview();
    });
  }

  function loadConfig() {
    chrome.storage.local.get(FIELDS.concat(CHECKS), function (c) {
      FIELDS.forEach(function (k) {
        var el = $(k);
        if (el && c[k] != null) el.value = c[k];
      });
      CHECKS.forEach(function (k) {
        var el = $(k);
        if (el) el.checked = !!c[k];
      });

      if (!c.asrProvider) {
        $('asrProvider').value = 'openai';
        $('asrBase').value = 'https://api.siliconflow.cn/v1';
        $('asrModel').value = 'FunAudioLLM/SenseVoiceSmall';
      }
      if (!c.aiProvider) {
        $('aiProvider').value = 'deepseek';
        $('aiBase').value = 'https://api.deepseek.com';
        $('aiModel').value = 'deepseek-chat';
      }
      if (!c.translateLang) $('translateLang').value = '简体中文';
      if (!c.speakerStyle) $('speakerStyle').value = 'auto';
      if (c.autoApplyDelay == null) $('autoApplyDelay').value = '3';
      if (!c.downloadFolder) $('downloadFolder').value = '学习通听力';

      loadOverview();
    });
  }

  /* ---------------- 概览 ---------------- */
  function loadOverview() {
    chrome.storage.local.get(FIELDS.concat(CHECKS).concat(['cxhHistory', 'cxhCache']), function (c) {
      // ASR
      var p = c.asrProvider || 'openai';
      var label = p === 'off' ? '已关闭' : p === 'dashscope' ? '阿里云百炼' : 'OpenAI 兼容';
      $('ovAsr').textContent = label;
      $('ovAsrSub').textContent = p === 'off' ? '手动贴原文' : (c.asrModel || '未选模型') + (c.asrKey ? ' · 已填 key' : ' · 缺 key');

      // AI
      var ap = c.aiProvider || 'deepseek';
      var al = ap === 'web' ? 'DeepSeek 网页版' : ap === 'deepseek' ? 'DeepSeek API' : 'OpenAI 兼容';
      $('ovAi').textContent = al;
      $('ovAiSub').textContent = ap === 'web' ? '免 key' : (c.aiModel || '未选模型') + (c.aiKey ? ' · 已填 key' : ' · 缺 key');

      // 历史
      var h = c.cxhHistory || [];
      $('ovHist').textContent = h.length;

      // 概览里的模式提示
      var pa = $('ovAsrSub');
      if (pa && c.translate) pa.textContent += ' · 翻译开';

      var STYLE_NAME = { auto: '名字优先', gender: '只用男女', off: '不标注' };
      var trLine = (c.translate ? '自动开' : '自动关') +
        ' · ' + (c.translateLang || '简体中文') +
        ' · ' + (STYLE_NAME[c.speakerStyle] || '名字优先');

      var last = $('ovLast');
      if (!h.length) {
        last.innerHTML =
          '<div class="kv"><span class="k">还没有记录</span><span class="v">—</span></div>' +
          kv('翻译', trLine);
        return;
      }
      var r = h[0];
      var ans = (r.answers || []).map(function (x) { return x.i + ':' + (x.a || '?'); }).join('  ');
      last.innerHTML =
        kv('时间', new Date(r.ts).toLocaleString('zh-CN')) +
        kv('题量', r.count + ' 题 · 答出 ' + r.answered + ' 题') +
        kv('答案', ans || '—') +
        kv('翻译', trLine) +
        kv('转写缓存', ((Object.keys(c.cxhCache || {}).length) || 0) + ' 条');
    });
  }

  function kv(k, v) {
    return '<div class="kv"><span class="k">' + esc(k) + '</span><span class="v">' + esc(v) + '</span></div>';
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  /* ---------------- 预设 ---------------- */
  function applyPreset(map, key) {
    var obj = map[key];
    if (!obj) return;
    Object.keys(obj).forEach(function (k) {
      var el = $(k);
      if (!el) return;
      el.value = obj[k];
      el.style.transition = 'background .4s';
      el.style.background = '#eef4ff';
      setTimeout(function () { el.style.background = ''; }, 620);
    });
    toast('已套用预设，记得填 key 后保存');
  }

  document.querySelectorAll('.presets button[data-p]').forEach(function (b) {
    b.onclick = function () { applyPreset(PRESETS_ASR, b.dataset.p); };
  });
  document.querySelectorAll('.presets button[data-a]').forEach(function (b) {
    b.onclick = function () { applyPreset(PRESETS_AI, b.dataset.a); };
  });

  /* ---------------- 测试 ---------------- */
  function showResult(id, kind, text) {
    var el = $(id);
    el.className = 'result on ' + kind;
    el.textContent = text;
  }

  $('testAsr').onclick = async function () {
    var btn = this;
    btn.disabled = true;
    showResult('asrResult', 'run', '测试中…（会发一段 1 秒静音，验证 key / 模型 / 网络连通）');
    try {
      var r = await send({ type: 'CXH_TEST_ASR', cfg: cfgForTest() });
      if (!r) return showResult('asrResult', 'err', '后台没响应，重新加载扩展再试');
      if (r.ok) {
        showResult('asrResult', 'ok', '✓ 连通正常\n耗时 ' + r.ms + ' ms\n返回：' + r.text);
      } else {
        showResult('asrResult', 'err', '✗ ' + r.error);
      }
    } catch (e) {
      showResult('asrResult', 'err', '✗ ' + e.message);
    } finally {
      btn.disabled = false;
    }
  };

  $('testAi').onclick = async function () {
    var btn = this;
    btn.disabled = true;
    showResult('aiResult', 'run', '测试中…（网页版会开标签页，可能要 30 秒）');
    try {
      var r = await send({ type: 'CXH_TEST_AI', cfg: cfgForTest() });
      if (!r) return showResult('aiResult', 'err', '后台没响应，重新加载扩展再试');
      if (r.ok) {
        showResult('aiResult', 'ok', '✓ 连通正常\n耗时 ' + r.ms + ' ms\n模型回：' + r.text);
      } else {
        showResult('aiResult', 'err', '✗ ' + r.error);
      }
    } catch (e) {
      showResult('aiResult', 'err', '✗ ' + e.message);
    } finally {
      btn.disabled = false;
    }
  };

  $('clearCache').onclick = async function () {
    await send({ type: 'CXH_CLEAR_CACHE' });
    showResult('asrResult', 'ok', '✓ 转写缓存已清空（下次会重新花钱转写）');
    loadOverview();
  };

  /* ---------------- 保存按钮 ---------------- */
  $('saveAsr').onclick = save;
  $('saveAi').onclick = save;
  $('saveMisc').onclick = save;
  $('saveTr').onclick = save;

  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      save();
    }
  });

  /* ---------------- 历史 ---------------- */
  function loadHistory() {
    chrome.storage.local.get(['cxhHistory'], function (c) {
      var list = c.cxhHistory || [];
      var box = $('histList');
      if (!list.length) {
        box.innerHTML = '<div class="hint">还没有记录。</div>';
        return;
      }
      box.innerHTML = list.map(function (r) {
        var ans = (r.answers || []).map(function (x) {
          return x.i + ':' + '<em>' + esc(x.a || '?') + '</em>';
        }).join('  ');
        return '<div class="rec">' +
          '<div class="t"><b>' + new Date(r.ts).toLocaleString('zh-CN') + '</b>' +
          '<span class="badge">' + r.count + ' 题</span>' +
          '<span>答出 ' + r.answered + ' 题</span></div>' +
          '<div class="ans">' + (ans || '—') + '</div>' +
          (r.snippet ? '<div class="snip">' + esc(r.snippet) + '</div>' : '') +
          '</div>';
      }).join('');
    });
  }

  $('refreshHist').onclick = loadHistory;
  $('clearHist').onclick = function () {
    chrome.storage.local.set({ cxhHistory: [] }, function () {
      toast('记录已清空');
      loadHistory();
      loadOverview();
    });
  };

  /* ---------------- 启动 ---------------- */
  var m = chrome.runtime.getManifest();
  if (m && m.version) $('ver').textContent = 'v' + m.version;

  loadConfig();

  chrome.storage.onChanged.addListener(function (changes, area) {
    if (area === 'local' && (changes.cxhHistory || changes.cxhCache)) loadOverview();
  });
})();
