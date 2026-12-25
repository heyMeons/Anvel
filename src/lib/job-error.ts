/**
 * Turn raw provider / CLI failure output (often English, with AGY_ERROR JSON blobs)
 * into a concise Chinese reason + actionable hint for the node error notice.
 */
export interface JobErrorInfo {
  title: string;
  hint: string;
  raw: string;
}

function extractShortError(raw: string): string {
  const m = raw.match(/"short_error"\s*:\s*"([^"]+)"/);
  return m ? m[1] : raw;
}

/** "Resets in 11h4m3s" + failure time → absolute local recovery time (stays correct after reloads). */
function formatResetIn(raw: string, failedAt?: string | null): string | null {
  const m = raw.match(/Resets in\s+((?:\d+h)?(?:\d+m)?(?:\d+s)?)/i);
  if (!m) return null;
  const h = Number(m[1].match(/(\d+)h/)?.[1] || 0);
  const min = Number(m[1].match(/(\d+)m/)?.[1] || 0);
  const sec = Number(m[1].match(/(\d+)s/)?.[1] || 0);
  const base = failedAt ? Date.parse(failedAt) : NaN;
  if (Number.isNaN(base)) {
    const parts = [h ? `${h} 小时` : '', min ? `${min} 分钟` : ''].filter(Boolean);
    return parts.length > 0 ? `约 ${parts.join(' ')}后恢复` : null;
  }
  const at = new Date(base + ((h * 60 + min) * 60 + sec) * 1000);
  if (at.getTime() <= Date.now()) return '额度应已恢复';
  const sameDay = at.toDateString() === new Date().toDateString();
  const hhmm = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  return `预计${sameDay ? '今天' : '明天'} ${hhmm} 恢复`;
}

export function describeJobError(input?: string | null, failedAt?: string | null): JobErrorInfo {
  const raw = String(input || '').trim();
  const short = extractShortError(raw);
  const test = (re: RegExp) => re.test(raw);

  if (test(/RESOURCE_EXHAUSTED|quota|\b429\b|rate.?limit/i)) {
    const reset = formatResetIn(raw, failedAt);
    return {
      title: '模型额度已用完',
      hint: `${reset ? `${reset}，` : ''}可在下方切换到其他已接入模型后重试`,
      raw,
    };
  }
  if (test(/\b503\b|No capacity available|UNAVAILABLE|overloaded|容量不足/i)) {
    return {
      title: '生图服务端临时拥挤（503）',
      hint: '上游生图服务当前算力紧张，请稍后重试或切换其他已接入 CLI',
      raw,
    };
  }
  if (test(/No prompt provided via stdin/i)) {
    return { title: 'CLI 未收到提示词', hint: '请直接重试或切换其他已接入 CLI', raw };
  }
  if (test(/任务已取消|aborted|cancel/i)) {
    return { title: '任务已取消', hint: '可点击重试重新生成', raw };
  }
  if (test(/执行超时|timed? ?out|ETIMEDOUT/i)) {
    return { title: '生成超时', hint: '模型响应过慢，可稍后重试或换一个模型', raw };
  }
  if (test(/未找到本地|ENOENT|command not found/i)) {
    return { title: '找不到本地 CLI', hint: '请确认对应本地 CLI 已安装，或在下方切换生成方式', raw };
  }
  if (test(/unauthenticated|unauthorized|\b401\b|not logged in|sign.?in|login required/i)) {
    return { title: 'CLI 未登录', hint: '请先在终端登录对应 CLI 后重试', raw };
  }
  if (test(/safety|blocked|policy|content.?filter|moderation/i)) {
    return { title: '内容被安全策略拦截', hint: '请调整提示词或参考图后重试', raw };
  }
  if (test(/ECONN|ENOTFOUND|network|fetch failed|socket hang up/i)) {
    return { title: '网络连接失败', hint: '请检查网络后重试', raw };
  }
  if (test(/参考图|missing.*image|缺少/i)) {
    return { title: '参考图缺失', hint: short.slice(0, 120), raw };
  }
  if (test(/未产出有效图片/)) {
    const engine = raw.startsWith('Codex')
      ? 'Codex'
      : raw.startsWith('Antigravity')
        ? 'Antigravity'
        : raw.startsWith('Claude')
          ? 'Claude Code'
          : raw.startsWith('Gemini')
            ? 'Gemini CLI'
            : '模型';
    return { title: `${engine} 没有返回图片`, hint: '可重试，或换一个模型 / 生成方式', raw };
  }
  const hasChinese = /[\u4e00-\u9fa5]/.test(short);
  return {
    title: '生成失败',
    hint: hasChinese ? short.slice(0, 120) : '模型返回了未知错误，可重试或换一个模型（悬停查看原始信息）',
    raw,
  };
}
