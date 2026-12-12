/* 语音识别：把音频字节送出去换成文字
 * 三种通道：
 *   openai    —— OpenAI 兼容 /v1/audio/transcriptions
 *                （OpenAI / SiliconFlow SenseVoice / Groq whisper 都走这个）
 *   dashscope —— 阿里云百炼 qwen3-asr-flash（多模态生成接口，吃 data URL）
 *   off       —— 不识别，返回空串，用人工粘贴的原文
 */
import { AsrCache } from './asrcache.js';

export const Asr = {
  /* 原来的接口：只要文字。缓存命中时也一样，调用方不用改 */
  async transcribe(audio, cfg) {
    const r = await this.transcribeWithMeta(audio, cfg);
    return r.text;
  },

  /* 带元信息的接口：{ text, cached, key }
   * cached=true 表示这次没出网、没花钱；界面要如实标注，
   * 不许把"缓存命中"说成"识别成功"以外的意思。 */
  async transcribeWithMeta({ b64, mime, name }, cfg) {
    const provider = (cfg.asrProvider || 'openai');
    if (provider === 'off') return { text: '', cached: false, key: '' };
    const key = AsrCache.keyOf(b64, cfg);
    const hit = await AsrCache.get(key);
    if (hit) return { text: hit.text, cached: true, key };
    const text = await this.raw({ b64, mime, name }, cfg);
    await AsrCache.put(key, text);
    return { text, cached: false, key };
  },

  /* 真出网的那一层：测试按钮与缓存都绕不过它 */
  async raw({ b64, mime, name }, cfg) {
    switch ((cfg.asrProvider || 'openai')) {
      case 'off':
        return '';
      case 'dashscope':
        return dashscopeAsr(b64, mime, cfg);
      case 'openai':
      default:
        return openaiAsr(b64, mime, name, cfg);
    }
  }
};

const MIME_EXT = {
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/m4a': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/aac': 'aac',
  'audio/ogg': 'ogg',
  'audio/opus': 'opus',
  'audio/flac': 'flac',
  'audio/amr': 'amr',
  'audio/webm': 'webm'
};

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function extOf(mime) {
  if (!mime) return 'mp3';
  return MIME_EXT[String(mime).toLowerCase().split(';')[0].trim()] || 'mp3';
}

/* ---------- OpenAI 兼容 ---------- */
async function openaiAsr(b64, mime, name, cfg) {
  const base = String(cfg.asrBase || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const model = cfg.asrModel || 'whisper-1';
  const type = mime || 'audio/mpeg';
  const ext = extOf(type);

  const fd = new FormData();
  fd.append('file', new Blob([b64ToBytes(b64)], { type }), (name || 'audio') + '.' + ext);
  fd.append('model', model);
  if (cfg.asrLang) fd.append('language', cfg.asrLang);

  const r = await fetch(base + '/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + (cfg.asrKey || '') },
    body: fd
  });

  const text = await r.text();
  if (!r.ok) {
    throw new Error('ASR ' + r.status + '：' + text.slice(0, 300));
  }
  try {
    const j = JSON.parse(text);
    return String(j.text || j.transcription || '').trim();
  } catch (e) {
    return text.trim();
  }
}

/* ---------- 阿里云百炼 qwen3-asr-flash ---------- */
async function dashscopeAsr(b64, mime, cfg) {
  const type = (mime || 'audio/mpeg').split(';')[0].trim();
  const dataUrl = 'data:' + type + ';base64,' + b64;

  const body = {
    model: cfg.asrModel || 'qwen3-asr-flash',
    input: {
      messages: [
        {
          role: 'user',
          content: [{ audio: dataUrl }]
        }
      ]
    },
    parameters: {
      asr_options: cfg.asrLang ? { language: cfg.asrLang } : {}
    }
  };

  const r = await fetch(
    'https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation',
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + (cfg.asrKey || ''),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    }
  );

  const text = await r.text();
  if (!r.ok) throw new Error('百炼 ASR ' + r.status + '：' + text.slice(0, 300));

  let j;
  try { j = JSON.parse(text); } catch (e) { throw new Error('百炼回包不是 JSON：' + text.slice(0, 200)); }

  const choices = j?.output?.choices;
  if (Array.isArray(choices) && choices.length) {
    const c = choices[0];
    const content = c?.message?.content;
    if (typeof content === 'string') return content.trim();
    if (Array.isArray(content)) {
      return content.map((x) => (typeof x === 'string' ? x : x?.text || '')).join('').trim();
    }
  }
  const outText = j?.output?.text;
  if (typeof outText === 'string') return outText.trim();
  throw new Error('百炼回包结构不认识：' + text.slice(0, 200));
}
