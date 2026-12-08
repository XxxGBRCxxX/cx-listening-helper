/* 对话说话人识别与格式化（纯逻辑：不碰 DOM、不碰 chrome、不发请求）
 *
 * 英语听力里对话稿长这样：
 *   W: I'm so glad you could come. M: I really don't know what to do.
 *   Woman: ... Man: ...
 *   女：…… 男：……
 *   Jose: ... Mary: ...          ← 有名字的时候
 *
 * ASR 出来的常常是一整段没有换行，译文也会被模型揉成一坨 ——
 * 这个模块负责把它们切成「一段一个人」，标注成 Woman/Man 或「女/男」；
 * 原文里能看出人物名字的，也可以直接用名字当标注。
 */

/* ---- 第一层：男女类标记 ----
 * 前面必须是非字母（行首 / 空格 / 标点），避免把 "Mr" "Ms" 或单词里的 "man" 误认。
 * 两组：1=前缀字符（行首时为空串），2=说话人。 */
const MARK_G = /(^|[^A-Za-z])((?:speaker\s*[12]|woman|w|man|m|female|male|女|男|女士|男士|甲|乙|说话人\s*[12]))\s*[:：]/gi;

function normWho(raw) {
  const s = String(raw || '').toLowerCase().replace(/\s+/g, '');
  if (!s) return '';
  if (s === 'w' || s === 'woman' || s === 'female' || s === '女' || s === '女士') return 'W';
  if (s === 'm' || s === 'man' || s === 'male' || s === '男' || s === '男士') return 'M';
  if (s === 'speaker1' || s === 's1' || s === '甲' || s === '说话人1') return 'S1';
  if (s === 'speaker2' || s === 's2' || s === '乙' || s === '说话人2') return 'S2';
  return '';
}

/* ---- 第二层：行首「名字：」 ----
 * AI 输出「乔斯：……」「玛丽：……」时用它切。这一层比行内标记更可靠（结构明确），
 * 但只有一行带标签时不动手 —— 那多半是「答案：」这类标题，不是说话人。 */

/* 这些不是名字，是段落标签 */
const NOT_NAME = new Set([
  '注', '注释', '答', '答案', '解析', '原文', '译文', '翻译', '对话', '听力', '问题',
  '题干', '选项', '旁白', '朗读', '男', '女', '甲', '乙', '男士', '女士', '说话人',
  'speaker', 'part', 'section', 'unit', 'note', 'notes', 'answer', 'dialogue', 'text',
  'translation', 'question', 'paragraph', 'letter', 'word', 'words',
  '注意', '例如', '提示', '说明', '备注', '小结', '总结', '参考', '句意', '重点', '补充',
  '原文大意', '听力原文', '参考答案'
]);

/* 行内名字标记：前面必须是非中英文字母（行首 / 标点 / 空格），避免把词里的字当名字 */
const NAME_INLINE_G = /(^|[^A-Za-z\u4e00-\u9fa5])([A-Za-z\u4e00-\u9fa5]{1,10})\s*[:：]/g;

const NAME_LINE_G = /^[ \t]*([^ \t:：。，、；！？!?"'“”‘’()（）\[\]【】]{1,10})[ \t]*[:：][ \t]*(.*)$/gm;

export function isNameLabel(raw) {
  const s = String(raw || '').trim();
  if (!s) return false;
  if (/[0-9０-９]/.test(s)) return false;      // 「Part 2：」这类带数字的不是名字
  if (NOT_NAME.has(s.toLowerCase())) return false;
  return s.length <= 10;
}

/**
 * 按行首「X：」切段。返回 turns；不够可信（带标签的行少于 2 行）时返回 null。
 */
export function splitNamedLines(text) {
  const s = String(text || '').replace(/\r/g, '');
  if (!s.trim()) return null;

  const turns = [];
  let cur = null;
  let labeled = 0;

  for (const line of s.split('\n')) {
    NAME_LINE_G.lastIndex = 0;
    const m = NAME_LINE_G.exec(line);
    const raw = m ? m[1] : '';
    const known = raw ? normWho(raw) : '';
    const named = raw ? isNameLabel(raw) : false;

    if (m && (known || named)) {
      labeled++;
      cur = { who: known || raw, text: m[2].trim() };
      turns.push(cur);
    } else if (cur) {
      const t = line.trim();
      if (t) cur.text = cur.text ? cur.text + ' ' + t : t;
    } else {
      const t = line.trim();
      if (t) turns.push({ who: '', text: t });
    }
  }

  if (labeled < 2) return null;               // 只有一处标签，不当说话人看
  if (!turns.some((t) => t.who)) return null;
  return turns.filter((t) => t.text);
}

/** 文本里有没有说话人标记（男女类，或「名字：」） */
export function hasMarks(text) {
  const s = String(text || '');
  if (!s) return false;
  MARK_G.lastIndex = 0;
  const hit = MARK_G.test(s);
  MARK_G.lastIndex = 0;
  return hit;
}

/** 男女类标记或名字标记，任一种算有标注 */
export function hasLabels(text) {
  const s = String(text || '');
  if (!s) return false;
  if (hasMarks(s)) return true;
  const named = splitNamedLines(s);
  return !!(named && named.some((t) => t.who));
}

/**
 * 切成 [{ who, text }]。who 是 'W'/'M'/'S1'/'S2'，或者一个名字（原样）。
 * 没有任何标记就返回单个 who 为空的 turn —— 调用方据此决定要不要加标注。
 *
 * opts.allowNames=true 时先试「行首名字：」那一层（AI 译文用），
 * 英文 ASR 原文不开这一层，免得把 "Chapter 3：" 之类当说话人。
 */
export function splitTurns(text, opts) {
  const s = String(text || '').replace(/\r/g, '').trim();
  if (!s) return [];

  if (opts && opts.allowNames) {
    const named = splitNamedLines(s);
    if (named && named.length) return named;
  }

  let marks = scanMarks(s);

  // 行首没切开、行内又冒出两个以上「名字：」时，按行内名字切
  if (!marks.length && opts && opts.allowNames) {
    const named = scanNameMarks(s);
    if (named.length >= 2) marks = named;
  }

  if (!marks.length) return [{ who: '', text: s }];
  return buildTurns(s, marks);
}

/** 扫男女类标记 */
function scanMarks(s) {
  const marks = [];
  MARK_G.lastIndex = 0;
  let m;
  while ((m = MARK_G.exec(s)) !== null) {
    // 前缀字符（换行 / 空格 / 句号）不算说话人标记的一部分，
    // 否则上一段的句号会被吃进下一段
    marks.push({ who: normWho(m[2]), start: m.index + m[1].length, end: m.index + m[0].length });
  }
  MARK_G.lastIndex = 0;
  return marks;
}

/** 扫行内名字标记（只收像名字的标签） */
function scanNameMarks(s) {
  const marks = [];
  const seen = new Set();
  NAME_INLINE_G.lastIndex = 0;
  let m;
  while ((m = NAME_INLINE_G.exec(s)) !== null) {
    const label = m[2];
    if (!isNameLabel(label)) continue;
    seen.add(label);
    if (seen.size > 6) { NAME_INLINE_G.lastIndex = 0; return []; }
    marks.push({
      who: normWho(label) || label,
      start: m.index + m[1].length,
      end: m.index + m[0].length
    });
  }
  NAME_INLINE_G.lastIndex = 0;
  return marks;
}

/** marks 摊成 turns */
function buildTurns(s, marks) {
  const out = [];

  // 第一个标记之前的内容（比如「对话二。」这种引导句）单独成段，不挂说话人
  const head = s.slice(0, marks[0].start).trim();
  if (head) out.push({ who: '', text: head });

  marks.forEach((mk, i) => {
    const to = i + 1 < marks.length ? marks[i + 1].start : s.length;
    const body = s.slice(mk.end, to).replace(/\s+/g, ' ').trim();
    if (body) out.push({ who: mk.who, text: body });
  });

  return out;
}

/**
 * 判断像不像对话 —— 用于决定「要不要让 AI 按说话人分段」。
 * 有标记当然是；没有标记时用「疑问句多 + 你我他多」保守地猜。
 * 宁可漏判（当短文翻，不加标注），也不要给一段独白硬安上男女。
 */
export function looksDialogue(text) {
  const s = String(text || '');
  if (!s) return false;
  if (hasLabels(s)) return true;

  const q = (s.match(/[?？]/g) || []).length;
  const p = (s.match(/\b(?:you|your|yours|I|me|my|we|us)\b/gi) || []).length;
  if (q >= 2 && p >= 6 && s.length >= 80 && s.length <= 6000) return true;

  return false;
}

const ZH = { W: '女', M: '男', S1: '甲', S2: '乙' };
const EN = { W: 'Woman', M: 'Man', S1: 'Speaker 1', S2: 'Speaker 2' };

/** who → 显示用标签；认不出来的（名字）原样返回 */
export function labelOf(who, lang) {
  if (!who) return '';
  const map = lang === 'zh' ? ZH : EN;
  return map[who] || String(who);
}

/** 把 turns 拼回文本，带说话人前缀 */
export function render(turns, lang) {
  const zh = lang === 'zh';
  return (turns || [])
    .map((t) => {
      if (!t.who) return t.text;
      return (zh ? labelOf(t.who, 'zh') + '：' : labelOf(t.who, 'en') + ': ') + t.text;
    })
    .join('\n');
}

/**
 * 英文原文整形：有标记就统一成 Woman:/Man: 一行一段；
 * 没标记就原样返回（不做任何猜测，也不认名字标签）。
 */
export function normalize(text) {
  const s = String(text || '').trim();
  if (!s) return '';
  const turns = splitTurns(s);
  if (!turns.some((t) => t.who)) return s;
  return render(turns, 'en');
}

/** 中文译文：有「女：」「男：」或「名字：」就补齐换行，方便一行一段 */
export function tidyZh(text, opts) {
  const s = String(text || '').trim();
  if (!s) return '';
  const allowNames = !(opts && opts.allowNames === false);
  const turns = splitTurns(s, { allowNames });
  if (!turns.some((t) => t.who)) return s;
  return render(turns, 'zh');
}

/** 用户选了「不标注说话人」时：把已有的标签剥掉，只留译文 */
export function stripLabels(text) {
  const s = String(text || '').trim();
  if (!s) return '';
  const turns = splitTurns(s, { allowNames: true });
  if (!turns.some((t) => t.who)) return s;
  return turns.map((t) => t.text).filter(Boolean).join('\n');
}

/* 命名空间出口：ai.js 与 background.js 都用 Dialogue.xxx 的形式调用 */
export const Dialogue = {
  hasMarks, hasLabels, splitTurns, splitNamedLines, isNameLabel,
  looksDialogue, labelOf, render, normalize, tidyZh, stripLabels
};
