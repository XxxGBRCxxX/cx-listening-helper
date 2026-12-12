/* 转写缓存：同一段音频、同一套识别参数，只花一次钱
 *
 * 为什么要缓存：
 *   一集听力 30 分钟，按 60 秒切片就是 30 段；一次"重跑"（改 AI 提示词、
 *   补导出、手滑点了两遍）会把同样的 30 段再送一遍，钱和配额都白花。
 *   缓存按「音频内容 + 识别通道 + 模型 + 语言」做键，命中就直接拿文字。
 *
 * 键怎么算：
 *   音频以 base64 进来（几十 KB～几 MB）。对整串跑 FNV-1a 32 位，并把
 *   字符串长度一起放进键里 —— 长度不同就一定不同，长度相同再靠哈希区分。
 *   不追求密码学强度：这是"自己本机的缓存"，不是防篡改。
 *
 * 存哪：
 *   chrome.storage.local 的一个键 `asrCacheV1`，形如
 *     { "<key>": { text, at, hits } }
 *   上限 MAX 条，按 at 淘汰最旧的。命中时 hits+1、at 前移（用最近的算"新"）。
 *
 * 费用：
 *   cache 只省"重复的花费"，第一次拿不到缓存仍然要花钱 —— 界面必须如实说
 *   "缓存命中 12/30 段"，没说就是没命中，不许把"缓存"当"免费"宣传。
 */

export const CACHE_KEY = 'asrCacheV1';
export const MAX_ENTRIES = 300;

/* FNV-1a 32 位，逐字符 —— 对 base64（纯 ASCII）足够，也比先解码再算便宜 */
export function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/* 键 = 通道|模型|语言|字节数(base64 长度)|哈希
 * 通道关掉（off）时不该进缓存，调用方先判断。 */
export function keyOf(b64, cfg = {}) {
  const s = String(b64 || '');
  const provider = String(cfg.asrProvider || 'openai');
  const model = String(cfg.asrModel || (provider === 'dashscope' ? 'qwen3-asr-flash' : 'whisper-1'));
  const lang = String(cfg.asrLang || '');
  return [provider, model, lang, s.length, fnv1a(s)].join('|');
}

function storage() {
  return typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local
    ? chrome.storage.local
    : null;
}

async function readAll() {
  const st = storage();
  if (!st) return {};
  const got = await st.get(CACHE_KEY);
  const v = got && got[CACHE_KEY];
  return v && typeof v === 'object' ? v : {};
}

async function writeAll(map) {
  const st = storage();
  if (!st) return;
  await st.set({ [CACHE_KEY]: map });
}

/* 淘汰：按 at 从新到旧留 MAX_ENTRIES 条 */
export function prune(map, max = MAX_ENTRIES) {
  const rows = Object.entries(map || {});
  if (rows.length <= max) return map;
  rows.sort((a, b) => (b[1].at || 0) - (a[1].at || 0));
  const out = {};
  for (const [k, v] of rows.slice(0, max)) out[k] = v;
  return out;
}

export const AsrCache = {
  keyOf,

  /* 命中回 {text, hits}；没有就 null */
  async get(key) {
    const map = await readAll();
    const row = map[key];
    if (!row || typeof row.text !== 'string') return null;
    row.hits = (row.hits || 0) + 1;
    row.at = Date.now();
    map[key] = row;
    await writeAll(map);
    return { text: row.text, hits: row.hits };
  },

  async put(key, text) {
    const t = String(text || '');
    if (!t.trim()) return; // 空转写不缓存：下次重试可能成功，缓存空串等于把失败固化
    const map = await readAll();
    map[key] = { text: t, at: Date.now(), hits: 0 };
    await writeAll(prune(map));
  },

  async size() {
    return Object.keys(await readAll()).length;
  },

  async clear() {
    const st = storage();
    if (st) await st.remove(CACHE_KEY);
  }
};
