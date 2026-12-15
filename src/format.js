// format.js —— 金额与日期格式化（纯函数，无副作用）

const WEEK_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/** 分 → 元（保留两位的格式化字符串，带千分位） */
export function fmtAmount(cents, { showSign = false } = {}) {
  const v = Math.round(Number(cents) || 0) / 100;
  const abs = Math.abs(v).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (v < 0) return `-${abs}`;
  if (showSign && v > 0) return `+${abs}`;
  return abs;
}

/** 分 → ¥1,234.00 */
export function fmtYuan(cents, opts) {
  const s = fmtAmount(cents, opts);
  return s.startsWith('-') ? `-¥${s.slice(1)}` : `¥${s}`;
}

/**
 * 解析用户输入的金额文本 → 分（整数）
 * 支持：¥ 符号、千分位逗号、空格、最多两位小数、负数（退款）
 * 返回 null 表示输入非法
 */
export function parseAmountToCents(raw, { maxCents = 99999900 } = {}) {
  if (raw === null || raw === undefined) return null;
  let s = String(raw).trim().replace(/[¥￥,，\s]/g, '');
  if (!s) return null;
  if (s.startsWith('.')) s = `0${s}`;        // ".5" → "0.5"
  if (/^-?\./.test(s)) s = s.replace('-', '-0');
  if (s.endsWith('.')) s = s.slice(0, -1);   // "12." → "12"
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return null;
  const neg = s.startsWith('-');
  const body = neg ? s.slice(1) : s;
  const [intPart, decPart = ''] = body.split('.');
  const cents = Number(intPart) * 100 + Number((decPart + '00').slice(0, 2));
  if (!Number.isFinite(cents)) return null;
  if (Math.abs(cents) > maxCents) return null;
  return neg ? -cents : cents;
}

/** "2026-12-15" → "12月15日 周一" */
export function fmtDateCN(dateStr) {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return `${m}月${d}日 ${WEEK_CN[date.getDay()]}`;
}

/** "2026-12-15" → "12-15" */
export function fmtDateShort(dateStr) {
  if (!dateStr) return '';
  return dateStr.slice(5).replace('-', '/');
}

/** 0.34 → "34%" */
export function fmtPercent(ratio, digits = 0) {
  if (!Number.isFinite(ratio)) return '—';
  return `${(ratio * 100).toFixed(digits)}%`;
}

/** 相对日期措辞 */
export function relativeDayCN(dateStr, todayStr) {
  if (dateStr === todayStr) return '今天';
  const [y1, m1, d1] = dateStr.split('-').map(Number);
  const [y2, m2, d2] = todayStr.split('-').map(Number);
  const diff = Math.round((new Date(y1, m1 - 1, d1) - new Date(y2, m2 - 1, d2)) / 86400000);
  if (diff === -1) return '昨天';
  if (diff === -2) return '前天';
  return fmtDateCN(dateStr);
}

/** HTML 转义（模板字符串拼 DOM 时使用） */
export function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}
