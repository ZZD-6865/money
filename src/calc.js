// calc.js —— 纯计算模块
// 约定：不碰 DOM、不碰 localStorage，所有金额均为「分」整数，便于单元测试
// 数据结构：{ settings, entries, monthSnapshots }

export const RECENT_DAYS = 7;      // 预测使用的近 N 天窗口
export const WEIGHT_NAIVE = 0.6;   // 全月日均权重
export const WEIGHT_RECENT = 0.4;  // 近 7 天日均权重
export const MIN_DAYS_FOR_WEIGHT = 5; // 少于该天数时退化为线性外推
export const BAND_LOW_FACTOR = 1.2;   // 保守档：支出放大 20%
export const BAND_HIGH_FACTOR = 0.85; // 乐观档：支出收缩 15%

/* ---------------- 日期工具 ---------------- */

export function pad2(n) {
  return String(n).padStart(2, '0');
}

/** Date → "YYYY-MM-DD"（本地时区，不用 UTC） */
export function toDateStr(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function todayStr(now = new Date()) {
  return toDateStr(now);
}

/** Date → "YYYY-MM" */
export function monthKeyOfDate(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
}

export function nowMonthKey(now = new Date()) {
  return monthKeyOfDate(now);
}

/** "YYYY-MM-DD" → "YYYY-MM" */
export function monthKeyOf(dateStr) {
  return String(dateStr || '').slice(0, 7);
}

export function daysInMonth(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}

export function shiftMonth(monthKey, delta) {
  const [y, m] = monthKey.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return monthKeyOfDate(d);
}

export function nextMonth(monthKey) {
  return shiftMonth(monthKey, 1);
}

export function prevMonth(monthKey) {
  return shiftMonth(monthKey, -1);
}

export function monthLabel(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  return `${y}年${m}月`;
}

export function shortMonthLabel(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  return `${y}-${pad2(m)}`;
}

export function dayOfMonth(dateStr) {
  return Number(String(dateStr).slice(8, 10));
}

export function dateInMonth(monthKey, day) {
  return `${monthKey}-${pad2(day)}`;
}

/** 当月已过天数：过去的月份 = 全月，未来的月份 = 1，当月 = 今天几号 */
export function elapsedDays(monthKey, today = todayStr()) {
  const cur = monthKeyOf(today);
  if (monthKey < cur) return daysInMonth(monthKey);
  if (monthKey > cur) return 1;
  return dayOfMonth(today);
}

/* ---------------- 明细聚合 ---------------- */

export function entriesInMonth(entries, monthKey) {
  return (entries || []).filter((e) => monthKeyOf(e.date) === monthKey);
}

export function entriesOnDate(entries, dateStr) {
  return (entries || []).filter((e) => e.date === dateStr);
}

export function sumCents(list) {
  return (list || []).reduce((sum, e) => sum + (Number(e.amountCents) || 0), 0);
}

/* ---------------- 额度（本月可花 A） ---------------- */

/** 本月金额（这个月到手多少），也就是本月的额度 A */
export function derivedLimitCents(settings) {
  return Number(settings?.monthlyBaseCents) || 0;
}

/** 预计攒下 = 本月金额 − 本月计划花销 */
export function plannedSaveCents(settings) {
  const amount = Number(settings?.monthlyBaseCents) || 0;
  const planned = Math.max(0, Number(settings?.plannedSpendCents) || 0);
  return amount - planned;
}

/** 某月实际生效的额度：优先用当月快照，否则用设置的推导值 */
export function limitCentsFor(data, monthKey) {
  const snap = data?.monthSnapshots?.[monthKey];
  if (snap && Number.isFinite(Number(snap.limitCents))) return Number(snap.limitCents);
  return derivedLimitCents(data?.settings);
}

/* ---------------- 结转链 ---------------- */

/**
 * 从起始月递归推到 uptoKey，返回 Map<月份, 月统计>
 * 规则：
 *   - 起始月的 carryIn = startBalanceCents（种子余额）
 *   - 之后每月 carryIn = 上月最终结余（关闭结转时恒为 0）
 *   - 手动覆盖：carryOverrides[月份] 直接替换该月 carryIn，链条以它为新起点
 */
export function monthChain(data, uptoKey) {
  const result = new Map();
  const settings = data?.settings || {};
  const startKey = settings.startMonth || uptoKey;
  if (!uptoKey || uptoKey < startKey) return result;

  const carryEnabled = settings.carryOver?.enabled !== false;
  const allowNegative = settings.carryOver?.allowNegative !== false;
  const overrides = settings.carryOverrides || {};
  const seed = Number(settings.startBalanceCents) || 0;

  let key = startKey;
  let prevBalance = 0;
  let guard = 0;

  while (key <= uptoKey && guard < 1200) {
    guard += 1;
    let carryInCents;
    let overridden = false;

    if (key === startKey) {
      carryInCents = seed;
    } else if (carryEnabled && overrides[key] !== undefined && overrides[key] !== null) {
      carryInCents = Number(overrides[key]) || 0;
      overridden = true;
    } else {
      carryInCents = carryEnabled ? prevBalance : 0;
    }

    const limitCents = limitCentsFor(data, key);
    const spentCents = sumCents(entriesInMonth(data.entries, key));
    const balanceCents = carryInCents + limitCents - spentCents;

    result.set(key, { key, carryInCents, limitCents, spentCents, balanceCents, overridden });
    // 结转值向下传递；关闭「负结转」时，超支按 0 往下传（当月账面仍显示真实结余）
    prevBalance = carryEnabled && !allowNegative ? Math.max(0, balanceCents) : balanceCents;
    key = nextMonth(key);
  }

  return result;
}

/** 单月统计（起始月之前的月份、或数据缺失时给出安全兜底） */
export function monthStats(data, monthKey) {
  const chain = monthChain(data, monthKey);
  const hit = chain.get(monthKey);
  if (hit) return hit;
  const limitCents = limitCentsFor(data, monthKey);
  const spentCents = sumCents(entriesInMonth(data.entries, monthKey));
  return {
    key: monthKey,
    carryInCents: 0,
    limitCents,
    spentCents,
    balanceCents: limitCents - spentCents,
    overridden: false,
  };
}

/** 起始月 → uptoKey 逐月统计（升序数组） */
export function monthHistory(data, uptoKey) {
  return Array.from(monthChain(data, uptoKey).values());
}

/* ---------------- 预测 ---------------- */

/**
 * 加权线性外推
 *   naive  = 本月已花 / 已过天数
 *   recent = 近 7 天（含今天）日均
 *   daily  = 0.6 * naive + 0.4 * recent   （已过天数 < 5 时只用 naive）
 */
export function forecast(data, monthKey, today = todayStr()) {
  const D = daysInMonth(monthKey);
  const d = elapsedDays(monthKey, today);
  const stats = monthStats(data, monthKey);
  const S = stats.spentCents;

  const monthEntries = entriesInMonth(data.entries, monthKey);
  const daySums = new Map();
  for (const e of monthEntries) {
    daySums.set(e.date, (daySums.get(e.date) || 0) + (Number(e.amountCents) || 0));
  }

  const windowDays = Math.min(RECENT_DAYS, d);
  let recentSum = 0;
  for (let i = 0; i < windowDays; i += 1) {
    const day = d - i;
    if (day < 1) continue;
    recentSum += daySums.get(dateInMonth(monthKey, day)) || 0;
  }

  const naiveDaily = d > 0 ? S / d : 0;
  const recentDaily = windowDays > 0 ? recentSum / windowDays : 0;
  const daily =
    d < MIN_DAYS_FOR_WEIGHT
      ? naiveDaily
      : WEIGHT_NAIVE * naiveDaily + WEIGHT_RECENT * recentDaily;

  const predictedSpend = daily * D;
  const availableCents = stats.carryInCents + stats.limitCents;
  const predictedBalance = availableCents - predictedSpend;
  const remainingDays = Math.max(1, D - d + 1);
  const dailyAllowance = (availableCents - S) / remainingDays;

  return {
    monthKey,
    daysTotal: D,
    daysElapsed: d,
    remainingDays,
    spentCents: S,
    carryInCents: stats.carryInCents,
    limitCents: stats.limitCents,
    availableCents,
    balanceCents: stats.balanceCents,
    naiveDaily,
    recentDaily,
    daily,
    predictedSpendCents: Math.round(predictedSpend),
    predictedBalanceCents: Math.round(predictedBalance),
    dailyAllowanceCents: Math.round(dailyAllowance),
    band: {
      low: Math.round(availableCents - predictedSpend * BAND_LOW_FACTOR),
      mid: Math.round(predictedBalance),
      high: Math.round(availableCents - predictedSpend * BAND_HIGH_FACTOR),
    },
    confidence: d < MIN_DAYS_FOR_WEIGHT ? 'low' : d < 10 ? 'mid' : 'high',
  };
}

/* ---------------- 每日花销额度 ---------------- */

export const DAILY_MODE_FIXED = 'fixed';     // 固定额度：每天一样
export const DAILY_MODE_BALANCE = 'balance'; // 按余额均摊：余额 ÷ 剩余天数

/**
 * 每天最多花多少（分）
 *   未开启 → 0
 *   fixed   → 用户设定的固定值
 *   balance → 当月：(上月结转 + 本月金额 − 今天之前已花) ÷ 剩余天数（含今天）
 *             今天的钱要留给「今天已花」去比，所以不能提前扣掉，否则会重复计算
 *             历史/未来月份：(上月结转 + 本月金额) ÷ 当月天数
 */
export function dailyTargetCents(data, monthKey, today = todayStr()) {
  const daily = data?.settings?.daily;
  if (!daily || daily.enabled !== true) return 0;

  if (daily.mode === DAILY_MODE_BALANCE) {
    const stats = monthStats(data, monthKey);
    const available = stats.carryInCents + stats.limitCents;
    const days = daysInMonth(monthKey);
    if (days <= 0) return 0;

    if (monthKeyOf(today) !== monthKey) {
      return Math.max(0, Math.round(available / days));
    }

    const spentBeforeToday = sumCents(
      entriesInMonth(data.entries, monthKey).filter((e) => e.date < today),
    );
    const remainingDays = Math.max(1, days - elapsedDays(monthKey, today) + 1);
    return Math.max(0, Math.round((available - spentBeforeToday) / remainingDays));
  }

  return Math.max(0, Math.round(Number(daily.capCents) || 0));
}

/** 单日花销进度（用于「今日」页的额度仪表） */
export function dayStats(data, dateStr, today = todayStr()) {
  const monthKey = monthKeyOf(dateStr);
  const targetCents = dailyTargetCents(data, monthKey, today);
  const spentCents = sumCents(entriesOnDate(data.entries, dateStr));
  const remainingCents = targetCents - spentCents;

  return {
    date: dateStr,
    monthKey,
    targetCents,
    spentCents,
    remainingCents,
    ratio: targetCents > 0 ? spentCents / targetCents : 0,
    over: targetCents > 0 && spentCents > targetCents,
    isToday: dateStr === today,
    isFuture: dateStr > today,
  };
}

/** 当月每日达标情况，只统计已过天数 */
export function dailyCompliance(data, monthKey, today = todayStr()) {
  const targetCents = dailyTargetCents(data, monthKey, today);
  const days = elapsedDays(monthKey, today);
  const series = dailySeries(data, monthKey).slice(0, days);

  let onTrack = 0;
  let over = 0;
  let spentTotal = 0;
  let activeDays = 0;

  for (const point of series) {
    spentTotal += point.cents;
    if (point.cents > 0) activeDays += 1;
    if (targetCents <= 0) continue;
    if (point.cents > targetCents) over += 1;
    else onTrack += 1;
  }

  return {
    targetCents,
    days,
    onTrack,
    over,
    activeDays,
    spentCents: spentTotal,
    avgSpentCents: days > 0 ? Math.round(spentTotal / days) : 0,
    onTrackRatio: days > 0 ? onTrack / days : 0,
  };
}

/** 当月逐日支出（用于柱状图），返回 [{day, cents}] */
export function dailySeries(data, monthKey) {
  const D = daysInMonth(monthKey);
  const sums = new Map();
  for (const e of entriesInMonth(data.entries, monthKey)) {
    sums.set(e.date, (sums.get(e.date) || 0) + (Number(e.amountCents) || 0));
  }
  const list = [];
  for (let day = 1; day <= D; day += 1) {
    list.push({ day, cents: sums.get(dateInMonth(monthKey, day)) || 0 });
  }
  return list;
}
