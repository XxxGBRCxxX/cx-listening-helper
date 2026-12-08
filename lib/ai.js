/* AI：答题 + 翻译
 * 三个后端共用 callChat()
 *   deepseek —— DeepSeek 官方 API（OpenAI 兼容）
 *   openai   —— 任意 OpenAI 兼容端点
 *   web      —— 免 key，开后台标签页走 chat.deepseek.com
 */
import { looksChinese } from './text.js';

export const Ai = {
  async answer({ blocks, globalTranscript, questions }, cfg) {
    const prompt = buildPrompt({ blocks, globalTranscript, questions });
    const raw = await callChat(prompt, cfg, 'answer');
    return { raw, answers: parseAnswers(raw) };
  },

  /* items: [{id, text}] → {id: 中文} */
  async translate(items, cfg) {
    const list = (items || []).filter((x) => x && x.text && String(x.text).trim());
    if (!list.length) return {};

    const prompt = [
      '把下面每段英文听力原文翻译成简体中文。',
      '要求：',
      '1. 保留说话人标记（W: / M: / Man: / Woman: 等）并译成「女：」「男：」这种形式；',
      '2. 严格按编号输出，每段一行，格式 `编号: 译文`；',
      '3. 不要输出英文原文，不要解释，不要合并或省略段落。',
      '',
      ...list.map((it, i) => `[${i + 1}]\n${String(it.text).trim()}`)
    ].join('\n');

    const raw = await callChat(prompt, cfg, 'translate');
    const parsed = parseNumbered(raw, list.length);

    const out = {};
    list.forEach((it, i) => {
      const zh = parsed[i + 1] || '';
      if (zh && looksChinese(zh)) out[it.id] = zh;
    });

    // 第一段失败就整段整体重试一次（有些模型会漏掉编号）
    if (Object.keys(out).length === 0) {
      const plain = await callChat(
        '把下面的英文直接翻译成简体中文，只输出译文：\n\n' +
          list.map((it) => String(it.text).trim()).join('\n\n'),
        cfg,
        'translate'
      );
      if (looksChinese(plain)) {
        list.forEach((it) => { out[it.id] = plain.trim(); });
      }
    }

    return out;
  }
};

/* ---------------- 后端分发 ---------------- */

async function callChat(prompt, cfg, kind) {
  const sys = kind === 'translate'
    ? '你是翻译引擎，只输出译文，不写任何解释。'
    : '你是答题助手，只输出规定格式的答案，不写解释。';

  switch (cfg.aiProvider || 'deepseek') {
    case 'web':
      return deepseekWeb(prompt, cfg);
    case 'openai':
      return chatCompletions(
        prompt, sys,
        cfg.aiBase || 'https://api.openai.com/v1',
        cfg.aiKey,
        cfg.aiModel || 'gpt-4o-mini',
        kind === 'translate' ? 2048 : 1024
      );
    case 'deepseek':
    default:
      return chatCompletions(
        prompt, sys,
        cfg.aiBase || 'https://api.deepseek.com',
        cfg.aiKey,
        cfg.aiModel || 'deepseek-chat',
        kind === 'translate' ? 2048 : 1024
      );
  }
}

/* ---------------- Prompt：答题 ---------------- */

function buildBlocks(blocks) {
  return blocks
    .map((b) => {
      const opts = (b.options || [])
        .map((o, i) => `  ${'ABCDEF'[i] || i + 1}. ${o}`)
        .join('\n');
      const tr = b.transcript ? b.transcript : '(这段音频没有转写出内容)';
      const stem = b.questionMissing || !b.title
        ? '（这道题没有印刷题干，问题本身在录音里。请从原文推断录音问的是什么，再据此选答案）'
        : b.title;
      return [
        `### 第 ${b.index + 1} 题${b.type ? '（' + b.type + '）' : ''}`,
        '【对应听力原文】',
        tr,
        '【题目】',
        stem,
        opts
      ].join('\n');
    })
    .join('\n\n');
}

function buildPrompt({ blocks, globalTranscript, questions }) {
  const hasBlocks = blocks && blocks.length && blocks.some((b) => b.transcript);
  const someMissing = hasBlocks && blocks.some((b) => !b.transcript);

  if (hasBlocks) {
    const parts = [
      '你是一名英语听力考试答题助手。下面按题目顺序给出「该题对应的听力原文」与「题目选项」。',
      '原文来自语音识别，可能有少量拼写误差，请结合语境自行纠正。',
      '注意：听力题常常没有印刷题干，问题本身在录音里。这种情况要从原文里找出录音问的那句，再对照选项作答。'
    ];

    if (someMissing && globalTranscript) {
      parts.push(
        '',
        '有些题目标注「该题未拿到单独音频」，请到下面这段「整页原文」里找与之相关的那段：',
        '【整页原文】',
        globalTranscript
      );
    }

    parts.push('', buildBlocks(blocks));
    parts.push(
      '',
      '请逐题给出答案。输出格式严格如下，每题一行，不要任何解释、不要编号以外的文字：',
      '1:A',
      '2:C',
      '3:B',
      '多选题写作 2:AB；判断题 A=对 B=错；实在判断不了写 3:?'
    );
    return parts.join('\n');
  }

  const qs = (questions || [])
    .map((q) => {
      const opts = (q.options || []).map((o, i) => `  ${'ABCDEF'[i] || i + 1}. ${o}`).join('\n');
      const stem = q.questionMissing || !q.title
        ? '（无印刷题干，问题在音频里，请从原文推断问的是什么）'
        : q.title;
      return `第 ${q.index + 1} 题${q.type ? '（' + q.type + '）' : ''}：${stem}\n${opts}`;
    })
    .join('\n\n');

  return [
    '你是一名英语听力考试答题助手。下面是本页所有听力音频的转写原文（可能有识别误差），以及本页全部题目。',
    '请把每段原文与题目对应起来，再逐题作答。',
    '',
    '【听力原文】',
    globalTranscript || '(空)',
    '',
    '【题目】',
    qs,
    '',
    '输出格式严格如下，每题一行，不要任何解释：',
    '1:A',
    '2:C',
    '多选题写作 2:AB；无法判断写 3:?'
  ].join('\n');
}

/* ---------------- 解析：答案 ---------------- */

export function parseAnswers(text) {
  const out = {};
  if (!text) return out;

  // 兼容 1:A / 1.A / 1、A / 第1题：A / **1:A** / 答案是A 这类写法
  const re = /(?:^|[\s\n·、,，;；*>|）)])(?:第\s*)?(\d{1,3})\s*(?:题)?\s*[:：.、．)]\s*([A-Fa-f?？]{1,6})(?![A-Za-z])/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const n = parseInt(m[1], 10);
    if (!n || n > 300) continue;
    let v = m[2].toUpperCase().replace(/？/g, '?');
    if (v === '?') { out[n] = '?'; continue; }
    v = Array.from(new Set(v.split(''))).join('');
    out[n] = v;
  }

  // 兜底：整段就是 "A" / "答案：A" 这种单题回答
  if (Object.keys(out).length === 0) {
    const single = text.match(/^\s*(?:答案\s*[:：]?\s*)?([A-F])\s*$/m);
    if (single) out[1] = single[1];
  }

  return out;
}

/* ---------------- 解析：编号译文 ---------------- */

function parseNumbered(raw, n) {
  const out = {};
  if (!raw) return out;

  const re = /(?:^|\n)\s*\[?(\d{1,2})\]?\s*[:：.、]\s*([\s\S]*?)(?=\n\s*\[?\d{1,2}\]?\s*[:：.、]|$)/g;
  let m;
  while ((m = re.exec(raw)) !== null) {
    const i = parseInt(m[1], 10);
    if (i < 1 || i > n) continue;
    const body = m[2].replace(/\s+/g, ' ').trim();
    if (body) out[i] = body;
  }
  return out;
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
  try { j = JSON.parse(t); } catch (e) { throw new Error('AI 回包不是 JSON：' + t.slice(0, 200)); }

  const c = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
  if (typeof c !== 'string') throw new Error('AI 回包结构不认识：' + t.slice(0, 200));
  return c;
}

/* ---------------- DeepSeek 网页版（免 key） ---------------- */

function waitTabComplete(tabId, timeoutMs) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const tick = async () => {
      try {
        const tab = await chrome.tabs.get(tabId);
        if (tab.status === 'complete') return resolve();
      } catch (e) { return reject(e); }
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
