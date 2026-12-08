/* 注入到 chat.deepseek.com，供后台「免 key」模式驱动网页版
 * 关键点：DeepSeek 前端是 React，直接改 textarea.value 不会触发 onChange，
 * 必须走原生 setter + input 事件。
 */
(function () {
  if (window.__CXH_DS__) return;
  window.__CXH_DS__ = true;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function waitFor(fn, timeoutMs) {
    return new Promise((resolve) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        let v = null;
        try { v = fn(); } catch (e) {}
        if (v) { clearInterval(iv); resolve(v); return; }
        if (Date.now() - t0 > timeoutMs) { clearInterval(iv); resolve(null); }
      }, 250);
    });
  }

  function findInput() {
    return (
      document.querySelector('textarea') ||
      document.querySelector('#chat-input') ||
      document.querySelector('[contenteditable="true"]') ||
      document.querySelector('div[role="textbox"]')
    );
  }

  function findSendButton(input) {
    // 优先看 aria-label
    const btns = [...document.querySelectorAll('button, [role="button"]')];
    const byLabel = btns.find((b) => {
      const l = (b.getAttribute('aria-label') || '') + ' ' + (b.getAttribute('title') || '');
      return /发送|send/i.test(l) && !b.disabled;
    });
    if (byLabel) return byLabel;
    if (input) {
      // 输入框附近的最后一个按钮
      const box = input.closest('div');
      let cur = box;
      for (let i = 0; i < 4 && cur; i++, cur = cur.parentElement) {
        const b = cur.querySelector('button:not([disabled])');
        if (b) return b;
      }
    }
    return null;
  }

  function setText(el, text) {
    el.focus();
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(el, text);
      else el.value = text;
    } else {
      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(el);
      sel.removeAllRanges();
      sel.addRange(range);
      document.execCommand('insertText', false, text);
      if (!el.innerText || el.innerText.length < 3) el.textContent = text;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function readAnswer() {
    const sels = [
      '.ds-markdown',
      '[class*="markdown"]',
      '[class*="message"] .markdown',
      '[class*="assistant"]'
    ];
    for (const s of sels) {
      const nodes = [...document.querySelectorAll(s)];
      if (!nodes.length) continue;
      const last = nodes[nodes.length - 1];
      const t = (last.innerText || '').trim();
      if (t.length > 1) return t;
    }
    return '';
  }

  async function ask(prompt) {
    const input = await waitFor(findInput, 20000);
    if (!input) {
      throw new Error('找不到输入框。可能要求登录 chat.deepseek.com，先手动登录一次。');
    }

    // 检查是否被要求登录
    const bodyText = document.body.innerText || '';
    if (/登录|Log\s*in|Sign\s*in/i.test(bodyText) && !/新对话|New chat|深度思考/i.test(bodyText)) {
      throw new Error('DeepSeek 网页版要求登录，先去 https://chat.deepseek.com 登录一次');
    }

    setText(input, prompt);
    await sleep(500);

    const btn = findSendButton(input);
    if (!btn) throw new Error('找不到发送按钮');

    const before = readAnswer();
    btn.click();

    // 轮询回复，连续 3 次相同且与之前不同才认为稳定
    let last = '';
    let stable = 0;
    const t0 = Date.now();
    while (Date.now() - t0 < 170000) {
      await sleep(1000);
      const cur = readAnswer();
      if (!cur) continue;
      if (cur === before) continue;
      if (cur === last) {
        stable++;
        if (stable >= 3) return cur;
      } else {
        stable = 0;
        last = cur;
      }
    }
    if (last) return last;
    throw new Error('等回复超时');
  }

  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (msg.type !== 'CXH_ASK') return;
    ask(msg.prompt)
      .then((text) => reply({ ok: true, text }))
      .catch((e) => reply({ ok: false, error: e.message }));
    return true;
  });
})();
