/* 页内面板 —— Shadow DOM 版
 * 用 Shadow DOM 的原因：学习通页面的全局 CSS / zoom / 字号继承会把注入面板搞变形，
 * 隔离掉之后样式只受自己控制。
 */
window.__CXH_UI = (function () {
  var host = null, root = null;
  var el = {};
  var state = null;
  var result = null;
  var lastJumpAt = null;
  var audios = [];
  var minimised = false;
  var langMode = 'en';        // en | zh | both
  var audioLang = [];         // 每条音频当前显示的语言
  var qLang = {};             // 每题原文当前显示的语言

  var CSS = [
    ':host{all:initial}',
    '*{box-sizing:border-box;margin:0;padding:0}',
    '.wrap{position:absolute;right:16px;top:64px;width:376px;max-height:calc(100vh - 80px);',
    'display:flex;flex-direction:column;z-index:2147483647;pointer-events:auto;',
    'font:13px/1.6 -apple-system,"Segoe UI","Microsoft YaHei",system-ui,sans-serif;',
    'color:#1f2328;background:#fff;border:1px solid #d8dee4;border-radius:12px;',
    'box-shadow:0 12px 40px rgba(27,31,36,.20),0 2px 6px rgba(27,31,36,.08);overflow:hidden}',
    '.wrap.min{max-height:none}',
    '.wrap.min .body,.wrap.min .foot{display:none}',
    '.ball{position:absolute;width:52px;height:52px;border-radius:50%;display:none;',
    'place-items:center;background:linear-gradient(135deg,#1d4ed8,#3b82f6);color:#fff;',
    'font-size:20px;cursor:grab;user-select:none;pointer-events:auto;',
    'box-shadow:0 6px 22px rgba(29,78,216,.42),0 2px 6px rgba(0,0,0,.18);',
    'border:2px solid rgba(255,255,255,.85);transition:transform .15s}',
    '.ball.on{display:grid}',
    '.ball:hover{transform:scale(1.06)}',
    '.ball:active{cursor:grabbing}',
    '.ball .bg{position:absolute;right:-3px;top:-3px;min-width:19px;height:19px;border-radius:10px;',
    'background:#111827;color:#fff;font-size:10.5px;font-weight:700;display:none;',
    'place-items:center;padding:0 5px;border:2px solid #fff}',
    '.ball .bg.on{display:grid}',

    /* header */
    '.hd{display:flex;align-items:center;gap:8px;padding:9px 10px 9px 12px;',
    'background:linear-gradient(180deg,#2563eb,#1d4ed8);color:#fff;cursor:move;user-select:none}',
    '.hd .dot{width:7px;height:7px;border-radius:50%;background:#93c5fd;flex:0 0 auto;transition:background .2s}',
    '.hd .dot.on{background:#4ade80;box-shadow:0 0 0 3px rgba(74,222,128,.28)}',
    '.hd .dot.bad{background:#f87171;box-shadow:0 0 0 3px rgba(248,113,113,.28)}',
    '.hd .ti{flex:1;font-size:13px;font-weight:650;letter-spacing:.2px}',
    '.hd button{width:24px;height:24px;display:grid;place-items:center;border:0;border-radius:6px;',
    'background:rgba(255,255,255,.16);color:#fff;cursor:pointer;font-size:13px;line-height:1;',
    'transition:background .15s}',
    '.hd button:hover{background:rgba(255,255,255,.32)}',

    /* stepper */
    '.steps{display:flex;gap:0;padding:10px 12px 6px;background:#fbfcfd;border-bottom:1px solid #eef1f4}',
    '.steps .s{flex:1;display:flex;align-items:center;gap:5px;font-size:11.5px;color:#8c959f}',
    '.steps .s i{width:16px;height:16px;border-radius:50%;background:#e6eaee;color:#8c959f;',
    'display:grid;place-items:center;font-size:9.5px;font-style:normal;font-weight:700;flex:0 0 auto}',
    '.steps .s.on{color:#1d4ed8;font-weight:600}',
    '.steps .s.on i{background:#1d4ed8;color:#fff}',
    '.steps .s.done{color:#1a7f37}',
    '.steps .s.done i{background:#1a7f37;color:#fff}',
    '.steps .bar{width:10px;height:1px;background:#dde2e7;flex:0 0 auto;margin:0 4px}',

    /* progress */
    '.pg{padding:7px 12px 8px;background:#fbfcfd}',
    '.pg .track{height:4px;background:#e6eaee;border-radius:99px;overflow:hidden}',
    '.pg .fill{height:100%;width:0;background:linear-gradient(90deg,#2563eb,#3b82f6);',
    'border-radius:99px;transition:width .35s cubic-bezier(.4,0,.2,1)}',
    '.pg .fill.err{background:#f85149}',
    '.pg .fill.ok{background:#2da44e}',
    '.st{padding:0 12px 10px;font-size:11.5px;color:#57606a;min-height:30px;word-break:break-all;',
    'background:#fbfcfd;border-bottom:1px solid #eef1f4}',
    '.st.err{color:#cf222e}',
    '.wt{font-weight:600;margin-bottom:3px}',
    '.wr{color:#7a5c00;opacity:.92}',
    '.wb{display:flex;align-items:center;gap:8px;margin-top:7px;flex-wrap:wrap}',
    '.wb button{border:1px solid #e0cf8a;background:#fffdf0;color:#7a5c00;border-radius:6px;',
    'padding:3px 9px;font:inherit;font-size:10.5px;cursor:pointer}',
    '.wb button:hover{background:#fff7d6}',
    '.wb span{opacity:.75;font-size:10px}',

    /* counts */
    '.cnt{display:flex;gap:6px;padding:8px 12px 0}',
    '.cnt span{flex:1;background:#f6f8fa;border-radius:7px;padding:5px 6px;text-align:center;',
    'font-size:11px;color:#6e7781;line-height:1.35}',
    '.cnt b{display:block;font-size:14px;color:#1f2328;font-weight:700}',

    /* tabs */
    '.tabs{display:flex;gap:2px;padding:8px 12px 0;border-bottom:1px solid #eef1f4}',
    '.tabs button{border:0;background:transparent;padding:6px 10px;font-size:12px;color:#6e7781;',
    'cursor:pointer;border-radius:6px 6px 0 0;position:relative;font-family:inherit;transition:.15s}',
    '.tabs button:hover{background:#f6f8fa;color:#1f2328}',
    '.tabs button.on{color:#1d4ed8;font-weight:650;background:#f0f5ff}',
    '.tabs button .n{display:inline-block;min-width:15px;padding:0 4px;margin-left:4px;border-radius:99px;',
    'background:#e6eaee;color:#57606a;font-size:10px;font-weight:700}',
    '.tabs button.on .n{background:#1d4ed8;color:#fff}',

    /* body */
    '.body{flex:1;overflow:auto;padding:10px 12px;display:flex;flex-direction:column;gap:8px;min-height:120px}',
    '.pane{display:none;flex-direction:column;gap:8px}',
    '.pane.on{display:flex}',

    /* question card */
    '.q{border:1px solid #e6eaee;border-radius:9px;padding:9px 10px;background:#fff;transition:border-color .2s,box-shadow .2s}',
    '.q:hover{border-color:#cfd8e3;box-shadow:0 1px 4px rgba(27,31,36,.06)}',
    '.q .qh{display:flex;align-items:flex-start;gap:6px;margin-bottom:6px}',
    '.q .no{flex:0 0 auto;width:19px;height:19px;border-radius:6px;background:#eef2f7;color:#41506b;',
    'font-size:11px;font-weight:700;display:grid;place-items:center}',
    '.q .tt{flex:1;font-size:12px;font-weight:600;color:#1f2328;line-height:1.5;word-break:break-word}',
    '.q .tt .none{color:#8c959f;font-weight:400;font-style:italic}',
    '.q .tag{flex:0 0 auto;font-size:10px;color:#8c959f;background:#f6f8fa;border-radius:4px;padding:1px 5px}',
    '.q .ansrow{display:flex;align-items:center;gap:6px;margin-bottom:6px}',
    '.q .ansrow .lab{font-size:10.5px;color:#8c959f}',
    '.q .ansrow .val{font-size:13px;font-weight:800;color:#cf222e;letter-spacing:1px}',
    '.q .ansrow .val.none{color:#8c959f;font-weight:500;letter-spacing:0}',
    '.q .un{font-size:10.5px;color:#9a6700;background:#fff8c5;border-radius:4px;padding:1px 6px;margin-left:auto}',

    /* option row */
    '.o{display:flex;align-items:flex-start;gap:7px;padding:5px 7px;border-radius:6px;cursor:pointer;',
    'border:1px solid transparent;margin-bottom:2px;transition:.13s;font-size:12px;line-height:1.55}',
    '.o:last-child{margin-bottom:0}',
    '.o:hover{background:#f0f5ff;border-color:#c7d7fe}',
    '.o .k{flex:0 0 auto;width:17px;height:17px;border-radius:5px;background:#f0f2f5;color:#6e7781;',
    'font-size:10.5px;font-weight:800;display:grid;place-items:center;margin-top:1px}',
    '.o .v{flex:1;word-break:break-word;color:#24292f}',
    '.o.hit{background:#fff5f5;border-color:#ffc9c9}',
    '.o.hit .k{background:#cf222e;color:#fff}',
    '.o.hit .v{color:#a40e26;font-weight:600}',
    '.o.done{background:#f0fff4;border-color:#a7e3b8}',
    '.o.done .k{background:#2da44e;color:#fff}',
    '.o.done .v{color:#116329;font-weight:600}',
    '.o .ck{margin-left:auto;color:#2da44e;font-size:11px;opacity:0;transition:opacity .2s}',
    '.o.nonopts{background:#fff8c5;border-color:#e6d27a;color:#7d4e00;cursor:default;font-size:11.5px}',
    '.o.done .ck{opacity:1}',

    /* transcript */
    '.tx{background:#f6f8fa;border:1px solid #e6eaee;border-radius:8px;padding:9px;font-size:11.5px;',
    'color:#41506b;white-space:pre-wrap;word-break:break-word;max-height:340px;overflow:auto;line-height:1.7}',
    '.tx.empty{color:#8c959f;font-style:italic;text-align:center;padding:18px}',
    'textarea.ta{width:100%;min-height:130px;border:1px solid #d8dee4;border-radius:8px;padding:8px;',
    'font:11.5px/1.7 ui-monospace,Consolas,"Microsoft YaHei",monospace;resize:vertical;color:#1f2328;',
    'background:#fff;outline:none}',
    'textarea.ta:focus{border-color:#1d4ed8;box-shadow:0 0 0 3px rgba(29,78,216,.12)}',

    /* audio list */
    '.au{border:1px solid #e6eaee;border-radius:8px;padding:7px 9px;display:flex;align-items:center;gap:8px;font-size:11.5px}',
    '.au .ic{width:20px;height:20px;border-radius:50%;background:#eef2f7;color:#41506b;display:grid;',
    'place-items:center;font-size:9px;flex:0 0 auto}',
    '.au .nm{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#41506b}',
    '.au audio{height:26px;max-width:150px}',

    /* footer */
    '.foot{display:flex;gap:6px;padding:9px 12px 11px;border-top:1px solid #eef1f4;background:#fbfcfd;flex-wrap:wrap}',
    '.foot button{flex:1;min-width:74px;padding:8px 6px;border:1px solid #d8dee4;border-radius:8px;',
    'background:#fff;color:#1f2328;font-size:12px;font-weight:600;cursor:pointer;font-family:inherit;',
    'transition:.15s}',
    '.foot button:hover{background:#f3f5f8;border-color:#c3ccd6}',
    '.foot button.pri{background:#1d4ed8;border-color:#1d4ed8;color:#fff}',
    '.foot button.pri:hover{background:#1740b5}',
    '.foot button.pri.warn{background:#cf222e;border-color:#cf222e}',
    '.foot button.pri.warn:hover{background:#a40e26}',
    '.foot button:disabled{opacity:.45;cursor:not-allowed}',

    /* toast */
    '.toast{position:absolute;left:50%;bottom:70px;transform:translate(-50%,8px);background:#24292f;',
    'color:#fff;font-size:11.5px;padding:7px 13px;border-radius:8px;opacity:0;pointer-events:none;',
    'transition:.22s;white-space:nowrap;max-width:320px;overflow:hidden;text-overflow:ellipsis}',
    '.toast.on{opacity:1;transform:translate(-50%,0)}',

    /* empty */
    '.empty{text-align:center;color:#8c959f;font-size:11.5px;padding:26px 12px;line-height:1.9}',
    '.empty b{display:block;color:#57606a;font-size:12.5px;margin-bottom:4px}',

    /* 导出菜单 */
    '.menu{position:absolute;right:10px;bottom:60px;min-width:186px;background:#fff;',
    'border:1px solid #d8dee4;border-radius:10px;box-shadow:0 12px 32px rgba(27,31,36,.20);',
    'padding:5px;display:none;flex-direction:column;z-index:8;pointer-events:auto}',
    '.menu.on{display:flex}',
    '.menu.above{bottom:108px}',
    '.menu button{border:0;background:transparent;text-align:left;padding:8px 11px;border-radius:7px;',
    'font:inherit;font-size:12px;color:#24292f;cursor:pointer;display:flex;align-items:center;gap:7px}',
    '.menu button:hover{background:#f0f3f7}',
    '.menu button:disabled{color:#b7c0cc;cursor:not-allowed;background:transparent}',
    '.menu .msep{height:1px;background:#eef1f4;margin:4px 6px}',

    /* 自动应用倒计时条 */
    '.autobar{position:absolute;left:10px;right:10px;bottom:60px;background:#fff8c5;',
    'border:1px solid #f0d97a;color:#7d4e00;border-radius:9px;padding:8px 10px;display:none;',
    'align-items:center;gap:8px;font-size:11.5px;z-index:9;pointer-events:auto;',
    'box-shadow:0 8px 22px rgba(27,31,36,.14)}',
    '.autobar.on{display:flex}',
    '.autobar .txt{flex:1;line-height:1.45}',
    '.autobar button{border:1px solid #d9b64a;background:#fff;color:#7d4e00;border-radius:6px;',
    'padding:3px 10px;font:inherit;font-size:11px;font-weight:600;cursor:pointer;flex:0 0 auto}',
    '.autobar button:hover{background:#fffdf2}',

    /* 音频行下载键 */
    '.au .dl{width:24px;height:24px;border:1px solid #d8dee4;background:#fff;border-radius:6px;',
    'cursor:pointer;font-size:11px;color:#41506b;display:grid;place-items:center;flex:0 0 auto;',
    'font-family:inherit;line-height:1}',
    '.au .dl:hover{background:#f0f5ff;border-color:#c7d7fe;color:#1d4ed8}',
    '.au .dl:disabled{opacity:.4;cursor:not-allowed}',
    '.au .pending{font-size:10.5px;color:#9a6700;background:#fff8c5;border-radius:4px;padding:1px 6px;flex:0 0 auto}',

    /* 语言切换条 */
    '.langbar{display:flex;gap:4px;margin-bottom:2px}',
    '.langbar button{flex:1;padding:5px 2px;border:1px solid #d8dee4;background:#fff;border-radius:7px;',
    'font:inherit;font-size:11px;color:#41506b;cursor:pointer;transition:.14s}',
    '.langbar button:hover{background:#f3f5f8}',
    '.langbar button.on{background:#eef4ff;border-color:#c7d7fe;color:#1d4ed8;font-weight:650}',
    '.langbar button.act{background:#1d4ed8;border-color:#1d4ed8;color:#fff;font-weight:650}',
    '.langbar button.act:hover{background:#1740b5}',

    /* 原文块（可点切中英） */
    '.tx2{margin:-4px 0 6px 28px;font-size:11.5px;color:#41506b;line-height:1.75;white-space:pre-wrap;',
    'cursor:pointer;border-radius:6px;padding:5px 7px;background:#f7f9fc;transition:.14s}',
    '.tx2:hover{background:#eef4ff}',
    '.qtx{margin-top:7px;font-size:11.5px;color:#57606a;line-height:1.8;white-space:pre-wrap;',
    'background:#f7f9fc;border-radius:6px;padding:6px 8px;cursor:pointer;transition:.14s}',
    '.qtx:hover{background:#eef4ff}',
    '.lg{display:inline-block;font-size:10px;line-height:1.5;color:#8c959f;background:#fff;',
    'border:1px solid #e1e7ee;border-radius:4px;padding:0 5px;margin-right:6px;vertical-align:1px}',
    '.lg.zh{color:#1d4ed8;border-color:#c7d7fe;background:#eef4ff}'
  ].join('');

  var HTML = [
    '<div class="wrap" part="wrap">',
    '  <div class="hd" data-ref="hd">',
    '    <span class="dot" data-ref="dot"></span>',
    '    <span class="ti">学习通听力助手</span>',
    '    <button data-act="setting" title="设置">⚙</button>',
    '    <button data-act="min" title="收起">–</button>',
    '    <button data-act="close" title="隐藏">×</button>',
    '  </div>',

    '  <div class="steps">',
    '    <div class="s" data-step="1"><i>1</i>采集</div><span class="bar"></span>',
    '    <div class="s" data-step="2"><i>2</i>转写</div><span class="bar"></span>',
    '    <div class="s" data-step="3"><i>3</i>作答</div>',
    '  </div>',

    '  <div class="pg"><div class="track"><div class="fill" data-ref="fill"></div></div></div>',
    '  <div class="st" data-ref="status">准备就绪。点「开始识别」。</div>',

    '  <div class="cnt">',
    '    <span>音频<b data-ref="nAudio">0</b></span>',
    '    <span>题目<b data-ref="nQ">0</b></span>',
    '    <span>已答<b data-ref="nAns">0</b></span>',
    '  </div>',

    '  <div class="tabs">',
    '    <button data-tab="ans" class="on">答案<span class="n" data-ref="tabAns">0</span></button>',
    '    <button data-tab="tx">原文</button>',
    '    <button data-tab="au">音频<span class="n" data-ref="tabAu">0</span></button>',
    '  </div>',

    '  <div class="body">',
    '    <div class="pane on" data-pane="ans"><div class="empty"><b>还没有结果</b>点下面的「开始识别」</div></div>',

    '    <div class="pane" data-pane="tx">',
    '      <div class="langbar" data-ref="langbar">',
    '        <button data-lang="en" class="on">原文</button>',
    '        <button data-lang="zh">译文</button>',
    '        <button data-lang="both">双语</button>',
    '        <button data-lang="translate" class="act">翻译</button>',
    '      </div>',
    '      <div class="tx empty" data-ref="txBox">识别完成后这里显示整页原文</div>',
    '      <textarea class="ta" data-ref="txInput" placeholder="没有 key 时可以自己听写/粘贴原文到这里，再点下面「用这段原文作答」"></textarea>',
    '      <button data-act="answerOnly" style="padding:8px;border:1px solid #d8dee4;border-radius:8px;background:#fff;font:inherit;font-size:12px;font-weight:600;cursor:pointer">用这段原文作答</button>',
    '    </div>',

    '    <div class="pane" data-pane="au"><div class="empty"><b>还没抓到音频</b>先让播放器播一下</div></div>',
    '  </div>',

    '  <div class="foot">',
    '    <button class="pri" data-act="run">开始识别</button>',
    '    <button data-act="applyAll">全部应用</button>',
    '    <button data-act="auto" data-ref="autoBtn">自动:关</button>',
    '    <button data-act="menu">导出 ▾</button>',
    '  </div>',

    '  <div class="menu" data-ref="menu">',
    '    <button data-menu="inlineText">▤ 页面上显示文字</button>',
    '    <div class="msep"></div>',
    '    <button data-menu="copyTx">⧉ 复制原文</button>',
    '    <button data-menu="expTx">⤓ 导出原文 .txt</button>',
    '    <div class="msep"></div>',
    '    <button data-menu="copyAns">⧉ 复制答案</button>',
    '    <button data-menu="expAns">⤓ 导出答案 .txt</button>',
    '    <div class="msep"></div>',
    '    <button data-menu="dlAudio">⤓ 下载全部音频</button>',
    '  </div>',

    '  <div class="autobar" data-ref="autobar">',
    '    <span class="txt"></span>',
    '    <button data-act="autoCancel">取消</button>',
    '  </div>',

    '  <div class="toast" data-ref="toast"></div>',
    '</div>',

    '<div class="ball" data-ref="ball" title="展开面板（可拖动）">',
    '  <span data-ref="ballIcon">\uD83C\uDFA7</span>',
    '  <span class="bg" data-ref="ballN"></span>',
    '</div>'
  ].join('\n');

  /* ---------------- 构建 ---------------- */

  function mount() {
    if (root) return;
    host = document.createElement('div');
    host.id = '__cxh_host';
    // 铺满视口但 pointer-events:none，面板自己再开 auto —— 这样页面照常可点，
    // 面板的 right/top 也直接相对视口算，不受页面布局影响。
    host.style.cssText =
      'all:initial;position:fixed;top:0;left:0;width:100%;height:100%;' +
      'z-index:2147483647;pointer-events:none';
    root = host.attachShadow({ mode: 'open' });

    var style = document.createElement('style');
    style.textContent = CSS;
    root.appendChild(style);

    var box = document.createElement('div');
    box.innerHTML = HTML;
    while (box.firstElementChild) root.appendChild(box.firstElementChild);

    var wrap = root.querySelector('.wrap');
    ['hd', 'dot', 'fill', 'status', 'nAudio', 'nQ', 'nAns', 'tabAns', 'tabAu',
      'txBox', 'txInput', 'toast', 'menu', 'autobar', 'autoBtn', 'langbar', 'ball', 'ballN']
      .forEach(function (k) {
        el[k] = root.querySelector('[data-ref="' + k + '"]');
      });

    // 拖动
    var hd = root.querySelector('[data-ref="hd"]');
    var drag = null;
    hd.addEventListener('mousedown', function (e) {
      if (e.target.tagName === 'BUTTON') return;
      var r = wrap.getBoundingClientRect();
      drag = { x: e.clientX - r.left, y: e.clientY - r.top };
      wrap.style.left = r.left + 'px';
      wrap.style.top = r.top + 'px';
      wrap.style.right = 'auto';
      e.preventDefault();
    });
    window.addEventListener('mousemove', function (e) {
      if (!drag) return;
      var x = Math.max(0, Math.min(window.innerWidth - 80, e.clientX - drag.x));
      var y = Math.max(0, Math.min(window.innerHeight - 40, e.clientY - drag.y));
      wrap.style.left = x + 'px';
      wrap.style.top = y + 'px';
    });
    window.addEventListener('mouseup', function () { drag = null; });

    /* ---- 悬浮球：收起后变成可拖动的圆球，点一下还原 ---- */
    var ballDrag = null, ballMoved = false;

    function toBall() {
      var r = wrap.getBoundingClientRect();
      el.ball.style.left = Math.max(4, Math.min(window.innerWidth - 58, r.right - 54)) + 'px';
      el.ball.style.top = Math.max(4, Math.min(window.innerHeight - 58, r.top)) + 'px';
      wrap.style.display = 'none';
      el.ball.classList.add('on');
    }
    function fromBall() {
      el.ball.classList.remove('on');
      wrap.style.display = 'flex';
    }

    el.ball.addEventListener('mousedown', function (e) {
      var r = el.ball.getBoundingClientRect();
      ballDrag = { x: e.clientX - r.left, y: e.clientY - r.top };
      ballMoved = false;
      e.preventDefault();
    });
    window.addEventListener('mousemove', function (e) {
      if (!ballDrag) return;
      var x = Math.max(0, Math.min(window.innerWidth - 54, e.clientX - ballDrag.x));
      var y = Math.max(0, Math.min(window.innerHeight - 54, e.clientY - ballDrag.y));
      if (Math.abs(x - parseFloat(el.ball.style.left || 0)) > 2 ||
          Math.abs(y - parseFloat(el.ball.style.top || 0)) > 2) ballMoved = true;
      el.ball.style.left = x + 'px';
      el.ball.style.top = y + 'px';
    });
    window.addEventListener('mouseup', function () {
      if (ballDrag && !ballMoved) fromBall();
      ballDrag = null;
    });

    // 头部按钮
    root.querySelector('[data-act="setting"]').onclick = function (e) {
      e.stopPropagation();
      chrome.runtime.sendMessage({ type: 'CXH_OPEN_APP' });
    };
    root.querySelector('[data-act="min"]').onclick = function (e) {
      e.stopPropagation();
      toBall();
    };
    root.querySelector('[data-act="close"]').onclick = function (e) {
      e.stopPropagation();
      hide();
    };

    // 标签页
    root.querySelectorAll('.tabs button').forEach(function (b) {
      b.onclick = function () { selectTab(b.dataset.tab); };
    });

    // 底部 / 面板按钮
    root.querySelector('[data-act="run"]').onclick = function () {
      window.dispatchEvent(new CustomEvent('__cxh_run'));
    };
    root.querySelector('[data-act="applyAll"]').onclick = function () {
      window.dispatchEvent(new CustomEvent('__cxh_apply_all'));
    };
    root.querySelector('[data-act="auto"]').onclick = function () {
      window.dispatchEvent(new CustomEvent('__cxh_toggle_auto'));
    };
    root.querySelector('[data-act="autoCancel"]').onclick = function () {
      window.dispatchEvent(new CustomEvent('__cxh_auto_cancel'));
    };
    root.querySelector('[data-act="answerOnly"]').onclick = function () {
      var t = (el.txInput.value || '').trim();
      if (!t) return toast('先粘贴原文');
      window.dispatchEvent(new CustomEvent('__cxh_answer_only', { detail: { transcript: t } }));
    };

    // 导出菜单
    root.querySelector('[data-act="menu"]').onclick = function (e) {
      e.stopPropagation();
      // 倒计时条也在底部时，把菜单抬上去，别被盖住
      var ab = el.autobar && el.autobar.classList.contains('on');
      el.menu.classList.toggle('above', !!ab);
      el.menu.classList.toggle('on');
    };
    root.querySelectorAll('.menu button[data-menu]').forEach(function (b) {
      b.onclick = function (e) {
        e.stopPropagation();
        el.menu.classList.remove('on');
        window.dispatchEvent(new CustomEvent('__cxh_menu', { detail: { action: b.dataset.menu } }));
      };
    });
    // 点面板别处收起菜单
    root.querySelector('.body').addEventListener('click', function () {
      el.menu.classList.remove('on');
    });

    // 语言切换条
    if (el.langbar) {
      el.langbar.querySelectorAll('button').forEach(function (b) {
        b.onclick = function () {
          var mode = b.dataset.lang;
          if (mode === 'translate') {
            window.dispatchEvent(new CustomEvent('__cxh_translate'));
            return;
          }
          langMode = mode;
          el.langbar.querySelectorAll('button').forEach(function (x) {
            if (x.dataset.lang !== 'translate') x.classList.toggle('on', x.dataset.lang === mode);
          });
          renderTx();
        };
      });
    }

    document.documentElement.appendChild(host);
  }

  /* ---------------- 交互工具 ---------------- */

  function selectTab(name) {
    root.querySelectorAll('.tabs button').forEach(function (b) {
      b.classList.toggle('on', b.dataset.tab === name);
    });
    root.querySelectorAll('.pane').forEach(function (p) {
      p.classList.toggle('on', p.dataset.pane === name);
    });
  }

  var toastTimer = null;
  function toast(msg) {
    if (!el.toast) return;
    el.toast.textContent = msg;
    el.toast.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.toast.classList.remove('on'); }, 1900);
  }

  /* ---------------- 原文展示（原文 / 译文 / 双语） ---------------- */

  function renderTx() {
    if (!el.txBox) return;
    var r = result;
    if (!r) return;

    var en = r.globalTranscript || '';
    var zh = r.globalZh || '';
    var text = '';

    if (langMode === 'zh') text = zh;
    else if (langMode === 'both') text = en + (zh ? '\n\n———— 译文 ————\n\n' + zh : '');
    else text = en;

    if (!text) {
      el.txBox.className = 'tx empty';
      el.txBox.textContent = (langMode === 'zh' && !zh)
        ? '还没有译文，点右边「翻译」生成'
        : '识别完成后这里显示整页原文';
      return;
    }
    el.txBox.className = 'tx';
    el.txBox.textContent = text;
  }

  function langTag(lang) {
    var tag = document.createElement('span');
    tag.className = 'lg' + (lang === 'zh' ? ' zh' : '');
    tag.textContent = lang === 'zh' ? '中文' : 'EN';
    return tag;
  }

  function paintTx2(node, a, lang) {
    node.textContent = '';
    node.appendChild(langTag(lang));
    node.appendChild(document.createTextNode((lang === 'zh' ? a.zh : a.text) || '（无内容）'));
  }

  function paintQtx(node, p, lang) {
    node.textContent = '';
    node.appendChild(langTag(lang));
    node.appendChild(document.createTextNode((lang === 'zh' ? p.zh : p.transcript) || ''));
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------------- 状态渲染 ---------------- */

  function renderState(s) {
    if (!s) return;
    state = s;
    mount();

    el.dot.className = 'dot' + (s.phase === 5 ? ' bad' : s.running ? ' on' : s.phase === 4 ? ' on' : '');

    var pct = Math.max(0, Math.min(100, s.pct || 0));
    el.fill.style.width = pct + '%';
    el.fill.className = 'fill' + (s.kind === 'err' ? ' err' : (s.phase === 4 ? ' ok' : ''));

    el.status.textContent = s.text || '准备就绪';
    el.status.className = 'st' + (s.kind === 'err' ? ' err' : '');

    var st = root.querySelectorAll('.steps .s');
    st.forEach(function (node) {
      var n = Number(node.dataset.step);
      node.classList.toggle('on', s.running && s.phase === n);
      node.classList.toggle('done', (s.phase > n) || s.phase === 4);
    });

    var c = s.counts || {};
    el.nAudio.textContent = c.audios || 0;
    el.nQ.textContent = c.questions || 0;
    el.nAns.textContent = c.answered || 0;
    el.tabAns.textContent = c.answered || 0;
    el.tabAu.textContent = c.audios || 0;

    if (el.ballN) {
      var nAns = Number(c.answered) || 0;
      el.ballN.textContent = nAns > 99 ? '99+' : String(nAns);
      el.ballN.classList.toggle('on', nAns > 0);
    }

    var runBtn = root.querySelector('[data-act="run"]');
    if (s.running) {
      runBtn.textContent = '取消';
      runBtn.classList.add('warn');
      runBtn.onclick = function () { window.dispatchEvent(new CustomEvent('__cxh_cancel')); };
    } else {
      runBtn.textContent = '开始识别';
      runBtn.classList.remove('warn');
      runBtn.onclick = function () { window.dispatchEvent(new CustomEvent('__cxh_run')); };
    }

    if (s.result) {
      try {
        renderResult(s.result);
      } catch (err) {
        // 渲染炸了也必须让用户看见，而不是留一个空面板
        var pane0 = root.querySelector('[data-pane="ans"]');
        if (pane0) {
          pane0.innerHTML = '<div class="empty"><b>结果渲染出错</b>' +
            escapeHtml(err && err.message ? err.message : String(err)) + '</div>';
        }
        toast('结果渲染出错：' + (err && err.message ? err.message : err));
      }
    }
  }

  function renderResult(r) {
    if (!r || !r.pairs) return;
    result = r;
    qLang = {};
    mount();

    // 答案
    var pane = root.querySelector('[data-pane="ans"]');
    if (!r.pairs.length) {
      pane.innerHTML = '<div class="empty"><b>没有题目</b>页面结构可能变了</div>';
    } else {      pane.innerHTML = r.pairs.map(function (p) {
        var letters = (p.answer || '').toUpperCase();
        var opts = (p.options || []).map(function (o, i) {
          var L = 'ABCDEF'[i] || String(i + 1);
          var hit = letters.indexOf(L) >= 0;
          return '<div class="o' + (hit ? ' hit' : '') + '" data-q="' + p.index + '" data-o="' + i + '">' +
            '<span class="k">' + L + '</span>' +
            '<span class="v">' + escapeHtml(o) + '</span>' +
            '<span class="ck">✓</span></div>';
        }).join('');

        var stem = p.questionMissing || !p.title
          ? '<span class="none">（无印刷题干，问题在录音里）</span>'
          : escapeHtml(p.title);

        if (!opts) {
          opts = '<div class="o nonopts">选项没读到（页面结构不认识），这题只能自己对着原文判断</div>';
        }

        var ansTxt = p.answer
          ? '<span class="val">' + escapeHtml(p.answer) + '</span>'
          : '<span class="val none">未作答</span>';

        var txBlock = p.transcript
          ? '<div class="qtx" data-qtx="' + p.index + '"></div>'
          : '';

        return '<div class="q" data-qbox="' + p.index + '">' +
          '<div class="qh"><span class="no">' + (p.index + 1) + '</span>' +
          '<span class="tt">' + stem + '</span>' +
          (p.type ? '<span class="tag">' + escapeHtml(p.type) + '</span>' : '') + '</div>' +
          '<div class="ansrow"><span class="lab">答案</span>' + ansTxt +
          (p.answer ? '' : '<span class="un">需人工判断</span>') + '</div>' +
          opts + txBlock + '</div>';
      }).join('');

      /* 一题都没答出来时必须把原因和模型原话摆出来 ——
       * 否则用户只看到一片「需人工判断」，分不清是题目难、额度光了还是格式没认出来。 */
      var answeredCount = r.pairs.filter(function (p) { return !!p.answer; }).length;
      if (!answeredCount) {
        var w = document.createElement('div');
        w.style.cssText = 'font-size:11px;line-height:1.7;color:#9a6700;background:#fff8c5;' +
          'border:1px solid #f0e0a0;border-radius:7px;padding:8px 10px;word-break:break-all;flex:0 0 auto';
        var reason = r.aiError || 'AI 这次没给出可用的答案';
        var peek = String(r.raw || '').replace(/\s+/g, ' ').trim().slice(0, 260);
        var html = '<div class="wt">' + escapeHtml(reason) + '</div>';
        // aiError 里已经带了引文就别再重复一遍
        if (peek && reason.indexOf(peek.slice(0, 30)) < 0) {
          html += '<div class="wr">模型原话：' + escapeHtml(peek) + '</div>';
        }
        html += '<div class="wb"><button data-rawcopy="1">复制模型原始回复</button>' +
          '<span>原文和选项都在，可自己判断</span></div>';
        w.innerHTML = html;

        var bc = w.querySelector('[data-rawcopy]');
        if (bc) {
          bc.onclick = function (e) {
            e.stopPropagation();
            window.dispatchEvent(new CustomEvent('__cxh_copy_raw'));
          };
        }
        pane.insertBefore(w, pane.firstChild);
      }

      pane.querySelectorAll('.o').forEach(function (node) {
        node.onclick = function () {
          window.dispatchEvent(new CustomEvent('__cxh_apply_one', {
            detail: { q: Number(node.dataset.q), o: Number(node.dataset.o) }
          }));
        };
      });

      pane.querySelectorAll('.qtx').forEach(function (node) {
        var qi = Number(node.dataset.qtx);
        var p = r.pairs[qi];
        if (!p) return;
        var lang = qLang[qi] || 'en';
        paintQtx(node, p, lang);
        node.onclick = function (e) {
          e.stopPropagation();
          if (!p.zh) return;
          qLang[qi] = (qLang[qi] === 'zh') ? 'en' : 'zh';
          paintQtx(node, p, qLang[qi]);
        };
      });
    }

    // 原文
    if (r.globalTranscript) {
      el.txInput.value = r.globalTranscript;
      renderTx();
    }

    // 音频
    if (r.audios && r.audios.length) {
      setAudios(r.audios);
    }

    // 只在拿到「新的一次结果」时跳到答案页；之后用户自己切到原文/音频就别再抢回来
    if (lastJumpAt !== r.finishedAt) {
      lastJumpAt = r.finishedAt;
      selectTab('ans');
    }
  }

  function setAudios(list) {
    audios = list || [];
    audioLang = audios.map(function () { return 'en'; });
    mount();
    el.tabAu.textContent = audios.length;
    el.nAudio.textContent = Math.max(Number(el.nAudio.textContent) || 0, audios.length);

    var pane = root.querySelector('[data-pane="au"]');
    if (!audios.length) {
      pane.innerHTML = '<div class="empty"><b>还没抓到音频</b>先让播放器播一下</div>';
      return;
    }
    pane.innerHTML = audios.map(function (a, i) {
      var playable = !!a.url;
      var row = '<div class="au"><span class="ic">♪</span>' +
        '<span class="nm" title="' + escapeHtml(a.url || a.name || '') + '">' +
          escapeHtml(a.name || a.url) + '</span>' +
        (playable
          ? '<audio controls preload="none" src="' + escapeHtml(a.url) + '"></audio>'
          : '<span class="pending">地址未解析</span>') +
        '<button class="dl" data-idx="' + i + '" title="下载这个音频"' +
          (playable ? '' : ' disabled') + '>⤓</button></div>';

      var tx = a.text ? '<div class="tx2" data-audtx="' + i + '"></div>' : '';
      return row + tx;
    }).join('');

    pane.querySelectorAll('.dl').forEach(function (b) {
      b.onclick = function (e) {
        e.stopPropagation();
        var a = audios[Number(b.dataset.idx)];
        if (!a) return;
        window.dispatchEvent(new CustomEvent('__cxh_download_audio', {
          detail: { audios: [a] }
        }));
      };
    });

    pane.querySelectorAll('.tx2').forEach(function (node) {
      var i = Number(node.dataset.audtx);
      var a = audios[i];
      if (!a) return;
      var lang = audioLang[i] || 'en';
      paintTx2(node, a, lang);
      node.onclick = function (e) {
        e.stopPropagation();
        if (!a.zh) return;
        audioLang[i] = (audioLang[i] === 'zh') ? 'en' : 'zh';
        paintTx2(node, a, audioLang[i]);
      };
    });
  }

  function markApplied(qIndex, optIndex) {
    mount();
    var box = root.querySelector('[data-qbox="' + qIndex + '"]');
    if (!box) return;
    box.querySelectorAll('.o').forEach(function (n) { n.classList.remove('done'); });
    var target = box.querySelector('.o[data-o="' + optIndex + '"]');
    if (target) target.classList.add('done');
  }

  /* ---------------- 对外 ---------------- */

  function show() {
    mount();
    var w = root.querySelector('.wrap');
    if (w) w.style.display = 'flex';
    if (el.ball) el.ball.classList.remove('on');
  }
  function hide() {
    if (!root) return;
    var w = root.querySelector('.wrap');
    if (w) w.style.display = 'none';
    if (el.ball) el.ball.classList.remove('on');
  }
  function toggle() {
    mount();
    var w = root.querySelector('.wrap');
    if (w.style.display === 'none') show(); else hide();
  }

  /* 收成悬浮球 / 从球展开 —— 给 main.js 用（默认就该是球） */
  function mini() {
    mount();
    var w = root.querySelector('.wrap');
    if (el.ball) {
      // 面板还没量到尺寸就落到右下角默认位，别飞到 (0,0)
      if (!el.ball.style.left) {
        var r = w ? w.getBoundingClientRect() : null;
        var left = (r && r.width) ? Math.max(4, Math.min(window.innerWidth - 58, r.right - 54))
                                  : window.innerWidth - 74;
        var top = (r && r.height) ? Math.max(4, Math.min(window.innerHeight - 58, r.top))
                                  : Math.max(120, window.innerHeight - 150);
        el.ball.style.left = left + 'px';
        el.ball.style.top = top + 'px';
      }
      el.ball.classList.add('on');
    }
    if (w) w.style.display = 'none';
  }
  function maxi() {
    mount();
    var w = root.querySelector('.wrap');
    if (w) w.style.display = 'flex';
    if (el.ball) el.ball.classList.remove('on');
  }

  function setAuto(on) {
    mount();
    if (!el.autoBtn) return;
    el.autoBtn.textContent = '自动:' + (on ? '开' : '关');
    el.autoBtn.style.color = on ? '#1d4ed8' : '';
    el.autoBtn.style.borderColor = on ? '#c7d7fe' : '';
    el.autoBtn.style.background = on ? '#eef4ff' : '';
  }

  function showAutoBar(text) {
    mount();
    if (!el.autobar) return;
    el.autobar.querySelector('.txt').textContent = text;
    el.autobar.classList.add('on');
  }

  function hideAutoBar() {
    if (el.autobar) el.autobar.classList.remove('on');
  }

  return {
    mount: mount,
    show: show,
    hide: hide,
    toggle: toggle,
    mini: mini,
    maxi: maxi,
    renderState: renderState,
    renderResult: renderResult,
    setAudios: setAudios,
    markApplied: markApplied,
    setAuto: setAuto,
    showAutoBar: showAutoBar,
    hideAutoBar: hideAutoBar,
    toast: toast,
    selectTab: selectTab,
    getResult: function () { return result; }
  };
})();
