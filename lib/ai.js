/* AI 答题 / 翻译 / 答案解析
 *
 * 这个文件承担三件事：
 *   1. 把「题目 + 对应听力原文」拼成 prompt，要答案
 *   2. 把听力原文逐条翻成中文（每条必须各归各位，不能串段）
 *   3. 把模型回的话解析成 { 题号: "A" }，并对齐成 1..n
 *
 * 三条解析原则（踩过坑之后定下的）：
 *   - 模型可能按页面真实题号回（23..26），也可能按 1..n 回 —— 一律先解析再对齐
 *   - markdown 粗体 / 全角冒号 / 「1. A」/「1、A」都要认
 *   - 宁可少答一题，也不能把 A 题的答案贴到 B 题上
 */

import { Dialogue, tidyZh } from './dialogue.js';

/* ============================================================
 * 0. 通道
 * ============================================================ */

const PRESETS = {
  deepseek: { base: 'https://api.deepseek.com', model: 'deepseek-chat' },
  openai: { base: 'https://api.openai.com/v1', model: 'gpt-4o-mini' }
};

function pick(cfg, key, def) {
  const v = cfg && cfg[key];
  return v && String(v).trim() ? String(v).trim() : def;
}

async function callChat(prompt, cfg, kind) {
  // 翻译单独配了通道（trBase/trKey/trModel 任一非空）就走它，否则跟着答题通道
  const trOwn = kind === 'translate' && (
    pick(cfg, 'trBase', '') || pick(cfg, 'trKey', '') || pick(cfg, 'trModel', '')
  );

  const provider = trOwn ? 'openai' : pick(cfg, 'aiProvider', 'deepseek');

  if (provider === 'web') {
    return deepseekWeb(prompt, cfg);
  }

  const preset = PRESETS[provider] || {};
  const base = pick(cfg, trOwn ? 'trBase' : 'aiBase', preset.base || PRESETS.deepseek.base);
  const model = pick(cfg, trOwn ? 'trModel' : 'aiModel', preset.model || PRESETS.deepseek.model);
  const key = pick(cfg, trOwn ? 'trKey' : 'aiKey', '');

  if (!key) throw new Error('还没有填 AI 的 API Key');

  const sys = kind === 'translate'
    ? '你是专业的英译中翻译。只输出译文本身，不要解释、不要加序号以外的任何文字。'
    : '你是英语听力考试助手。只按要求的格式输出答案，不要解释。';

  // 8 题一轮，1024 对思考型模型很容易截断成空回包
  const maxTokens = kind === 'translate' ? 2048 : 2048;
  return chatCompletions(prompt, sys, base, key, model, maxTokens);
}

/* ============================================================
 * 1. 翻译（逐条对齐，绝不串段）
 * ============================================================ */

function looksChinese(s) {
  return /[\u4e00-\u9fa5]/.test(String(s || ''));
}

/* 一段译文长得像不像这一段原文的译文：
 * 中文通常比英文短；若比英文长出两倍以上，多半是把别的段一起塞进来了。 */
export function plausible(en, zh) {
  const a = String(en || '').length;
  const b = String(zh || '').length;
  if (!b) return false;
  return b <= Math.max(80, a * 2.2);
}

function stripPrefix(s) {
  return String(s || '')
    .replace(/^\s*(?:第\s*\d+\s*[条段]?|译文|翻译)\s*[:：]?\s*/i, '')
    .replace(/^\s*\d{1,2}\s*[:：.、]\s*/, '')
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .trim();
}

/* 对话专用提示：要求按说话人分段，并标出男/女 */
/* 翻译的目标语言与说话人标注方式，都来自控制台「翻译」那几张选项 */
function tLang(cfg) {
  return pick(cfg, 'translateLang', '简体中文') || '简体中文';
}

function speakerStyle(cfg) {
  const s = pick(cfg, 'speakerStyle', 'auto').toLowerCase();
  return (s === 'gender' || s === 'off') ? s : 'auto';
}

function dialogPrompt(text, cfg) {
  const style = speakerStyle(cfg);
  let tail;

  if (style === 'off') {
    tail = '每段单独一行，不要写「男：」「女：」这类标注，也不要在开头写说话人。\n';
  } else if (style === 'gender') {
    tail = '每段单独一行，男人的话以「男：」开头，女人的话以「女：」开头。\n';
  } else {
    tail =
      '每段单独一行。如果这段对话里出现了人物名字（例如 Jose、Mary），就用名字开头，写成「乔斯：」「玛丽：」；\n' +
      '确定不了名字的，才用「男：」「女：」。同一段对话里前后要保持一致，不要一会儿用名字一会儿用男女。\n';
  }

  return (
    '这是一段英语听力里的两人对话。请逐句翻译成' + tLang(cfg) + '，并按说话人分段：\n' +
    tail +
    '原文没有明确标出说话人的，按上下文判断；确实判断不了的，接到上一段后面，不要凭空编造新的说话人。\n' +
    '只输出译文，不要解释、不要加序号。\n\n' +
    String(text || '').trim()
  );
}

async function translate(items, cfg) {
  const list = (items || []).filter((x) => x && x.text && String(x.text).trim());
  if (!list.length) return {};

  const out = {};

  const isDlg = (t) => Dialogue.looksDialogue(t);
  const plain = list.filter((it) => !isDlg(it.text));
  const dialog = list.filter((it) => isDlg(it.text));

  // ① 非对话：整批一次，按编号回（快）
  if (plain.length) {
    try {
      const body = plain
        .map((it, i) => `[${i + 1}] ${String(it.text).replace(/\s+/g, ' ').trim()}`)
        .join('\n\n');
      const raw = await callChat(
        '把下面每一段英文分别翻译成' + tLang(cfg) + '。\n' +
          '必须一段对一段，按同样的编号输出，每段单独一行，不要合并、不要漏段：\n\n' +
          body,
        cfg,
        'translate'
      );
      const parsed = parseNumbered(raw, plain.length);
      plain.forEach((it, i) => {
        const zh = stripPrefix(parsed[i + 1] || '');
        if (zh && looksChinese(zh) && plausible(it.text, zh)) out[it.id] = zh;
      });
    } catch (e) {
      /* 整批失败就走下面的逐段 */
    }
  }

  // ② 对话：逐条译，并要求按说话人分段、标出男/女
  for (const it of dialog) {
    if (out[it.id]) continue;
    try {
      const style = speakerStyle(cfg);
      const one = await callChat(dialogPrompt(it.text, cfg), cfg, 'translate');
      let zh = style === 'off'
        ? Dialogue.stripLabels(stripPrefix(one))
        : tidyZh(stripPrefix(one));

      // 模型没按要求标说话人时，明确点出来再要一次（只重试一次）
      if (style !== 'off' && zh && looksChinese(zh) && !Dialogue.hasLabels(zh)) {
        const want = style === 'gender'
          ? '「男：」或「女：」'
          : '「名字：」，或者知道性别时用「男：」「女：」';
        try {
          const two = await callChat(
            dialogPrompt(it.text, cfg) +
              '\n\n注意：上一版没有标注说话人。这一版必须每一段都以' + want + '开头。',
            cfg,
            'translate'
          );
          const z2 = tidyZh(stripPrefix(two));
          if (z2 && looksChinese(z2) && Dialogue.hasLabels(z2)) zh = z2;
        } catch (e2) { /* 重试失败就用上一版 */ }
      }

      if (zh && looksChinese(zh)) out[it.id] = zh;
    } catch (e) {
      /* 失败留空 */
    }
  }

  // ② 缺哪段补哪段，逐段单独译
  //    —— 关键：绝不把「一段合并译文」扇出给所有条目（那是 v1.3.1 的 bug）
  for (const it of list) {
    if (out[it.id]) continue;
    try {
      const one = await callChat(
        '把下面这段英文翻译成简体中文。只输出译文：\n\n' + String(it.text).trim(),
        cfg,
        'translate'
      );
      const zh = stripPrefix(one);
      if (zh && looksChinese(zh)) out[it.id] = zh;
    } catch (e) {
      /* 单段失败就留空，界面显示「暂无译文」，不拿别段顶替 */
    }
  }

  return out;
}

/* ---------------- 解析：编号译文 ---------------- */

function parseNumbered(raw, n) {
  const out = {};
  if (!raw) return out;

  const s = String(raw).replace(/[`*]/g, '').replace(/\r/g, '');
  const re = /(?:^|\n)\s*[\[(（]?\s*(\d{1,2})\s*[\])）]?\s*[.、,:：]\s*([\s\S]*?)(?=\n\s*[\[(（]?\s*\d{1,2}\s*[\])）]?\s*[.、,:：]|$)/g;

  let m;
  while ((m = re.exec(s)) !== null) {
    const i = parseInt(m[1], 10);
    if (i < 1 || i > n) continue;
    const body = m[2].replace(/\s+/g, ' ').trim();
    if (body) out[i] = body;
  }
  return out;
}

/* ============================================================
 * 2. 答题
 * ============================================================ */

function optionLetter(i) {
  return 'ABCDEFGH'[i] || String(i + 1);
}

function buildBlockText(b) {
  const parts = [];
  if (b.audioNames && b.audioNames.length) {
    parts.push('【音频】' + b.audioNames.join(' / '));
  }
  if (b.transcript) {
    const tx = String(b.transcript).trim();
    parts.push('【听力原文】\n' + tx);
    // 只转出一句问句 = 多半没转全（或这段音频本来只有题干），别让模型硬猜
    if (tx.length < 40 && /[?？]/.test(tx)) {
      parts.push('（注意：这段原文只有一句问句，材料可能没转全。若信息不足，答案写 ? 并说明缺什么，不要硬猜）');
    }
  } else {
    parts.push('【听力原文】\n（这一段没转出文字，只能从选项推断）');
  }
  const missing = b.questionMissing || !b.title;
  // 听力题的题干常常只以语音形式出现在原文里（音频念的就是「9. Where has Sally been to?」），
  // 必须明确让模型先去原文里找问句，否则它只会盯着选项瞎猜
  const stem = missing
    ? '（本题没有印刷题干：问题以语音形式出现在上面的【听力原文】里。' +
      '请先在原文中找到那句问句，再据此作答）'
    : b.title;
  parts.push('【题目】' + stem);
  if (b.options && b.options.length) {
    parts.push('【选项】\n' + b.options.map((o, i) => optionLetter(i) + '. ' + o).join('\n'));
  } else {
    parts.push('【选项】（无选项，判断题）');
  }
  return parts.join('\n');
}

function buildPrompt({ blocks, globalTranscript, commonTranscript, questions, strict }) {
  // 有 blocks 但每段转写都是空的（配对失败 / 转写失败）时，必须回退到整段原文，
  // 否则模型只看到空的【题目】+【选项】，一句都判断不出来
  const hasBlocks = !!blocks && blocks.some((b) => (b.transcript || '').trim().length > 0);
  const lines = [];

  lines.push('下面是一份英语听力考试的题目。请根据每题的听力原文和选项，选出正确的一项。');
  lines.push('注意：这类题的题干常常只以语音形式出现在【听力原文】里（音频会念出「9. Where has Sally been to?」这样的问句），');
  lines.push('不要只看选项猜，先把它在原文里找出来。');
  lines.push('');

  // 共用材料（passage）必须排在每题之前：几个问句之间没有上下文，答案就在这段里
  if (commonTranscript && String(commonTranscript).trim()) {
    lines.push('【所有题共用的听力材料】');
    lines.push(String(commonTranscript).trim().slice(0, 8000));
    lines.push('');
    lines.push('以上是这几道题共用的短文，下面的每题都要结合它来答。');
    lines.push('');
  }

  if (hasBlocks) {
    blocks.forEach((b) => {
      lines.push('======== 第 ' + (b.index + 1) + ' 题 ========');
      lines.push(buildBlockText(b));
      lines.push('');
    });
  } else {
    lines.push('【整段听力原文】');
    lines.push(String(globalTranscript || '').slice(0, 12000));
    lines.push('');
    (questions || []).forEach((q, i) => {
      lines.push('======== 第 ' + (i + 1) + ' 题 ========');
      lines.push('【题目】' + (q.questionMissing || !q.title ? '（无印刷题干，问题在录音里）' : q.title));
      if (q.options && q.options.length) {
        lines.push('【选项】\n' + q.options.map((o, k) => optionLetter(k) + '. ' + o).join('\n'));
      }
      lines.push('');
    });
  }

  const n = hasBlocks ? blocks.length : (questions || []).length;

  lines.push('---- 输出要求 ----');
  lines.push('严格按「题号:答案」一行一题，题号从 1 开始、连续到 ' + n + '。');
  lines.push('答案只写选项字母（多选连写，如 AB）。实在判断不了就写 ?。');

  if (strict) {
    lines.push('');
    lines.push('重要：只输出答案行本身。不要复述题目、不要写分析、不要加任何其它文字。');
    lines.push('示例：');
    lines.push('1:A');
    lines.push('2:C');
  }

  return lines.join('\n');
}

async function answer({ blocks, globalTranscript, commonTranscript, questions }, cfg, opts) {
  const strict = !!(opts && opts.strict);
  const prompt = buildPrompt({ blocks, globalTranscript, commonTranscript, questions, strict });
  const raw = await callChat(prompt, cfg, 'answer');
  const parsed = parseAnswers(raw);
  const count = (blocks && blocks.length) || (questions || []).length || 0;
  return { raw, parsed, answers: alignAnswers(parsed, count) };
}

/* ---------------- 解析答案 ---------------- */

function normLetters(v) {
  let x = String(v || '').toUpperCase().replace(/？/g, '?').replace(/[^A-F?]/g, '');
  if (!x) return '';
  if (x.indexOf('?') >= 0) return '?';
  return Array.from(new Set(x.split(''))).join('');
}

/**
 * 从模型回话里抽 { 题号: "A" }。
 * 认这些写法：`1:A` `1. A` `1、A` `1：A` `第1题：A` `[1] A` `**1:A**`
 * 以及一行挤多题：`1:A 2:B 3:C`
 */
export function parseAnswers(text) {
  const out = {};
  if (!text) return out;

  // 全角标点转半角 + 去掉 markdown 记号（`1. **A**` 就靠这一步救回来）
  const s = String(text)
    .replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[`*_#>]/g, ' ')
    .replace(/\r/g, '');

  // ① 全文扫（一行挤多题 `1:A 2:B 3:C` 也吃得住）
  //    先全文、后逐行：反过来的话第一行命中就返回了，后面的题全丢。
  const reAll = /(?:^|[\s,;、，|])(?:第\s*)?(\d{1,3})\s*(?:题)?\s*[:.、,，)）\-—]\s*([A-Fa-f?]{1,8})(?![A-Za-z])/gm;
  const multi = {};
  let mm;
  while ((mm = reAll.exec(s)) !== null) {
    const n = parseInt(mm[1], 10);
    if (!n || n > 300) continue;
    const v = normLetters(mm[2]);
    if (v) multi[n] = v;
  }
  if (Object.keys(multi).length >= 2) return multi;

  // ② 逐行：行首编号 + 字母（整段只有一题时走这里）
  for (const line of s.split('\n')) {
    const m = line.match(/^\s*[\[(]?\s*(?:第\s*)?(\d{1,3})\s*(?:题)?\s*[\])]?\s*[:.、,，)）\-—]?\s*([A-Fa-f?]{1,8})(?![A-Za-z])/);
    if (!m) continue;
    const n = parseInt(m[1], 10);
    if (!n || n > 300) continue;
    const v = normLetters(m[2]);
    if (v) out[n] = v;
  }
  if (Object.keys(out).length) return out;
  if (Object.keys(multi).length) return multi;

  // ④ 一行一个裸字母（模型偶尔只回 `B\nB\nC\nD`）
  const bare = s.split('\n')
    .map((l) => l.trim().replace(/^[([【（]/, '').replace(/[)\]】）.]$/, '').trim())
    .filter((l) => /^[A-Fa-f]$/.test(l));
  if (bare.length >= 2) {
    bare.forEach((c, i) => { out[i + 1] = c.toUpperCase(); });
    return out;
  }

  // ③ 整段只给了一个答案
  const one =
    s.match(/(?:答案|answer)\s*[:.=]?\s*([A-Fa-f])(?![A-Za-z])/) ||
    s.match(/^\s*([A-Fa-f])\s*$/m);
  if (one) out[1] = one[1].toUpperCase();

  return out;
}

/**
 * 把解析结果对齐成 1..count。
 *
 * 模型很常按页面真实题号回（比如题号 23..26），这时直接取 answers[index+1] 会全空。
 * 三种情况：
 *   - 1..count 全齐          → 原样
 *   - 条目数正好等于 count    → 按出现顺序对位
 *   - 条目数少于 count 且全 >count → 整体平移（23,25 → 1,3）
 */
export function alignAnswers(parsed, count) {
  const out = {};
  if (!parsed) return out;

  // 模型偶尔从 0 开始编号（0:A … 7:H）。整体 +1 再对齐，否则每题都错位
  const n0 = Math.max(1, count | 0);
  if (parsed[0] && !parsed[n0]) {
    const shifted = {};
    Object.keys(parsed).forEach((k) => {
      const i = Number(k);
      const v = parsed[k];
      if (v && i >= 0) shifted[i + 1] = v;
    });
    parsed = shifted;
  }

  const keys = Object.keys(parsed)
    .map(Number)
    .filter((k) => k > 0 && parsed[k])
    .sort((a, b) => a - b);
  if (!keys.length) return out;

  const n = Math.max(1, count | 0);
  const full = Array.from({ length: n }, (_, i) => i + 1).every((k) => parsed[k]);

  if (full) {
    keys.forEach((k) => { out[k] = parsed[k]; });
    return out;
  }

  if (keys.length === n) {
    keys.forEach((k, i) => { out[i + 1] = parsed[k]; });
    return out;
  }

  if (keys.length < n && keys.every((k) => k > n)) {
    const shift = keys[0] - 1;
    keys.forEach((k) => { out[k - shift] = parsed[k]; });
    return out;
  }

  keys.forEach((k) => { out[k] = parsed[k]; });
  return out;
}

/* ============================================================
 * 3. DeepSeek 网页版（免 key）
 * ============================================================ */

function waitTabComplete(tabId, timeoutMs) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const tick = async () => {
      try {
        const tab = await chrome.tabs.get(tabId);
        if (tab.status === 'complete') return resolve();
      } catch (e) {
        return reject(e);
      }
      if (Date.now() - t0 > timeoutMs) return reject(new Error('等待网页加载超时'));
      setTimeout(tick, 500);
    };
    tick();
  });
}

function sendToTab(tabId, msg, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('网页版应答超时')), timeoutMs || 180000);
    chrome.tabs.sendMessage(tabId, msg, (r) => {
      clearTimeout(timer);
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
      resolve(r);
    });
  });
}

async function deepseekWeb(prompt, cfg) {
  const tab = await chrome.tabs.create({ url: 'https://chat.deepseek.com/', active: false });
  try {
    await waitTabComplete(tab.id, 40000);
    await new Promise((r) => setTimeout(r, 3000));
    const res = await sendToTab(tab.id, { type: 'CXH_ASK', prompt }, 180000);
    if (!res || !res.ok) throw new Error('网页版失败：' + ((res && res.error) || '无返回'));
    return res.text || '';
  } finally {
    if (!cfg.keepTab) chrome.tabs.remove(tab.id).catch(() => {});
  }
}

/* ---------------- OpenAI 兼容 ---------------- */

async function chatCompletions(prompt, sys, base, key, model, maxTokens) {
  const url = String(base).replace(/\/+$/, '') + '/chat/completions';
  const r = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + (key || '')
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: sys },
        { role: 'user', content: prompt }
      ],
      temperature: 0,
      max_tokens: maxTokens || 1024,
      stream: false
    })
  });

  const t = await r.text();
  if (!r.ok) throw new Error('AI ' + r.status + '：' + t.slice(0, 300));

  let j;
  try {
    j = JSON.parse(t);
  } catch (e) {
    throw new Error('AI 回包不是 JSON：' + t.slice(0, 200));
  }

  const ch = j && j.choices && j.choices[0];
  const msg = ch && ch.message;
  if (!msg) throw new Error('AI 回包结构不认识：' + t.slice(0, 200));

  // 思考型模型（deepseek-reasoner 一类）有时把话全写在 reasoning_content 里，content 是空的
  const c = typeof msg.content === 'string' ? msg.content : '';
  const rc = typeof msg.reasoning_content === 'string' ? msg.reasoning_content : '';
  const out = c.trim() ? c : rc;

  if (!out.trim()) {
    const fin = ch.finish_reason ? '（finish_reason=' + ch.finish_reason + '）' : '';
    const hint = ch.finish_reason === 'length'
      ? '：被 max_tokens 截断了，题多时换成不带思考的模型'
      : '';
    throw new Error('AI 返回了空内容' + fin + hint);
  }
  return out;
}

/* ============================================================
 * 4. 导出
 * ============================================================ */

export const Ai = {
  answer,
  translate
};
