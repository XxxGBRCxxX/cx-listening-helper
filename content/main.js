/* 编排：采集 → 交给后台做 ASR + AI → 渲染 → 应用 */
(function () {
  var busy = false;
  var lastResult = null;

  function getCfg() {
    return new Promise(function (res) {
      chrome.storage.local.get(null, function (c) { res(c || {}); });
    });
  }

  function bg(msg) {
    return new Promise(function (res, rej) {
      chrome.runtime.sendMessage(msg, function (r) {
        if (chrome.runtime.lastError) return rej(new Error(chrome.runtime.lastError.message));
        res(r);
      });
    });
  }

  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  /* 音频地址按「页面 DOM 顺序」优先，抓包结果补在后面。
   * extract 的 audioAnchors() 已经用 comesBefore 排过序，大题头部的短文自然在最前面；
   * 抓包列表只负责补上「DOM 里读不到地址」的那种。
   * 以前这里直接返回抓包列表，短文会被排到最后，看着像顶替了最后一题。 */
  function collectAudios() {
    return new Promise(function (res) {
      var done = false;
      var finish = function (sniffed) {
        if (done) return;
        done = true;

        var out = [];
        var push = function (u) {
          if (!u || typeof u !== 'string') return;
          if (!/^https?:/i.test(u)) return;
          if (out.indexOf(u) >= 0) return;
          out.push(u);
        };

        try {
          ((__CXH_EXTRACT.audioAnchors && __CXH_EXTRACT.audioAnchors()) || [])
            .forEach(function (a) { push(a && a.url); });
        } catch (e) {}

        (sniffed || []).forEach(push);
        res(out);
      };

      setTimeout(function () {
        try { finish(__CXH_SNIFF.collect()); } catch (e) { finish([]); }
      }, 800);

      try {
        __CXH_SNIFF.collect(function (list) { finish(list); });
      } catch (e) {
        finish([]);
      }
    });
  }

  /* 超星音频地址的路径里带着 objectid：
   *   https://s2.cldisk.com/sv-w7/audio/20/fe/8d/<objectid>/audio.mp3?at_=…
   * 所以拿 objectid 去已经抓到的 URL 里找，比重新请求 /ananas/status 更稳。 */
  function matchByObjectId(captured, oid) {
    if (!oid) return '';
    for (var i = 0; i < captured.length; i++) {
      if (captured[i] && captured[i].indexOf(oid) >= 0) return captured[i];
    }
    return '';
  }

  /* ---------- 触发播放，逼出音频请求 ---------- */
  async function pokePlayers() {
    var players = document.querySelectorAll('audio, video');
    for (var i = 0; i < players.length; i++) {
      var a = players[i];
      try {
        if (a.paused) {
          a.muted = true;
          var p = a.play();
          if (p && p.catch) p.catch(function () {});
          await sleep(220);
          a.pause();
          try { a.currentTime = 0; } catch (e) {}
          a.muted = false;
        }
      } catch (e) {}
    }
    var btns = document.querySelectorAll(
      '[class*="audio"] [class*="play"], [class*="player"] [class*="play"], .vjs-play-control'
    );
    for (var j = 0; j < Math.min(btns.length, 12); j++) {
      try { btns[j].click(); await sleep(180); } catch (e) {}
    }
    await sleep(700);
  }

  function cfgPayload(cfg) {
    return {
      asrProvider: cfg.asrProvider || 'openai',
      asrBase: cfg.asrBase,
      asrKey: cfg.asrKey,
      asrModel: cfg.asrModel,
      asrLang: cfg.asrLang,
      aiProvider: cfg.aiProvider || 'deepseek',
      aiBase: cfg.aiBase,
      aiKey: cfg.aiKey,
      aiModel: cfg.aiModel,
      translate: !!cfg.translate,
      translateLang: cfg.translateLang,
      speakerStyle: cfg.speakerStyle,
      trBase: cfg.trBase,
      trKey: cfg.trKey,
      trModel: cfg.trModel,
      keepTab: !!cfg.keepTab
    };
  }

  /* 把转写结果挂到页面上的播放器旁边（「显示文字」按钮） */
  var lastInlineKey = '';

  function mountInline(r) {
    try {
      if (!window.__CXH_INLINE || !r) return;
      var key = String(r.finishedAt || 0) + ':' + (r.translated ? 1 : 0);
      if (key === lastInlineKey) return;

      var anchors = __CXH_EXTRACT.audioAnchors();
      var byName = {};
      (r.audios || []).forEach(function (a) { if (a && a.name) byName[a.name] = a; });

      var list = [];
      anchors.forEach(function (a, i) {
        if (!a || !a.el) return;
        var rec = byName[a.name] || (r.audios || [])[i] || {};
        list.push({
          iframe: a.el,
          key: a.objectid || a.name || String(i),
          name: a.name,
          en: rec.text || '',
          zh: rec.zh || ''
        });
      });

      __CXH_INLINE.mount(list);
      lastInlineKey = key;
    } catch (e) {}
  }

  /* ---------- 主流程 ---------- */
  async function run() {
    if (busy) return;
    busy = true;
    __CXH_UI.show();
    __CXH_UI.selectTab('ans');

    try {
      var cfg = await getCfg();

      if (!cfg.asrKey && cfg.asrProvider !== 'off') {
        __CXH_UI.toast('还没配语音识别 key，去「⚙设置」里填');
        return;
      }

      // 语音识别关掉时，走「贴原文」这条路，别白跑一遍
      if (cfg.asrProvider === 'off') {
        __CXH_UI.selectTab('tx');
        __CXH_UI.renderState({
          phase: 1, pct: 8, running: false, kind: '',
          text: '语音识别已关闭：把原文粘到下面，再点「用这段原文作答」。',
          counts: {}
        });
        return;
      }

      __CXH_UI.renderState({
        phase: 1, pct: 5, running: true, kind: '', text: '正在触发播放器，收集音频地址…',
        counts: { audios: 0, questions: 0, answered: 0 }
      });

      await pokePlayers();

      var questions = __CXH_EXTRACT.questions();
      var audioUrls = await collectAudios();

      // 0 道题就别往下走了，省得对着空题目列表让 AI 编答案
      if (!questions.length) {
        var dg = __CXH_EXTRACT.diagnose();
        __CXH_UI.renderState({
          phase: 5, pct: 0, running: false, kind: 'err',
          text: '没提取到题目：选项组 0 个（策略 ' + (dg.strategy || 'none') + '）。' +
                '页面 F12 跑 __CXH_DEBUG.diagnose() 看详情。',
          counts: { audios: audioUrls.length, questions: 0, answered: 0 }
        });
        __CXH_UI.selectTab('ans');
        return;
      }

      var pairs = questions.map(function (q) {
        return {
          index: q.index,
          audios: (q.audios || []).map(function (a) {
            // iframe 没读到地址时，用 objectid 去抓包结果里配
            if (a.url) return a;
            var u = matchByObjectId(audioUrls, a.objectid);
            return u ? { url: u, name: a.name, objectid: a.objectid } : a;
          }),
          title: q.title,
          options: q.options,
          type: q.type
        };
      });

      var withAudio = pairs.filter(function (p) { return p.audios.length > 0; }).length;
      if (withAudio > 0 && withAudio < pairs.length && audioUrls.length === pairs.length) {
        pairs.forEach(function (p, i) { if (!p.audios.length) p.audios = [audioUrls[i]]; });
      }

      /* 只处理带听力文件的题：没音频的题（阅读题混排、题型说明页）不参与识别与作答 */
      var droppedNoAudio = 0;
      var onlyAudio = pairs.filter(function (p) { return p.audios.length > 0; });
      if (onlyAudio.length && onlyAudio.length < pairs.length) {
        droppedNoAudio = pairs.length - onlyAudio.length;
        pairs = onlyAudio;
        questions = questions.filter(function (q) {
          return pairs.some(function (p) { return p.index === q.index; });
        });
      }

      /* 全都配上了才算逐题配对；否则退回「整页原文 + 全部题目」 */
      var pairOk = pairs.length > 0 && pairs.every(function (p) { return p.audios.length > 0; });
      if (!pairOk) {
        pairs.forEach(function (p) { p.audios = []; });
      }

      // 音频列表给 UI —— 直接从提取层拿全部锚点（含没挂到题上的背景音频）
      var anchors = __CXH_EXTRACT.audioAnchors();
      var list = anchors.map(function (a) {
        var url = a.url || matchByObjectId(audioUrls, a.objectid);
        return {
          url: url || '',
          name: a.name || (url ? shortName(url) : '(待解析)'),
          objectid: a.objectid || ''
        };
      }).filter(function (x) { return x.url || x.objectid; });

      __CXH_UI.setAudios(list);
      __CXH_UI.selectTab('ans');

      if (!list.length) {
        __CXH_UI.renderState({
          phase: 5, pct: 0, running: false, kind: 'err',
          text: '没抓到音频。手动点一次每个播放器再试；本题已找到 ' + questions.length + ' 道。',
          counts: { audios: 0, questions: questions.length, answered: 0 }
        });
        return;
      }

      if (droppedNoAudio > 0) {
        __CXH_UI.toast('已跳过 ' + droppedNoAudio + ' 道没有听力文件的题');
      }

      await bg({
        type: 'CXH_RUN',
        payload: {
          questions: questions.map(function (q) {
            return {
              index: q.index, title: q.title, type: q.type,
              options: q.options, questionMissing: q.questionMissing
            };
          }),
          pairs: pairs.map(function (p) {
            return {
              index: p.index,
              // 后台要的是 URL 字符串数组，不是 {url,name} 对象
              audios: (p.audios || []).map(function (a) {
                return a && a.url ? a.url : a;
              }).filter(function (u) { return typeof u === 'string' && u; })
            };
          }),
          audioUrls: audioUrls,
          paired: pairOk,
          cfg: cfgPayload(cfg)
        }
      });
      // 后续状态由后台通过 CXH_STATE 推送
    } catch (e) {
      __CXH_UI.renderState({
        phase: 5, running: false, kind: 'err', text: '出错：' + e.message
      });
    } finally {
      busy = false;
    }
  }

  function shortName(u) {
    try {
      var p = new URL(u).pathname;
      return decodeURIComponent(p.split('/').pop() || p).slice(0, 60);
    } catch (e) { return String(u).slice(0, 60); }
  }

  /* ---------- 应用 ---------- */
  function applyOne(qIndex, optIndex) {
    var r = __CXH_EXTRACT.applyOption(qIndex, optIndex);
    if (r.ok) {
      __CXH_UI.markApplied(qIndex, optIndex);
      __CXH_UI.toast('已选中第 ' + (qIndex + 1) + ' 题 ' + ('ABCDEF'[optIndex] || ''));
    } else {
      __CXH_UI.toast('第 ' + (qIndex + 1) + ' 题点选失败：' + (r.reason || '未知'));
    }
  }

  async function applyAll() {
    var res = lastResult || __CXH_UI.getResult();
    if (!res || !res.pairs) { __CXH_UI.toast('还没有结果'); return; }

    var applied = 0, failed = 0, skipped = 0;
    for (var i = 0; i < res.pairs.length; i++) {
      var p = res.pairs[i];
      if (!p.answer || p.answer === '?') { skipped++; continue; }
      __CXH_EXTRACT.scrollToQuestion(p.index);
      await sleep(130);
      for (var j = 0; j < p.answer.length; j++) {
        var oi = 'ABCDEF'.indexOf(p.answer[j]);
        if (oi < 0) continue;
        var r = __CXH_EXTRACT.applyOption(p.index, oi);
        if (r.ok) { applied++; __CXH_UI.markApplied(p.index, oi); }
        else failed++;
        await sleep(240 + Math.random() * 460);
      }
    }
    __CXH_UI.toast('应用完成：成功 ' + applied +
      (failed ? '，失败 ' + failed : '') +
      (skipped ? '，跳过 ' + skipped : ''));
  }

  function copyAnswers() {
    var res = lastResult || __CXH_UI.getResult();
    if (!res || !res.pairs) { __CXH_UI.toast('还没有结果'); return; }
    var lines = res.pairs.map(function (p) {
      return (p.index + 1) + ':' + (p.answer || '?');
    });
    var text = lines.join('\n');
    navigator.clipboard.writeText(text).then(
      function () { __CXH_UI.toast('已复制 ' + lines.length + ' 行答案'); },
      function () { __CXH_UI.toast('复制失败，请用「导出」'); }
    );
  }

  function copyTranscript() {
    var res = lastResult || __CXH_UI.getResult();
    if (!res || !res.globalTranscript) { __CXH_UI.toast('还没有原文'); return; }
    navigator.clipboard.writeText(res.globalTranscript).then(
      function () { __CXH_UI.toast('已复制原文 ' + res.globalTranscript.length + ' 字'); },
      function () { __CXH_UI.toast('复制失败，请用「导出原文 .txt」'); }
    );
  }

  function exportText(kind) {
    var res = lastResult || __CXH_UI.getResult();
    if (!res || !res.pairs) { __CXH_UI.toast('还没有结果'); return; }
    __CXH_UI.toast('正在导出…');
    bg({ type: 'CXH_EXPORT_TEXT', kind: kind })
      .then(function (r) {
        if (r && r.ok) {
          __CXH_UI.toast('已导出：' + r.filename + '（' + Math.round(r.bytes / 1024) + ' KB）');
        } else {
          __CXH_UI.toast('导出失败：' + ((r && r.error) || '未知'));
        }
      })
      .catch(function (e) { __CXH_UI.toast('导出失败：' + e.message); });
  }

  function downloadAudios(audios) {
    var list = audios;
    if (!list || !list.length) {
      var res = lastResult || __CXH_UI.getResult();
      list = (res && res.audios) || [];
    }
    if (!list.length) { __CXH_UI.toast('没有可下载的音频'); return; }

    __CXH_UI.toast('开始下载 ' + list.length + ' 个音频…');
    bg({ type: 'CXH_DOWNLOAD_AUDIO', audios: list })
      .then(function (r) {
        if (r && r.ok) {
          __CXH_UI.toast('已下载 ' + r.saved + ' 个' +
            (r.failed ? '，失败 ' + r.failed + ' 个' : '') + ' → ' + r.folder);
        } else {
          __CXH_UI.toast('下载失败：' + ((r && r.error) || '未知'));
        }
      })
      .catch(function (e) { __CXH_UI.toast('下载失败：' + e.message); });
  }

  function handleMenu(action) {
    if (action === 'copyTx') return copyTranscript();
    if (action === 'expTx') return exportText('transcript');
    if (action === 'copyAns') return copyAnswers();
    if (action === 'expAns') return exportText('answers');
    if (action === 'dlAudio') return downloadAudios(null);
    if (action === 'inlineText') {
      window.dispatchEvent(new CustomEvent('__cxh_inline_toggle'));
      return;
    }
  }

  /* ---------- 自动应用 ---------- */

  var autoTimer = null;
  var autoArmedFor = 0;

  function cancelAuto(reason) {
    if (autoTimer) { clearInterval(autoTimer); autoTimer = null; }
    __CXH_UI.hideAutoBar();
    if (reason) __CXH_UI.toast(reason);
  }

  async function toggleAuto() {
    var c = await getCfg();
    var next = !c.autoApply;
    await new Promise(function (res) {
      chrome.storage.local.set({ autoApply: next }, res);
    });
    __CXH_UI.setAuto(next);
    __CXH_UI.toast(next
      ? '自动应用已开：结果出来后倒计时几秒自动点选'
      : '自动应用已关');
  }

  async function scheduleAutoApply() {
    var cfg = await getCfg();
    if (!cfg.autoApply) return;

    var secs = Math.max(0, Number(cfg.autoApplyDelay != null ? cfg.autoApplyDelay : 3));
    cancelAuto();
    if (secs <= 0) { applyAll(); return; }

    var left = secs;
    __CXH_UI.showAutoBar(left + ' 秒后自动应用答案，点「取消」可中止');
    autoTimer = setInterval(function () {
      left--;
      if (left <= 0) {
        cancelAuto();
        applyAll();
        return;
      }
      __CXH_UI.showAutoBar(left + ' 秒后自动应用答案，点「取消」可中止');
    }, 1000);
  }

  async function answerOnly(transcript) {
    try {
      var cfg = await getCfg();
      var qs = __CXH_EXTRACT.questions().map(function (q) {
        return {
          index: q.index, title: q.title, type: q.type,
          options: q.options, questionMissing: q.questionMissing
        };
      });
      if (!qs.length) { __CXH_UI.toast('没提取到题目'); return; }
      await bg({
        type: 'CXH_ANSWER_ONLY',
        payload: { transcript: transcript, questions: qs, cfg: cfgPayload(cfg) }
      });
    } catch (e) {
      __CXH_UI.toast('失败：' + e.message);
    }
  }

  function cancel() {
    bg({ type: 'CXH_CANCEL' }).catch(function () {});
    __CXH_UI.toast('正在取消…');
  }

  function translateNow() {
    __CXH_UI.toast('翻译中…');
    bg({ type: 'CXH_TRANSLATE' })
      .then(function (r) {
        if (r && r.ok) __CXH_UI.toast('翻译完成 ' + r.translated + '/' + r.total + ' 段');
        else __CXH_UI.toast('翻译失败：' + ((r && r.error) || '未知'));
      })
      .catch(function (e) { __CXH_UI.toast('翻译失败：' + e.message); });
  }

  /* ---------- 消息 ---------- */
  chrome.runtime.onMessage.addListener(function (msg, sender, reply) {
    if (!msg || !msg.type) return;

    if (msg.type === 'CXH_TOGGLE') {
      __CXH_UI.toggle();
      reply({ ok: true });
      return;
    }
    if (msg.type === 'CXH_SHOW_PANEL') {
      __CXH_UI.show();
      reply({ ok: true });
      return;
    }
    if (msg.type === 'CXH_RUN_REMOTE') {
      __CXH_UI.show();
      run();
      reply({ ok: true });
      return;
    }
    if (msg.type === 'CXH_APPLY_ALL_REMOTE') {
      __CXH_UI.show();
      applyAll();
      reply({ ok: true });
      return;
    }
    if (msg.type === 'CXH_STATE') {
      if (msg.state && msg.state.result) {
        lastResult = msg.state.result;
        // 结果刚出来时，挂一次自动应用（同一份结果只挂一次）
        if (msg.state.phase === 4 && msg.state.result.finishedAt &&
            msg.state.result.finishedAt !== autoArmedFor) {
          autoArmedFor = msg.state.result.finishedAt;
          scheduleAutoApply();
        }
        mountInline(msg.state.result);
      }
      __CXH_UI.renderState(msg.state);
      if (msg.state && msg.state.running) __CXH_UI.show();
      reply({ ok: true });
      return;
    }
    if (msg.type === 'CXH_PROGRESS') {
      __CXH_UI.show();
      __CXH_UI.renderState({
        phase: 2, pct: 30, running: true, kind: msg.kind || '', text: msg.text,
        counts: {}
      });
      reply({ ok: true });
      return;
    }
  });

  window.addEventListener('__cxh_run', run);
  window.addEventListener('__cxh_cancel', cancel);
  window.addEventListener('__cxh_apply_all', applyAll);
  window.addEventListener('__cxh_apply_one', function (e) {
    applyOne(e.detail.q, e.detail.o);
  });
  window.addEventListener('__cxh_copy', copyAnswers);

  /* 复制 AI 原始回复 —— 答不出来时用它对照，排错不再靠猜 */
  window.addEventListener('__cxh_copy_raw', function () {
    var res = lastResult || __CXH_UI.getResult();
    var raw = (res && res.raw) || '';
    if (!raw) { __CXH_UI.toast('没有可复制的原始回复'); return; }
    navigator.clipboard.writeText(raw).then(
      function () { __CXH_UI.toast('已复制 AI 原始回复 ' + raw.length + ' 字'); },
      function () { __CXH_UI.toast('复制失败'); }
    );
  });
  window.addEventListener('__cxh_answer_only', function (e) {
    answerOnly(e.detail.transcript);
  });
  window.addEventListener('__cxh_menu', function (e) {
    handleMenu(e.detail.action);
  });
  window.addEventListener('__cxh_download_audio', function (e) {
    downloadAudios(e.detail.audios);
  });
  window.addEventListener('__cxh_toggle_auto', toggleAuto);
  window.addEventListener('__cxh_auto_cancel', function () {
    cancelAuto('已取消自动应用');
  });
  window.addEventListener('__cxh_translate', translateNow);
  window.addEventListener('__cxh_inline_toggle', function () {
    if (!window.__CXH_INLINE || !__CXH_INLINE.count()) {
      __CXH_UI.toast('还没有可显示的文字，先跑一次识别');
      return;
    }
    __CXH_INLINE.openAll('en');
    __CXH_UI.toast('已在页面上展开 ' + __CXH_INLINE.count() + ' 段文字（点文字切中英）');
  });

  /* ---------- 这个页面到底有没有听力材料 ----------
   * 用户明确要求：没有听力文件的页面不许弹面板。
   * 判据只看两处：已抓到的音频地址，或某道题自己挂着音频。
   */
  function hasListening() {
    try {
      if (__CXH_SNIFF.collect().length) return true;
      return __CXH_EXTRACT.questions().some(function (q) {
        return q && q.audios && q.audios.length;
      });
    } catch (e) {
      return false;
    }
  }

  /* 音频是点了播放才请求的，所以第一次没抓到不算定论：
   * 轮询 90 秒，期间一旦出现听力就按配置把面板亮出来 */
  function watchForListening(onFound) {
    if (hasListening()) return onFound();
    var tries = 0;
    var timer = setInterval(function () {
      if (++tries > 30 || hasListening()) {
        clearInterval(timer);
        if (hasListening()) onFound();
      }
    }, 3000);
  }

  /* 首次：拉一次状态；按配置决定是否显示 */
  chrome.storage.local.get({ autoShow: false, autoApply: false }, function (c) {
    __CXH_UI.setAuto(!!c.autoApply);

    bg({ type: 'CXH_GET_STATE' }).then(function (r) {
      var st = r && r.state;

      // 已经在跑 / 已有结果 —— 说明是用户自己开的，展开给他看
      if (st && (st.running || st.result)) {
        if (st.result) lastResult = st.result;
        __CXH_UI.show();
        __CXH_UI.renderState(st);
        return;
      }

      if (!c.autoShow) return;

      // 这一页没有听力文件就一个像素都不画；有的话默认只挂一颗球
      watchForListening(function () {
        __CXH_UI.renderState(st || {
          phase: 0, pct: 0, running: false, kind: '',
          text: '点「开始识别」抓音频。', counts: {}
        });
        __CXH_UI.mini();
      });
    }).catch(function () {});
  });

  chrome.storage.onChanged.addListener(function (changes, area) {
    if (area === 'local' && changes.autoApply) {
      __CXH_UI.setAuto(!!changes.autoApply.newValue);
    }
  });

  window.__CXH_DEBUG = {
    questions: function () { return __CXH_EXTRACT.questions(); },
    audios: function () { return __CXH_SNIFF.collect(); },
    diagnose: function () { return __CXH_EXTRACT.diagnose(); },
    run: run,
    applyAll: applyAll,
    copy: copyAnswers,
    exportTranscript: function () { return exportText('transcript'); },
    exportAnswers: function () { return exportText('answers'); },
    downloadAudios: function () { return downloadAudios(null); }
  };
})();
