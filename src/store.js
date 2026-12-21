// store.js —— 数据层
// 所有业务数据存在浏览器本地（localStorage）。
// 结构：{ version, settings, entries, monthSnapshots }
// 说明：v1 只用本地驱动；若日后接入云同步，只需替换 driver.read / driver.write。

import { derivedLimitCents, nowMonthKey, todayStr } from './calc.js';

export const STORAGE_KEY = 'zzsavings.data.v1';
export const BACKUP_KEY = 'zzsavings.backup.v1';
export const SCHEMA_VERSION = 1;
export const DEFAULT_CATEGORIES = ['餐饮', '交通', '购物', '居家', '娱乐', '其他'];

/* ---------------- 存储驱动 ---------------- */

const driver = {
  read(key) {
    try {
      return localStorage.getItem(key);
    } catch (err) {
      console.warn('[store] 读取失败', err);
      return null;
    }
  },
  write(key, value) {
    try {
      localStorage.setItem(key, value);
      return true;
    } catch (err) {
      console.warn('[store] 写入失败（可能是隐私模式或空间不足）', err);
      return false;
    }
  },
  remove(key) {
    try {
      localStorage.removeItem(key);
    } catch (err) {
      console.warn('[store] 删除失败', err);
    }
  },
};

/* ---------------- 默认状态 ---------------- */

export function createDefaultState(now = new Date()) {
  return {
    version: SCHEMA_VERSION,
    settings: {
      currency: 'CNY',
      monthlyBaseCents: 0,           // 本月金额（这个月到手多少）
      plannedSpendCents: 0,          // 本月计划花销（打算花多少）
      carryOver: { enabled: true, allowNegative: true },
      carryOverrides: {},            // { 'YYYY-MM': cents }
      daily: {                       // 每日花销额度
        enabled: true,
        mode: 'balance',             // balance 按余额均摊 | fixed 固定额度
        capCents: 0,                 // fixed 模式下每天最多花多少
      },
      startBalanceCents: 0,          // 起始余额（第一个月的 carryIn）
      startMonth: nowMonthKey(now),  // 结转账期的起点
      categories: [...DEFAULT_CATEGORIES],
      lastBackupAt: null,
    },
    entries: [],
    monthSnapshots: {},
  };
}

/* ---------------- 迁移与校验 ---------------- */

function normalize(raw) {
  const base = createDefaultState();
  if (!raw || typeof raw !== 'object') return base;

  const state = {
    version: SCHEMA_VERSION,
    settings: { ...base.settings, ...(raw.settings || {}) },
    entries: Array.isArray(raw.entries) ? raw.entries : [],
    monthSnapshots: raw.monthSnapshots && typeof raw.monthSnapshots === 'object' ? raw.monthSnapshots : {},
  };

  // 嵌套字段兜底
  state.settings.carryOver = {
    ...base.settings.carryOver,
    ...(raw.settings?.carryOver || {}),
  };
  if (!state.settings.carryOverrides || typeof state.settings.carryOverrides !== 'object') {
    state.settings.carryOverrides = {};
  }
  state.settings.daily = { ...base.settings.daily, ...(raw.settings?.daily || {}) };
  state.settings.daily.enabled = state.settings.daily.enabled === true;
  state.settings.daily.mode = state.settings.daily.mode === 'fixed' ? 'fixed' : 'balance';
  state.settings.daily.capCents = Math.max(0, Math.round(Number(state.settings.daily.capCents) || 0));

  // 旧版「省钱目标」→「计划花销」：计划花销 = 本月金额 − 省钱目标
  const legacyTarget = Number(raw.settings?.savingsTargetCents);
  if (raw.settings?.plannedSpendCents === undefined && legacyTarget > 0) {
    state.settings.plannedSpendCents = Math.max(0, (Number(state.settings.monthlyBaseCents) || 0) - legacyTarget);
  }
  state.settings.plannedSpendCents = Math.max(0, Math.round(Number(state.settings.plannedSpendCents) || 0));
  delete state.settings.savingsTargetCents;
  delete state.settings.limitMode;
  if (!Array.isArray(state.settings.categories) || !state.settings.categories.length) {
    state.settings.categories = [...DEFAULT_CATEGORIES];
  }

  // 明细清洗：丢掉结构不合法的记录
  state.entries = state.entries
    .filter((e) => e && typeof e.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.date))
    .map((e) => ({
      id: e.id || makeId(),
      date: e.date,
      amountCents: Math.round(Number(e.amountCents) || 0),
      category: typeof e.category === 'string' ? e.category : '',
      note: typeof e.note === 'string' ? e.note : '',
      createdAt: e.createdAt || new Date().toISOString(),
    }));

  return state;
}

/* ---------------- 状态与订阅 ---------------- */

let state = null;
const listeners = new Set();

export function getState() {
  if (!state) state = load();
  return state;
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function load() {
  const rawText = driver.read(STORAGE_KEY);
  if (!rawText) return createDefaultState();
  try {
    return normalize(JSON.parse(rawText));
  } catch (err) {
    console.warn('[store] 数据损坏，尝试从备份恢复', err);
    const backupText = driver.read(BACKUP_KEY);
    if (backupText) {
      try {
        return normalize(JSON.parse(backupText));
      } catch (e) {
        console.warn('[store] 备份也损坏了', e);
      }
    }
    return createDefaultState();
  }
}

function commit(next) {
  const prev = state;
  // 覆盖前先把上一版留成快照，应对误操作
  if (prev) driver.write(BACKUP_KEY, JSON.stringify(prev));
  const ok = driver.write(STORAGE_KEY, JSON.stringify(next));
  if (!ok) console.warn('[store] 本次写入未落盘');
  state = next;
  listeners.forEach((fn) => {
    try {
      fn(state);
    } catch (err) {
      console.error('[store] 订阅回调异常', err);
    }
  });
  return state;
}

function makeId() {
  return `e_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/* ---------------- 明细操作 ---------------- */

/** 首次在某月记账时，把该月的额度快照下来（避免日后改设置污染历史） */
function withMonthSnapshot(draft, monthKey) {
  if (draft.monthSnapshots[monthKey]) return draft;
  const limit = derivedLimitCents(draft.settings);
  if (limit > 0) {
    draft.monthSnapshots[monthKey] = { limitCents: limit };
  }
  return draft;
}

export function addEntry({ date, amountCents, category = '', note = '' }) {
  const cur = getState();
  const entry = {
    id: makeId(),
    date,
    amountCents: Math.round(Number(amountCents) || 0),
    category,
    note,
    createdAt: new Date().toISOString(),
  };
  const draft = clone(cur);
  draft.entries.push(entry);
  withMonthSnapshot(draft, date.slice(0, 7));
  commit(draft);
  return entry;
}

export function updateEntry(id, patch) {
  const cur = getState();
  const draft = clone(cur);
  const idx = draft.entries.findIndex((e) => e.id === id);
  if (idx < 0) return null;
  const merged = { ...draft.entries[idx], ...patch };
  merged.amountCents = Math.round(Number(merged.amountCents) || 0);
  draft.entries[idx] = merged;
  withMonthSnapshot(draft, merged.date.slice(0, 7));
  commit(draft);
  return merged;
}

export function deleteEntry(id) {
  const cur = getState();
  const draft = clone(cur);
  const idx = draft.entries.findIndex((e) => e.id === id);
  if (idx < 0) return null;
  const [removed] = draft.entries.splice(idx, 1);
  commit(draft);
  return removed;
}

/** 撤销删除（原 id 还原，避免影响其它引用） */
export function restoreEntry(entry) {
  if (!entry) return;
  const cur = getState();
  const draft = clone(cur);
  if (draft.entries.some((e) => e.id === entry.id)) return;
  draft.entries.push({ ...entry });
  commit(draft);
}

/* ---------------- 设置 ---------------- */

/**
 * 更新设置。
 * 若改动了额度相关字段，会清掉「当前月及以后」的额度快照，
 * 让新额度从本月开始生效，同时历史月份保持原样。
 */
export function updateSettings(patch, { clearSnapshotsFrom = null } = {}) {
  const cur = getState();
  const draft = clone(cur);
  draft.settings = {
    ...draft.settings,
    ...patch,
    carryOver: { ...draft.settings.carryOver, ...(patch.carryOver || {}) },
    daily: { ...draft.settings.daily, ...(patch.daily || {}) },
  };
  if (!patch.carryOver) draft.settings.carryOver = cur.settings.carryOver;
  if (!patch.daily) draft.settings.daily = cur.settings.daily;

  if (clearSnapshotsFrom) {
    for (const key of Object.keys(draft.monthSnapshots)) {
      if (key >= clearSnapshotsFrom) delete draft.monthSnapshots[key];
    }
  }
  commit(draft);
  return draft.settings;
}

/** 手动校准某月结转；cents 传 null 表示取消校准 */
export function setCarryOverride(monthKey, cents) {
  const cur = getState();
  const draft = clone(cur);
  const overrides = { ...draft.settings.carryOverrides };
  if (cents === null || cents === undefined) {
    delete overrides[monthKey];
  } else {
    overrides[monthKey] = Math.round(Number(cents) || 0);
  }
  draft.settings.carryOverrides = overrides;
  commit(draft);
}

/* ---------------- 导入 / 导出 ---------------- */

export function exportData() {
  const cur = getState();
  const payload = {
    app: 'zz-savings',
    version: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    settings: cur.settings,
    entries: cur.entries,
    monthSnapshots: cur.monthSnapshots,
  };
  // 记录备份时间
  commit({ ...clone(cur), settings: { ...cur.settings, lastBackupAt: new Date().toISOString() } });
  return payload;
}

export function exportFileName(now = new Date()) {
  return `zz省钱助手-备份-${todayStr(now)}.json`;
}

/**
 * 导入数据
 * @param {object} parsed 备份文件解析后的对象
 * @param {'replace'|'merge'} mode
 */
export function importData(parsed, mode = 'merge') {
  const incoming = normalize(parsed);
  const cur = getState();

  if (mode === 'replace') {
    commit(incoming);
    return { entries: incoming.entries.length };
  }

  const draft = clone(cur);
  const existing = new Set(draft.entries.map((e) => e.id));
  let added = 0;
  for (const e of incoming.entries) {
    if (!existing.has(e.id)) {
      draft.entries.push(e);
      added += 1;
    }
  }
  draft.monthSnapshots = { ...incoming.monthSnapshots, ...draft.monthSnapshots };
  commit(draft);
  return { entries: added };
}

export function resetAll() {
  const fresh = createDefaultState();
  commit(fresh);
}

/* ---------------- 工具 ---------------- */

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}
