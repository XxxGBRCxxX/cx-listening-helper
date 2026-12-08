/* 转写结果清洗 —— 纯逻辑，不依赖任何 chrome.* 或 DOM，方便单测 */

const ARTIFACT_RES = [
  /^\s*[\[\(【（]?\s*(music|音乐|applause|掌声|laughter|笑声|silence|静音)\s*[\]\)】）]?\s*$/i,
  /字幕(由|提供|制作|组|by)/i,
  /(感谢|谢谢)(观看|收看|收听)/,
  /请不吝(点赞|订阅|转发)/,
  /订阅(一下|频道|我的|我们)/,
  /^♪+$/,
  /^[\s♪♫\-–—_*#=.。，,、]+$/,
  /^(www\.|https?:\/\/)/i,
  /\b(www\.[a-z0-9\-]+\.[a-z]{2,}|[a-z0-9\-]+\.(com|cn|net|org))\b/i
];

function isArtifact(line) {
  if (!line) return true;
  for (let i = 0; i < ARTIFACT_RES.length; i++) {
    if (ARTIFACT_RES[i].test(line)) return true;
  }
  return false;
}

/* s 是否由同一段反复构成（ASR 复读幻觉）
 * 要求「连续重复 >= 3 次」，短于 12 字符的周期不算，避免误伤正常内容。 */
function collapseRepeats(s) {
  const n = s.length;
  if (n < 60 || n > 20000) return s;

  const maxLen = Math.floor(n / 2);
  for (let len = 12; len <= maxLen; len++) {
    const seg = s.slice(0, len);
    if (!seg.trim()) continue;

    let count = 1;
    let i = len;
    while (i + len <= n && s[i] === seg[0] && s.slice(i, i + len) === seg) {
      count++;
      i += len;
    }
    if (count >= 3) return seg.trim();
  }
  return s;
}

/**
 * 清洗一段 ASR 输出。
 * @param {string} text
 * @returns {string}
 */
export function cleanTranscript(text) {
  if (!text) return '';

  const lines = String(text)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((s) => s.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean);

  const kept = [];
  const seen = Object.create(null);

  for (const line of lines) {
    if (isArtifact(line)) continue;

    // 相邻重复
    if (kept.length && kept[kept.length - 1] === line) continue;

    // 同一行反复出现 3 次以上 —— 判为幻觉，只留前两次
    seen[line] = (seen[line] || 0) + 1;
    if (seen[line] > 2) continue;

    kept.push(line);
  }

  let out = kept.join('\n');
  out = collapseRepeats(out);
  out = out.replace(/\n{3,}/g, '\n\n').trim();

  return out;
}

/* 把整段压成一行，用于列表展示 */
export function oneLine(text, max) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  const m = max || 120;
  return s.length > m ? s.slice(0, m) + '…' : s;
}

/* 粗略判断是不是中文（用于翻译结果校验） */
export function looksChinese(text) {
  const s = String(text || '');
  if (!s) return false;
  const cjk = (s.match(/[\u4e00-\u9fa5]/g) || []).length;
  return cjk >= Math.max(2, s.length * 0.15);
}
