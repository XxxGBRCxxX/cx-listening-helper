/* 后台：音频嗅探汇总 + 抓音频 + ASR + AI + 状态广播
 * 放在这里做的原因：service worker 有 host_permissions，不受页面 CSP / CORS 限制；
 * content script 里直接 fetch 外部 API 会被学习通页面的 CSP 拦掉。
 */
import { Asr } from './lib/asr.js';
import { Ai, parseAnswers } from './lib/ai.js';
import { Dialogue } from './lib/dialogue.js';
import { buildExportText } from './lib/report.js';
import { cleanTranscript } from './lib/text.js';

/* ============================================================
 * 0. 状态机（每个 tab 一份，popup / 面板都读它）
 * ============================================================ */

const STATE = new Map(); // tabId -> state

function newState() {
  return {
    phase: 0,            // 0 空闲 1 采集 2 转写 3 作答 4 完成 5 出错 6 取消
    text: '',
    kind: '',
    pct: 0,
    running: false,
    counts: { audios: 0, questions: 0, transcribed: 0, answered: 0 },
    result: null,
    updatedAt: Date.now()
  };
}

function getState(tabId) {
  if (!STATE.has(tabId)) STATE.set(tabId, newState());
  return STATE.get(tabId);
}

function patchState(tabId, patch) {
  if (tabId == null || tabId < 0) return;
  const s = getState(tabId);

  // 先合并再整体赋值：直接 Object.assign(s, patch) 会用局部 counts 覆盖掉
  // 之前的 audios / questions / answered，界面上就会莫名其妙变 0。
  const mergedCounts = patch.counts
    ? Object.assign({}, s.counts, patch.counts)
    : s.counts;

  Object.assign(s, patch, { updatedAt: Date.now() });
  s.counts = mergedCounts;

  // 推给页面面板
  chrome.tabs.sendMessage(tabId, { type: 'CXH_STATE', state: s }).catch(() => {});
  // 推给 popup / app（没有监听者会 reject，吞掉）
  chrome.runtime.sendMessage({ type: 'CXH_STATE', tabId, state: s }).catch(() => {});
}

function setPhase(tabId, phase, text, pct, kind) {
  patchState(tabId, {
    phase,
    text: text == null ? getState(tabId).text : text,
    pct: pct == null ? getState(tabId).pct : pct,
    kind: kind || ''
  });
}

/* ============================================================
 * 1. 网络层嗅探
 * ============================================================ */

const tabAudio = new Map(); // tabId -> Map(url -> ts)
const AUDIO_RE = /\.(mp3|m4a|wav|aac|ogg|oga|opus|flac|amr)(\?|#|$)/i;
const IMG_RE = /\.(png|jpe?g|gif|webp|bmp|css|js|mjs|woff2?|ttf|svg|ico|map)(\?|#|$)/i;

function shortName(u) {
  try {
    const p = new URL(u).pathname;
    return decodeURIComponent(p.split('/').pop() || p).slice(0, 60);
  } catch (e) {
    return String(u).slice(0, 60);
  }
}

function remember(tabId, url) {
  if (tabId == null || tabId < 0 || !url) return;
  if (!/^https?:/i.test(url)) return;
  if (IMG_RE.test(url)) return;
  let m = tabAudio.get(tabId);
  if (!m) { m = new Map(); tabAudio.set(tabId, m); }
  if (m.has(url)) return;
  m.set(url, Date.now());

  const s = getState(tabId);
  if (!s.running) {
    patchState(tabId, { counts: { audios: m.size } });
  }
}

chrome.webRequest.onBeforeRequest.addListener(
  (d) => {
    if (d.tabId == null || d.tabId < 0) return;
    if (d.type === 'media' || AUDIO_RE.test(d.url)) remember(d.tabId, d.url);
  },
  { urls: ['<all_urls>'] }
);

chrome.tabs.onRemoved.addListener((id) => { tabAudio.delete(id); STATE.delete(id); });
chrome.tabs.onUpdated.addListener((id, info) => {
  if (info.status === 'loading') {
    tabAudio.delete(id);
    STATE.set(id, newState());
  }
});

/* ============================================================
 * 2. 抓音频字节
 * ============================================================ */

async function fetchAudio(url) {
  if (!/^https?:/i.test(url)) {
    throw new Error('这个地址不能直接取（' + String(url).slice(0, 40) + '）');
  }
  const r = await fetch(url, { credentials: 'include', cache: 'force-cache' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const buf = await r.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const mime = (r.headers.get('content-type') || '').split(';')[0].trim() || guessMime(url);

  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return { b64: btoa(bin), mime, size: bytes.length, url };
}

function guessMime(url) {
  const m = String(url).match(/\.(mp3|m4a|wav|aac|ogg|oga|opus|flac|amr|webm)(\?|#|$)/i);
  const map = {
    mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', aac: 'audio/aac',
    ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/opus', flac: 'audio/flac',
    amr: 'audio/amr', webm: 'audio/webm'
  };
  return map[m ? m[1].toLowerCase() : ''] || 'audio/mpeg';
}

/* 超星音频 iframe 里放的是 objectid，真实地址要问一嘴：
 *   GET https://mooc1.chaoxing.com/ananas/status/<objectid>
 *   → { status:"success", http:"https://s2.cldisk.com/.../audio.mp3?at_=…&ak_=…&ad_=…", filename, duration }
 */
const ananasCache = new Map();

async function resolveAnanas(objectid) {
  const oid = String(objectid || '').trim();
  if (!/^[0-9a-zA-Z]{12,64}$/.test(oid)) {
    throw new Error('objectid 格式不对：' + oid.slice(0, 24));
  }
  if (ananasCache.has(oid)) return ananasCache.get(oid);

  const r = await fetch('https://mooc1.chaoxing.com/ananas/status/' + encodeURIComponent(oid), {
    credentials: 'include',
    headers: { 'X-Requested-With': 'XMLHttpRequest' }
  });
  if (!r.ok) throw new Error('ananas HTTP ' + r.status);

  let j = null;
  try { j = await r.json(); } catch (e) {
    throw new Error('ananas 回包不是 JSON');
  }

  if (!j || !j.http) {
    throw new Error('ananas 没给 http 字段（status=' + (j && j.status) + '）');
  }

  let url = String(j.http);
  if (url.startsWith('//')) url = 'https:' + url;

  const out = { url, name: j.filename || '', duration: j.duration || 0 };
  ananasCache.set(oid, out);
  return out;
}

/* ============================================================
 * 3. 转写缓存（同一音频不重复花钱）
 * ============================================================ */

const CACHE_KEY = 'cxhCache';
const CACHE_MAX = 300;
let cacheMem = null;
let cacheDirty = false;
let cacheTimer = null;

function hashUrl(u) {
  let h = 5381;
  const s = String(u);
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return 'h' + (h >>> 0).toString(36);
}

async function loadCache() {
  if (cacheMem) return cacheMem;
  const o = await chrome.storage.local.get(CACHE_KEY);
  cacheMem = o[CACHE_KEY] || {};
  return cacheMem;
}

function flushCache() {
  if (!cacheMem || !cacheDirty) return;
  cacheDirty = false;
  const keys = Object.keys(cacheMem);
  if (keys.length > CACHE_MAX) {
    keys.sort((a, b) => (cacheMem[a].s || 0) - (cacheMem[b].s || 0));
    keys.slice(0, keys.length - CACHE_MAX).forEach((k) => delete cacheMem[k]);
  }
  chrome.storage.local.set({ [CACHE_KEY]: cacheMem }).catch(() => {});
}

function scheduleFlush() {
  cacheDirty = true;
  clearTimeout(cacheTimer);
  cacheTimer = setTimeout(flushCache, 1500);
}

/* ============================================================
 * 4. 取消
 * ============================================================ */

const cancelled = new Set();
const running = new Set();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function isCancelled(tabId) { return cancelled.has(tabId); }

function abortIfCancelled(tabId) {
  if (cancelled.has(tabId)) throw new Error('__CXH_CANCELLED__');
}

/* ============================================================
 * 5. 主任务
 * ============================================================ */

async function runJob(tabId, payload) {
  if (running.has(tabId)) return;
  running.add(tabId);
  cancelled.delete(tabId);

  const { questions, pairs, audioUrls, paired, cfg } = payload;

  try {
    /* --- 5.1 音频序列（条目是 {url,name,objectid}，超星的音频 iframe 只有 objectid） --- */
    const normAudio = (a) => {
      if (!a) return null;
      if (typeof a === 'string') return { url: a, name: '', objectid: '' };
      return { url: a.url || '', name: a.name || '', objectid: a.objectid || '' };
    };

    const items = [];
    const addItem = (qIndex, a) => {
      const na = normAudio(a);
      if (!na) return;
      if (!na.url && !na.objectid) return;
      if (na.url && !/^https?:/i.test(na.url)) return;
      items.push({ qIndex, url: na.url, name: na.name, objectid: na.objectid });
    };

    if (paired) {
      pairs.forEach((p) => (p.audios || []).forEach((a) => addItem(p.index, a)));
    }
    (audioUrls || []).forEach((u) => addItem(null, u));

    // 只有 objectid 的先解析成真实地址（超星 /ananas/status/<objectid>）
    for (const it of items) {
      if (it.url || !it.objectid) continue;
      try {
        const r = await resolveAnanas(it.objectid);
        it.url = r.url;
        if (!it.name) it.name = r.name || '';
      } catch (e) {
        it.resolveError = e.message;
      }
    }

    const uniq = [];
    const seen = new Set();
    for (const it of items) {
      if (!it.url) continue;
      if (seen.has(it.url)) continue;
      seen.add(it.url);
      uniq.push(it);
    }

    /* 按页面 DOM 顺序重排：大题头部的短文在最上面，各小题依次在后。
     * 不排的话 items 是先「逐题音频」再「整页音频」，短文会被顶到最后，
     * 看着像「短文顶替了最后一题」。 */
    const pageOrder = new Map();
    (audioUrls || []).forEach((u, i) => {
      const s = u && u.url ? u.url : u;
      if (s && !pageOrder.has(s)) pageOrder.set(s, i);
    });
    if (pageOrder.size) {
      uniq.sort((a, b) => {
        const ia = pageOrder.has(a.url) ? pageOrder.get(a.url) : 1e9;
        const ib = pageOrder.has(b.url) ? pageOrder.get(b.url) : 1e9;
        return ia - ib;
      });
    }

    if (!uniq.length) {
      const bad = items.find((x) => x.resolveError);
      throw new Error(
        bad
          ? '音频地址解析失败：' + bad.resolveError
          : '没有可转写的音频地址。先手动点一次播放，再点「开始识别」。'
      );
    }

    patchState(tabId, {
      running: true, phase: 1, kind: '',
      counts: {
        audios: uniq.length,
        questions: questions.length,
        transcribed: 0,
        answered: 0
      },
      result: null
    });

    /* --- 5.2 逐个 ASR（带缓存 + 重试） --- */
    const cache = await loadCache();
    const textByUrl = new Map();
    /* 内容级缓存命中计数：同一个音频换了 URL 也会命中，且**不出网不计费**。
     * 只在结束时如实报一次，不许把"命中"说成"识别成功"以外的意思。 */
    let asrCached = 0;

    for (let i = 0; i < uniq.length; i++) {
      abortIfCancelled(tabId);
      const it = uniq[i];
      const name = it.name || shortName(it.url);
      const key = hashUrl(it.url);

      if (cache[key] && cache[key].t) {
        textByUrl.set(it.url, cache[key].t);
        setPhase(tabId, 2, `转写 ${i + 1}/${uniq.length}：${name}（缓存命中）`,
          Math.round(((i + 1) / uniq.length) * 60), 'ok');
        patchState(tabId, { counts: { transcribed: i + 1 } });
        continue;
      }

      setPhase(tabId, 2, `转写 ${i + 1}/${uniq.length}：${name}（下载中…）`,
        Math.round((i / uniq.length) * 60));

      let text = '';
      try {
        const audio = await fetchAudio(it.url);
        abortIfCancelled(tabId);
        setPhase(tabId, 2, `转写 ${i + 1}/${uniq.length}：${name}（${(audio.size / 1024).toFixed(0)} KB，识别中…）`,
          Math.round((i / uniq.length) * 60));

        const tr = await withRetry(
          () => Asr.transcribeWithMeta({ b64: audio.b64, mime: audio.mime, name }, cfg),
          (e) => /429|too many|rate/i.test(e.message),
          3
        );
        text = cleanTranscript(tr.text || '');
        if (tr.cached) asrCached += 1;
        // 带说话人标记的对话稿统一成 Woman:/Man: 一行一段；没有标记就原样不动
        // （不做任何猜测 —— 猜错了会给独白硬安男女）
        text = Dialogue.normalize(text);
        if (text) {
          cache[key] = { t: text.slice(0, 5000), s: Date.now() };
          scheduleFlush();
        }
        setPhase(tabId, 2,
          `转写 ${i + 1}/${uniq.length} 完成（${text.length} 字${tr.cached ? '，缓存命中未计费' : ''}）`,
          Math.round(((i + 1) / uniq.length) * 60), 'ok');
      } catch (e) {
        if (e.message === '__CXH_CANCELLED__') throw e;
        setPhase(tabId, 2, `转写 ${i + 1}/${uniq.length} 失败：${e.message}`,
          Math.round(((i + 1) / uniq.length) * 60), 'err');
      }

      textByUrl.set(it.url, text);
      patchState(tabId, { counts: { transcribed: i + 1 } });
      await sleep(120);
    }

    /* --- 5.3 组装 --- */
    // 翻译结果容器：必须在这里就声明，5.4b 才填；顺序颠倒会踩 TDZ（Cannot access before initialization）
    const zhByUrl = new Map();

    const globalTranscript = uniq
      .map((it, i) => {
        const q = pairs.find((p) => (p.audios || []).some(function (a) {
          return (a && a.url ? a.url : a) === it.url;
        }));
        const tag = q ? `（第 ${q.index + 1} 题）` : '（公共材料，所有题共用）';
        return `【音频 ${i + 1}：${it.name || shortName(it.url)}${tag}】\n${textByUrl.get(it.url) || '(无内容)'}`;
      })
      .join('\n\n');


    const blocks = pairs.map((p) => {
      const audios = (p.audios || []).map(normAudio).filter((a) => a && a.url);
      const tr = audios.map((a) => textByUrl.get(a.url) || '').filter(Boolean).join('\n');
      const zh = audios.map((a) => zhByUrl.get(a.url) || '').filter(Boolean).join('\n');
      const q = questions.find((x) => x.index === p.index) || {};
      return {
        index: p.index,
        type: q.type || '',
        title: q.title || '',
        questionMissing: !!q.questionMissing,
        options: q.options || [],
        audioUrls: audios.map((a) => a.url),
        audioNames: audios.map((a) => a.name || shortName(a.url)),
        transcript: tr,
        zh: zh
      };
    });

    /* 不属于任何题的音频（最典型的是「Questions 27 to 30 are based on the passage…」那段短文）
     * 必须单独拎出来当公共材料 —— 否则模型只拿到几个问句 + 选项，等于没有材料 */
    const pairedUrlSet = new Set();
    pairs.forEach((pr) => (pr.audios || []).forEach((a) => {
      const u = a && a.url ? a.url : a;
      if (u) pairedUrlSet.add(u);
    }));
    const commonTranscript = uniq
      .filter((it) => !pairedUrlSet.has(it.url))
      .map((it) => textByUrl.get(it.url) || '')
      .filter(Boolean)
      .join('\n');

    const anyTranscript = blocks.some((b) => b.transcript) ||
      uniq.some((it) => textByUrl.get(it.url));

    // 0 道题就绝不调 AI —— 否则模型会对着空题目列表凭空编一堆答案出来
    if (!blocks.length) {
      throw new Error(
        '没提取到题目（选项组 0 个）。在考试页按 F12 跑 __CXH_DEBUG.diagnose() 看 optionGroups 与 strategy。'
      );
    }

    if (!anyTranscript && cfg.asrProvider !== 'off') {
      throw new Error('全部音频都没转出文字。检查 ASR key / 通道设置；或把 ASR 设为「关闭」后手动贴原文。');
    }

    /* --- 5.4 AI --- */
    abortIfCancelled(tabId);
    setPhase(tabId, 3, '请求 AI 作答…', 70);

    let answers = {};
    let raw = '';
    let rawFirst = '';
    let aiError = '';
    try {
      const res = await Ai.answer({ blocks, globalTranscript, commonTranscript, questions }, cfg);
      answers = res.answers;
      raw = res.raw;
      rawFirst = res.raw || '';

      // 有题没答出来就补问一次
      // —— 注意：一题都没答出来（missing 等于全部）时以前直接跳过了，那是 bug；
      //    这种情况改用「严格格式」整轮重试，只输出 `1:A` 一行一题。
      const need = blocks.map((b) => b.index + 1).filter((n) => !answers[n]);
      if (need.length) {
        const all = need.length === blocks.length;
        const subset = all ? blocks : blocks.filter((b) => need.indexOf(b.index + 1) >= 0);

        setPhase(
          tabId, 3,
          all ? `一题都没解出来，改用严格格式重试…` : `补答 ${need.length} 题…`,
          all ? 78 : 82
        );

        try {
          const retry = await Ai.answer(
            { blocks: subset, globalTranscript, commonTranscript, questions },
            cfg,
            { strict: true }
          );

          // 补答是按 subset 的 1..k 编号回话的，要映射回原始题号
          const idxOf = subset.map((b) => b.index + 1);
          Object.keys(retry.answers).forEach((k) => {
            const pos = parseInt(k, 10);
            if (!pos) return;
            const orig = all ? pos : idxOf[pos - 1];
            if (orig && retry.answers[k]) answers[orig] = retry.answers[k];
          });

          raw += '\n\n--- 补答（严格格式） ---\n' + (retry.raw || '');
        } catch (e2) { /* 补答失败不影响已有答案 */ }
      }
    } catch (e) {
      aiError = e.message || String(e);
      setPhase(tabId, 3, 'AI 作答失败：' + e.message + '（原文已拿到，可手动判断）', 85, 'err');
    }

    if (!aiError && blocks.length && !blocks.some((b) => answers[b.index + 1])) {
      // 用首轮原文取摘要；raw 里拼过「--- 补答 ---」分隔符，直接截会截到分隔符本身
      const peek = String(rawFirst || raw || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      aiError = peek
        ? 'AI 回了内容但没认出答案格式，它开头说的是：「' + peek + '」'
        : 'AI 返回了空内容（额度用完 / 网页版没登录 / 模型名不对 / 被 max_tokens 截断）';
    }

    /* --- 5.4 先把答案交出去：用户不该为了等翻译而看不到答案 --- */
    const stamp = Date.now();

    const buildResult = (withZh) => {
      const globalZh = withZh && zhByUrl.size
        ? uniq
          .map((it, i) => `【音频 ${i + 1}：${it.name || shortName(it.url)}】\n${zhByUrl.get(it.url) || '(未翻译)'}`)
          .join('\n\n')
        : '';

      blocks.forEach((b) => {
        b.zh = withZh
          ? (b.audioUrls || []).map((u) => zhByUrl.get(u) || '').filter(Boolean).join('\n')
          : '';
      });

      const pairs = blocks.map((b) => ({
        index: b.index,
        title: b.title,
        type: b.type,
        options: b.options,
        questionMissing: b.questionMissing,
        audioUrls: b.audioUrls || [],
        transcript: b.transcript,
        zh: b.zh,
        answer: answers[b.index + 1] || ''
      }));

      return {
        pairs,
        globalTranscript,
        commonTranscript,
        globalZh,
        raw,
        audios: uniq.map((it) => ({
          url: it.url,
          name: it.name || shortName(it.url),
          text: textByUrl.get(it.url) || '',
          zh: withZh ? (zhByUrl.get(it.url) || '') : ''
        })),
        translated: withZh && zhByUrl.size > 0,
        asrCached,
        aiError,
        finishedAt: stamp
      };
    };

    const cachedNote = () => (asrCached ? `（其中 ${asrCached} 段音频命中转写缓存，未重复计费）` : '');

    // 第一版：只有答案，没有任何译文 —— 面板立刻能看
    const answeredCount = blocks.filter((b) => answers[b.index + 1]).length;
    patchState(tabId, {
      phase: cfg.translate ? 3 : 4,
      running: !!cfg.translate,
      pct: cfg.translate ? 88 : 100,
      kind: aiError ? 'err' : 'ok',
      text: cfg.translate
        ? `答案已出：${answeredCount} 题，正在翻译…` + cachedNote()
        : `完成：${blocks.length} 题，答出 ${answeredCount} 题` + cachedNote(),
      counts: { questions: blocks.length, answered: answeredCount },
      result: buildResult(false)
    });

    /* --- 5.4b 翻译（可选）：答案已经给过了，翻译是后加的，挂了也不影响作答 --- */
    if (cfg.translate) {
      const need = uniq
        .map((it, i) => ({ id: i + 1, url: it.url, text: textByUrl.get(it.url) || '' }))
        .filter((x) => x.text);

      if (need.length) {
        try {
          const zh = await Ai.translate(need.map((x) => ({ id: x.id, text: x.text })), cfg);
          need.forEach((x) => { if (zh[x.id]) zhByUrl.set(x.url, zh[x.id]); });
        } catch (e) {
          setPhase(tabId, 3, '翻译失败：' + e.message + '（答案和原文照常可用）', 92, 'err');
        }
      }
    }

    /* --- 5.5 回传最终版（带译文，如果有） --- */
    const result = buildResult(true);
    patchState(tabId, {
      phase: 4, running: false, pct: 100, kind: 'ok',
      text: `完成：${result.pairs.length} 题，答出 ${result.pairs.filter((x) => x.answer).length} 题`
        + (result.translated ? `，已译 ${zhByUrl.size} 段` : ''),
      counts: { questions: result.pairs.length, answered: result.pairs.filter((x) => x.answer).length },
      result
    });

    saveHistory(result);
  } catch (e) {
    if (e.message === '__CXH_CANCELLED__') {
      patchState(tabId, { phase: 6, running: false, kind: '', text: '已取消' });
    } else {
      patchState(tabId, { phase: 5, running: false, kind: 'err', text: e.message });
    }
  } finally {
    running.delete(tabId);
    cancelled.delete(tabId);
  }
}

/* 纯原文作答（ASR 关闭 / 自己贴原文时用） */
async function answerOnly(tabId, { transcript, questions, cfg }) {
  try {
    patchState(tabId, { running: true, phase: 3, kind: '', pct: 50, text: '请求 AI 作答…' });
    const res = await Ai.answer({ blocks: [], globalTranscript: transcript, questions }, cfg);
    const pairs = questions.map((q) => ({
      index: q.index,
      title: q.title,
      type: q.type,
      options: q.options,
      questionMissing: q.questionMissing,
      transcript: '',
      answer: res.answers[q.index + 1] || ''
    }));
    const result = {
      pairs,
      globalTranscript: transcript,
      raw: res.raw,
      audios: [],
      finishedAt: Date.now()
    };
    patchState(tabId, {
      phase: 4, running: false, pct: 100, kind: 'ok',
      text: `完成：${pairs.length} 题，答出 ${pairs.filter((p) => p.answer).length} 题`,
      counts: { questions: pairs.length, answered: pairs.filter((p) => p.answer).length },
      result
    });
    saveHistory(result);
  } catch (e) {
    patchState(tabId, { phase: 5, running: false, kind: 'err', text: 'AI 失败：' + e.message });
  }
}

async function withRetry(fn, shouldRetry, times) {
  let last;
  for (let i = 0; i < times; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if (!shouldRetry(e) || i === times - 1) throw e;
      await sleep(800 * Math.pow(2, i));
    }
  }
  throw last;
}

/* ============================================================
 * 6. 历史
 * ============================================================ */

const HISTORY_KEY = 'cxhHistory';
const HISTORY_MAX = 30;

async function saveHistory(result) {
  try {
    const o = await chrome.storage.local.get(HISTORY_KEY);
    const list = o[HISTORY_KEY] || [];
    list.unshift({
      ts: result.finishedAt || Date.now(),
      count: result.pairs.length,
      answered: result.pairs.filter((p) => p.answer).length,
      answers: result.pairs.map((p) => ({ i: p.index + 1, a: p.answer || '' })),
      snippet: (result.globalTranscript || '').slice(0, 600)
    });
    await chrome.storage.local.set({ [HISTORY_KEY]: list.slice(0, HISTORY_MAX) });
  } catch (e) {}
}

/* ============================================================
 * 7. 自测
 * ============================================================ */

function makeSilentWav(seconds, rate) {
  seconds = seconds || 1;
  rate = rate || 16000;
  const n = Math.floor(seconds * rate);
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, n * 2, true);
  return new Uint8Array(buf);
}

function toB64(bytes) {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

async function testAsr(cfg) {
  const t0 = Date.now();
  const bytes = makeSilentWav(1, 16000);
  const text = await Asr.transcribe(
    { b64: toB64(bytes), mime: 'audio/wav', name: 'silence' },
    cfg
  );
  return { ok: true, ms: Date.now() - t0, text: text || '(静音，返回空字符串 = 通道正常)' };
}

async function testAi(cfg) {
  const t0 = Date.now();
  const res = await Ai.answer(
    { blocks: [], globalTranscript: '测试', questions: [{ index: 0, title: '只回复 OK 两个字母', options: [] }] },
    cfg
  );
  return { ok: true, ms: Date.now() - t0, text: (res.raw || '').slice(0, 200) };
}

/* 事后补翻译：结果里已经有原文时，单独跑一遍翻译再更新状态 */
async function translateResult(tabId, cfgIn) {
  const s = getState(tabId);
  if (!s || !s.result) throw new Error('还没有结果，先跑一次识别');
  if (!s.result.audios || !s.result.audios.length) throw new Error('没有可翻译的音频');

  const stored = await chrome.storage.local.get(null);
  const cfg = Object.assign({}, stored, cfgIn || {});

  const need = s.result.audios
    .map((a, i) => ({ id: i + 1, text: a.text || '' }))
    .filter((x) => x.text);
  if (!need.length) throw new Error('没有可翻译的原文');

  progress(tabId, '翻译成中文…');
  const zh = await Ai.translate(need, cfg);

  const byIdx = {};
  need.forEach((x) => { if (zh[x.id]) byIdx[x.id] = zh[x.id]; });
  if (!Object.keys(byIdx).length) throw new Error('翻译没有返回内容');

  const audios = s.result.audios.map((a, i) =>
    Object.assign({}, a, { zh: byIdx[i + 1] || a.zh || '' })
  );
  const urlZh = {};
  audios.forEach((a) => { if (a.url) urlZh[a.url] = a.zh || ''; });

  const pairs = (s.result.pairs || []).map((p) => Object.assign({}, p, {
    zh: (p.audioUrls || []).map((u) => urlZh[u] || '').filter(Boolean).join('\n')
  }));

  const globalZh = (s.result.globalTranscript || '')
    ? audios.map((a, i) => `【音频 ${i + 1}：${a.name || shortName(a.url)}】\n${a.zh || '(未翻译)'}`).join('\n\n')
    : '';

  const result = Object.assign({}, s.result, {
    audios,
    pairs,
    globalZh,
    translated: true
  });

  patchState(tabId, {
    result,
    kind: 'ok',
    text: '翻译完成'
  });

  return { ok: true, translated: Object.keys(byIdx).length, total: need.length };
}

/* ============================================================
 * 8. 导出文本 / 下载音频
 * ============================================================ */

const ILLEGAL = /[<>:"\\|?*\x00-\x1f]/g;

function sanitizePath(p) {
  return String(p || '')
    .split('/')
    .map((s) => s.replace(ILLEGAL, '_').replace(/^\.+$/, '_').trim())
    .filter(Boolean)
    .join('/');
}

function safeName(s, max) {
  return String(s || '')
    .replace(ILLEGAL, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max || 48) || 'unnamed';
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return (
    d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' +
    p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds())
  );
}


async function exportText(tabId, kind) {
  const s = getState(tabId);
  if (!s || !s.result) throw new Error('还没有结果，先跑一次识别');

  let tab = null;
  try { tab = await chrome.tabs.get(tabId); } catch (e) {}

  const meta = {
    title: tab ? String(tab.title || '').replace(/^\(\d+\)\s*/, '') : '',
    url: tab ? tab.url : ''
  };

  const text = buildExportText(s.result, meta, kind, chrome.runtime.getManifest().version);
  const cfg = await chrome.storage.local.get({ downloadFolder: '学习通听力' });
  const folder = sanitizePath(cfg.downloadFolder || '学习通听力');

  const base = safeName(meta.title || '学习通', 40);
  const suffix = kind === 'answers' ? '答案' : '原文';
  const filename = folder + '/' + base + '_' + suffix + '_' + stamp() + '.txt';

  const blob = new Blob(['\ufeff' + text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const id = await chrome.downloads.download({
      url,
      filename,
      saveAs: false,
      conflictAction: 'uniquify'
    });
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return { ok: true, id, filename, bytes: blob.size };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw new Error('下载失败：' + e.message);
  }
}

async function downloadAudios(tabId, audios) {
  let list = audios;
  if (!list || !list.length) {
    const s = getState(tabId);
    list = (s && s.result && s.result.audios) || [];
  }
  if (!list.length) throw new Error('没有可下载的音频，先跑一次识别');

  const cfg = await chrome.storage.local.get({ downloadFolder: '学习通听力' });
  const folder = sanitizePath(cfg.downloadFolder || '学习通听力');

  let tab = null;
  try { tab = await chrome.tabs.get(tabId); } catch (e) {}
  const base = safeName(tab ? tab.title || '' : '学习通', 36).replace(/^\d+\s*/, '');
  const sub = folder + '/' + base + '_' + stamp();

  const ok = [], fail = [];

  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    const name = safeName(a.name || ('audio-' + (i + 1)), 64);
    if (!/^https?:/i.test(a.url || '')) {
      fail.push({ url: a.url, error: '不是 http 地址（blob 地址无法直接下载）' });
      continue;
    }
    try {
      await chrome.downloads.download({
        url: a.url,
        filename: sub + '/' + name,
        saveAs: false,
        conflictAction: 'uniquify'
      });
      ok.push(name);
    } catch (e) {
      fail.push({ url: a.url, error: e.message });
    }
    await sleep(280);
  }

  return { ok: true, saved: ok.length, failed: fail.length, folder: sub, failures: fail };
}

/* ============================================================
 * 9. 消息路由
 * ============================================================ */

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const tabId = sender.tab && sender.tab.id;

  switch (msg && msg.type) {
    case 'CXH_TAB_AUDIO': {
      const m = tabAudio.get(tabId);
      reply({ urls: m ? [...m.keys()] : [] });
      return;
    }

    case 'CXH_GET_STATE': {
      const id = msg.tabId != null ? msg.tabId : tabId;
      reply({ ok: true, state: getState(id), tabId: id });
      return;
    }

    case 'CXH_RUN': {
      if (tabId == null) { reply({ ok: false, error: '没有 tab id' }); return; }
      runJob(tabId, msg.payload);
      reply({ ok: true });
      return;
    }

    case 'CXH_ANSWER_ONLY': {
      if (tabId == null) { reply({ ok: false, error: '没有 tab id' }); return; }
      answerOnly(tabId, msg.payload);
      reply({ ok: true });
      return;
    }

    case 'CXH_CANCEL': {
      const id = msg.tabId != null ? msg.tabId : tabId;
      cancelled.add(id);
      reply({ ok: true });
      return;
    }

    case 'CXH_TRANSLATE': {
      const id = msg.tabId != null ? msg.tabId : tabId;
      translateResult(id, msg.cfg)
        .then((r) => reply(r))
        .catch((e) => reply({ ok: false, error: e.message }));
      return true;
    }

    case 'CXH_TEST_ASR': {
      testAsr(msg.cfg || {})
        .then((r) => reply(r))
        .catch((e) => reply({ ok: false, error: e.message }));
      return true;
    }

    case 'CXH_TEST_AI': {
      testAi(msg.cfg || {})
        .then((r) => reply(r))
        .catch((e) => reply({ ok: false, error: e.message }));
      return true;
    }

    case 'CXH_OPEN_APP': {
      chrome.tabs.create({ url: chrome.runtime.getURL('app.html') });
      reply({ ok: true });
      return;
    }

    case 'CXH_CLEAR_CACHE': {
      cacheMem = {};
      cacheDirty = false;
      chrome.storage.local.set({ [CACHE_KEY]: {} });
      reply({ ok: true });
      return;
    }

    case 'CXH_EXPORT_TEXT': {
      const id = msg.tabId != null ? msg.tabId : tabId;
      exportText(id, msg.kind || 'transcript')
        .then((r) => reply(r))
        .catch((e) => reply({ ok: false, error: e.message }));
      return true;
    }

    case 'CXH_DOWNLOAD_AUDIO': {
      const id = msg.tabId != null ? msg.tabId : tabId;
      downloadAudios(id, msg.audios)
        .then((r) => reply(r))
        .catch((e) => reply({ ok: false, error: e.message }));
      return true;
    }
  }
});

/* 工具栏图标：有 popup 时 onClicked 不触发，这里只兜底 */
chrome.action.onClicked.addListener((tab) => {
  if (!tab.id) return;
  chrome.tabs.sendMessage(tab.id, { type: 'CXH_TOGGLE' }).catch(() => {});
});

chrome.runtime.onInstalled.addListener((d) => {
  if (d.reason === 'install') chrome.runtime.openOptionsPage();
});
