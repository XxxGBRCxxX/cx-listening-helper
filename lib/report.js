/* 导出文本生成 —— 纯逻辑，不碰任何 chrome.* API，方便单测 */

function letter(i) {
  return 'ABCDEFGHIJ'[i] || String(i + 1);
}

/**
 * @param {object} result  { pairs:[{index,title,type,options,transcript,answer}], audios:[], globalTranscript }
 * @param {object} meta    { title, url }
 * @param {'transcript'|'answers'} kind
 * @param {string} version 扩展版本号
 * @returns {string} 带 CRLF 的纯文本
 */
export function buildExportText(result, meta, kind, version) {
  const L = [];
  const isAns = kind === 'answers';
  const pairs = (result && result.pairs) || [];

  L.push('学习通听力助手 · ' + (isAns ? '答案' : '听力原文'));
  L.push('导出时间：' + new Date().toLocaleString('zh-CN'));
  if (meta && meta.title) L.push('页面标题：' + meta.title);
  if (meta && meta.url) L.push('页面地址：' + meta.url);
  L.push('题目数量：' + pairs.length);
  L.push('音频数量：' + ((result && result.audios) || []).length);
  L.push('');
  L.push('='.repeat(56));
  L.push('');

  if (isAns) {
    L.push('【答案速查】');
    pairs.forEach((p) => {
      L.push('  ' + (p.index + 1) + ' : ' + (p.answer || '?'));
    });
    L.push('');
    L.push('-'.repeat(56));
    L.push('');
  }

  pairs.forEach((p) => {
    L.push('第 ' + (p.index + 1) + ' 题' + (p.type ? '（' + p.type + '）' : ''));
    L.push('题干：' + (p.title || '（无印刷题干，问题在录音里）'));
    if (p.options && p.options.length) {
      p.options.forEach((o, i) => L.push('    ' + letter(i) + '. ' + o));
    }
    L.push('答案：' + (p.answer ? p.answer : '（未作答）'));

    if (!isAns) {
      L.push('原文：');
      if (p.transcript) {
        p.transcript.split(/\r?\n/).forEach((line) => L.push('    ' + line));
      } else {
        L.push('    （这题没拿到单独音频）');
      }
    }
    L.push('');
  });

  if (!isAns) {
    L.push('='.repeat(56));
    L.push('');
    L.push('【整页原文】');
    L.push('');
    L.push((result && result.globalTranscript) || '（无）');
  }

  L.push('');
  L.push('='.repeat(56));
  L.push('由 学习通听力助手 v' + (version || '?') + ' 生成');

  return L.join('\r\n');
}
