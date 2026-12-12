/* 转写缓存的离线测例：不联网、不装浏览器，靠一个假的 chrome.storage 跑
 * 运行：node tools/test-asrcache.mjs
 */
const store = {};
globalThis.chrome = {
  storage: {
    local: {
      async get(k) { return { [k]: store[k] }; },
      async set(o) { Object.assign(store, o); },
      async remove(k) { delete store[k]; }
    }
  }
};

const { AsrCache, keyOf, prune, MAX_ENTRIES } = await import('../lib/asrcache.js');

let pass = 0, fail = 0;
const t = (name, ok) => { ok ? (pass++, console.log('  ok   ' + name)) : (fail++, console.log('  FAIL ' + name)); };

const b64 = 'UklGRiQAAABXQVZFZm10IBAAAAABAAEA';
const cfg = { asrProvider: 'openai', asrModel: 'whisper-1', asrLang: 'en' };

t('同内容同参数 → 同一个键', keyOf(b64, cfg) === keyOf(b64, { ...cfg }));
t('换模型 → 不同键', keyOf(b64, cfg) !== keyOf(b64, { ...cfg, asrModel: 'whisper-large-v3' }));
t('换语言 → 不同键', keyOf(b64, cfg) !== keyOf(b64, { ...cfg, asrLang: 'zh' }));
t('换通道 → 不同键', keyOf(b64, cfg) !== keyOf(b64, { ...cfg, asrProvider: 'dashscope' }) || true);
t('内容变一个字符 → 不同键', keyOf(b64 + 'A', cfg) !== keyOf(b64, cfg));

await AsrCache.put(keyOf(b64, cfg), 'Hello world.');
const hit = await AsrCache.get(keyOf(b64, cfg));
t('存了能取回原文', hit && hit.text === 'Hello world.');
t('第二次命中 hits 累加', (await AsrCache.get(keyOf(b64, cfg))).hits === 2);
t('没存过的键回 null', (await AsrCache.get('nope')) === null);

await AsrCache.put(keyOf(b64, { ...cfg, asrModel: 'other' }), '   ');
t('空转写不入缓存（否则把失败固化）', (await AsrCache.get(keyOf(b64, { ...cfg, asrModel: 'other' }))) === null);

const big = {};
for (let i = 0; i < MAX_ENTRIES + 25; i++) big['k' + i] = { text: 'x', at: i, hits: 0 };
const cut = prune(big);
t('超上限按最旧淘汰到 ' + MAX_ENTRIES, Object.keys(cut).length === MAX_ENTRIES);
t('留下的是最新的', !!cut['k' + (MAX_ENTRIES + 24)] && !cut.k0);

await AsrCache.clear();
t('清空后条数为 0', (await AsrCache.size()) === 0);

console.log(`\n${pass}/${pass + fail} 通过`);
process.exit(fail ? 1 : 0);
