// views/settings.js —— 额度、结转、手动校准、备份与数据管理

import {
  exportData, exportFileName, getState, importData, resetAll, setCarryOverride, updateSettings,
} from '../store.js';
import {
  dailyTargetCents, dayStats, daysInMonth, derivedLimitCents, monthLabel, monthStats, nowMonthKey, todayStr,
} from '../calc.js';
import { fmtYuan, parseAmountToCents } from '../format.js';
import { toast } from '../ui.js';

let pendingImportMode = 'merge';

const DAILY_PRESETS = [20, 30, 50, 100];

const MODE_META = {
  cap: {
    label: '支出上限',
    baseLabel: '本月最多花多少（元）',
    desc: '只填一个数，最省事。额度 = 上限。',
  },
  budget: {
    label: '月预算',
    baseLabel: '月预算（元）',
    desc: '额度 = 月预算 − 省钱目标。',
  },
  income: {
    label: '月收入',
    baseLabel: '月收入（元）',
    desc: '额度 = 月收入 − 省钱目标。收入只存在本机，不会上传。',
  },
};

export function renderSettings(root) {
  const state = getState();
  const s = state.settings;
  const curMonth = nowMonthKey();
  const limit = derivedLimitCents(s);
  const stats = monthStats(state, curMonth);
  const modeMeta = MODE_META[s.limitMode] || MODE_META.cap;
  const override = s.carryOverrides?.[curMonth];
  const backupHint = backupStatusText(s.lastBackupAt);

  const daily = s.daily || { enabled: false, mode: 'fixed', capCents: 0 };
  const isPace = daily.mode === 'pace';
  const daysCount = daysInMonth(curMonth);
  const available = stats.carryInCents + stats.limitCents;
  const paceSuggest = available > 0 ? Math.round(available / daysCount) : 0;
  const dailyCap = dailyTargetCents(state, curMonth);
  const today = todayStr();
  const dayNow = dayStats(state, today, today);

  root.innerHTML = `
    <div class="stack">
      <section class="card">
        <h3 class="card-title"><span>本月可花额度</span><span>${fmtYuan(limit)}</span></h3>

        <div class="segmented" id="mode-seg">
          ${Object.entries(MODE_META).map(([key, meta]) => `
            <button type="button" data-mode="${key}" aria-pressed="${s.limitMode === key}">${meta.label}</button>`).join('')}
        </div>
        <div class="field-desc" style="margin-top:8px;">${modeMeta.desc}</div>

        <div class="field">
          <label class="field-label" for="base-input">${modeMeta.baseLabel}</label>
          <input id="base-input" type="text" inputmode="decimal" placeholder="0.00" value="${yuanInput(s.monthlyBaseCents)}" />
        </div>

        <div class="field">
          <label class="field-label" for="target-input">省钱目标（每月想存下多少）</label>
          <input id="target-input" type="text" inputmode="decimal" placeholder="0.00" value="${yuanInput(s.savingsTargetCents)}" />
          <div class="field-desc">
            ${s.limitMode === 'cap'
              ? '当前是「支出上限」模式，目标只作为达标参考线，不参与额度计算。'
              : '额度计算时会扣掉这笔钱。'}
          </div>
        </div>

        <div class="field-desc">
          修改额度会影响本月及以后月份，历史月份保持原样。
        </div>
      </section>

      <section class="card">
        <h3 class="card-title">
          <span>每日花销额度</span>
          <span>${daily.enabled ? `${fmtYuan(dailyCap)} / 天` : '未开启'}</span>
        </h3>

        <div class="field">
          <div class="field-label">
            <span>开启每日花销额度</span>
            <button class="switch" type="button" role="switch" data-toggle="dailyEnabled" aria-checked="${daily.enabled}"></button>
          </div>
          <div class="field-desc">开启后，「今日」页会用圆环显示今天花了多少、还能花多少，超支会标红提醒。</div>
        </div>

        <div class="field">
          <span class="field-label">额度方式</span>
          <div class="segmented">
            <button type="button" data-daily-mode="fixed" aria-pressed="${!isPace}">固定额度</button>
            <button type="button" data-daily-mode="pace" aria-pressed="${isPace}">按月均摊</button>
          </div>
          <div class="field-desc">
            ${isPace
              ? `本月可用资金 ${fmtYuan(available)} ÷ ${daysCount} 天 ≈ ${fmtYuan(paceSuggest)} / 天，额度或天数变了会自动重算。`
              : '每天都用同一个上限，简单直接。'}
          </div>
        </div>

        <div class="field">
          <label class="field-label" for="daily-cap-input">每天最多花（元）</label>
          <input id="daily-cap-input" type="text" inputmode="decimal" placeholder="0.00"
            value="${yuanInput(isPace ? dailyCap : daily.capCents)}"${isPace ? ' disabled' : ''} />
          <div class="chips">
            ${DAILY_PRESETS.map((v) => `<button class="chip" type="button" data-daily-preset="${v}">¥${v}</button>`).join('')}
            ${paceSuggest > 0
              ? `<button class="chip" type="button" data-act="suggest-daily">按本月额度建议 ${fmtYuan(paceSuggest)}</button>`
              : ''}
          </div>
          <div class="field-desc">
            ${!daily.enabled
              ? '点一个常用金额，会立刻开启每日额度。'
              : dailyCap > 0
                ? `今天已花 ${fmtYuan(dayNow.spentCents)}，${dayNow.over
                  ? `超出 ${fmtYuan(dayNow.spentCents - dailyCap)}`
                  : `还剩 ${fmtYuan(dayNow.remainingCents)}`}。`
                : '再填一个金额（或点上面的建议值），每日额度才会生效。'}
          </div>
        </div>
      </section>

      <section class="card">
        <h3 class="card-title"><span>余额结转</span></h3>

        <div class="field">
          <div class="field-label">
            <span>把上月结余带到下月</span>
            <button class="switch" type="button" role="switch" data-toggle="carryEnabled" aria-checked="${s.carryOver.enabled}"></button>
          </div>
          <div class="field-desc">关闭后每个月的结余独立计算，互不影响。</div>
        </div>

        <div class="field">
          <div class="field-label">
            <span>超支也结转成负债</span>
            <button class="switch" type="button" role="switch" data-toggle="allowNegative" aria-checked="${s.carryOver.allowNegative}"></button>
          </div>
          <div class="field-desc">关闭后，超支的月份按 0 结余往下传，不拖累下个月。</div>
        </div>

        <div class="field">
          <label class="field-label" for="start-month-input">从哪个月开始记账</label>
          <input id="start-month-input" type="month" value="${s.startMonth}" />
          <div class="field-desc">这个月之前不计入结转链。</div>
        </div>

        <div class="field">
          <label class="field-label" for="start-balance-input">起始余额（元）</label>
          <input id="start-balance-input" type="text" inputmode="decimal" placeholder="0.00" value="${yuanInput(s.startBalanceCents)}" />
          <div class="field-desc">开始记账时手头已有的存款，会作为第一个月的结转余额。</div>
        </div>
      </section>

      <section class="card">
        <h3 class="card-title"><span>手动校准结转</span><span>${monthLabel(curMonth)}</span></h3>
        <div class="field">
          <label class="field-label" for="override-input">本月结转金额（元）</label>
          <input id="override-input" type="text" inputmode="decimal" placeholder="${(stats.carryInCents / 100).toFixed(2)}"
            value="${override === undefined ? '' : yuanInput(override)}" />
          <div class="field-desc">
            当页面算出的结转和真实余额对不上时（漏记、现金、代付），在这里填真实值，
            之后月份会以它为新起点。留空表示按自动结转。
          </div>
        </div>
        <div class="btn-row">
          <button class="btn btn-sm" type="button" data-act="save-override">保存校准</button>
          <button class="btn btn-sm btn-ghost" type="button" data-act="clear-override">取消校准</button>
        </div>
      </section>

      <section class="card">
        <h3 class="card-title"><span>备份与数据</span></h3>
        <div class="hint">
          数据只存在这台设备的这个浏览器里。换手机、清理浏览器数据都会丢失，请定期导出备份。
        </div>
        <div class="hint" style="margin-top:6px;">${backupHint}</div>

        <div class="btn-row" style="margin-top:12px;">
          <button class="btn btn-sm" type="button" data-act="export">导出备份</button>
          <button class="btn btn-sm" type="button" data-act="import-merge">导入并合并</button>
          <button class="btn btn-sm" type="button" data-act="import-replace">导入并覆盖</button>
        </div>

        <div class="hint" style="margin-top:12px;">
          消费记录不会上传任何服务器；导出文件请妥善保存。
        </div>
      </section>

      <section class="card">
        <h3 class="card-title"><span>其它</span></h3>
        <div class="hint">分类：${(s.categories || []).join(' / ')}</div>
        <div class="hint" style="margin-top:6px;">当前共有 ${state.entries.length} 条记账记录。</div>
        <div class="btn-row" style="margin-top:12px;">
          <button class="btn btn-sm btn-danger" type="button" data-act="reset">清空全部数据</button>
        </div>
      </section>

      <input id="import-file" type="file" accept="application/json,.json" hidden />
    </div>
  `;

  const wrap = root.firstElementChild;
  const baseEl = wrap.querySelector('#base-input');
  const targetEl = wrap.querySelector('#target-input');
  const startMonthEl = wrap.querySelector('#start-month-input');
  const startBalanceEl = wrap.querySelector('#start-balance-input');
  const overrideEl = wrap.querySelector('#override-input');
  const dailyCapEl = wrap.querySelector('#daily-cap-input');
  const fileEl = wrap.querySelector('#import-file');
  const rerender = () => renderSettings(root);

  const applyNumber = (raw, key) => {
    const cents = parseAmountToCents(raw);
    if (cents === null) {
      toast('请输入有效金额');
      rerender();
      return;
    }
    updateSettings({ [key]: cents }, { clearSnapshotsFrom: curMonth });
    toast('已保存');
  };

  baseEl.addEventListener('change', () => applyNumber(baseEl.value, 'monthlyBaseCents'));
  targetEl.addEventListener('change', () => applyNumber(targetEl.value, 'savingsTargetCents'));

  startBalanceEl.addEventListener('change', () => {
    const cents = parseAmountToCents(startBalanceEl.value || '0');
    if (cents === null) {
      toast('请输入有效金额');
      rerender();
      return;
    }
    updateSettings({ startBalanceCents: cents });
    toast('已保存');
  });

  startMonthEl.addEventListener('change', () => {
    if (!startMonthEl.value) return;
    updateSettings({ startMonth: startMonthEl.value });
    toast('已保存');
  });

  if (dailyCapEl) {
    dailyCapEl.addEventListener('change', () => {
      const cents = parseAmountToCents(dailyCapEl.value || '0');
      if (cents === null || cents < 0) {
        toast('请输入有效金额');
        rerender();
        return;
      }
      updateSettings({ daily: { capCents: cents, enabled: cents > 0 } });
      toast(cents > 0 ? `每天最多花 ${fmtYuan(cents)}` : '每日额度已关闭');
    });
  }

  wrap.addEventListener('click', (ev) => {
    const modeBtn = ev.target.closest('[data-mode]');
    if (modeBtn) {
      updateSettings({ limitMode: modeBtn.dataset.mode }, { clearSnapshotsFrom: curMonth });
      return;
    }

    const dailyModeBtn = ev.target.closest('[data-daily-mode]');
    if (dailyModeBtn) {
      updateSettings({ daily: { mode: dailyModeBtn.dataset.dailyMode } });
      return;
    }

    const preset = ev.target.closest('[data-daily-preset]');
    if (preset) {
      const cents = Number(preset.dataset.dailyPreset) * 100;
      updateSettings({ daily: { enabled: true, mode: 'fixed', capCents: cents } });
      toast(`每天最多花 ${fmtYuan(cents)}`);
      return;
    }

    const toggle = ev.target.closest('[data-toggle]');
    if (toggle) {
      if (toggle.dataset.toggle === 'dailyEnabled') {
        const cur = getState();
        const enabled = !cur.settings.daily.enabled;
        const patch = { enabled };
        // 开启时若还没填金额，先按本月额度均摊填一个，避免开了却看不到效果
        if (enabled && cur.settings.daily.mode !== 'pace' && Number(cur.settings.daily.capCents) <= 0) {
          const month = nowMonthKey();
          const monthNow = monthStats(cur, month);
          const left = monthNow.carryInCents + monthNow.limitCents;
          patch.capCents = left > 0 ? Math.round(left / daysInMonth(month)) : 0;
        }
        updateSettings({ daily: patch });
        toast(enabled
          ? (patch.capCents ? `每天最多花 ${fmtYuan(patch.capCents)}` : '每日花销额度已开启，再填个金额')
          : '每日花销额度已关闭');
      } else if (toggle.dataset.toggle === 'carryEnabled') {
        updateSettings({ carryOver: { enabled: !getState().settings.carryOver.enabled } });
      } else {
        updateSettings({ carryOver: { allowNegative: !getState().settings.carryOver.allowNegative } });
      }
      return;
    }

    const btn = ev.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;

    if (act === 'suggest-daily') {
      const month = nowMonthKey();
      const monthNow = monthStats(getState(), month);
      const left = monthNow.carryInCents + monthNow.limitCents;
      const cents = left > 0 ? Math.round(left / daysInMonth(month)) : 0;
      if (cents <= 0) {
        toast('先设置本月可花额度，再按额度均摊');
        return;
      }
      updateSettings({ daily: { enabled: true, mode: 'fixed', capCents: cents } });
      toast(`每天最多花 ${fmtYuan(cents)}`);
      return;
    }

    if (act === 'save-override') {
      const cents = parseAmountToCents(overrideEl.value || '0');
      if (cents === null) {
        toast('请输入有效金额');
        return;
      }
      setCarryOverride(curMonth, cents);
      toast('已保存校准值');
      return;
    }

    if (act === 'clear-override') {
      setCarryOverride(curMonth, null);
      toast('已取消校准');
      return;
    }

    if (act === 'export') {
      downloadBackup();
      return;
    }

    if (act === 'import-merge' || act === 'import-replace') {
      pendingImportMode = act === 'import-merge' ? 'merge' : 'replace';
      fileEl.value = '';
      fileEl.click();
      return;
    }

    if (act === 'reset') {
      const ok = window.confirm('确定要清空全部数据吗？此操作不可撤销，建议先导出备份。');
      if (!ok) return;
      resetAll();
      toast('已清空');
    }
  });

  fileEl.addEventListener('change', async () => {
    const file = fileEl.files && fileEl.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (pendingImportMode === 'replace') {
        const ok = window.confirm('导入将覆盖当前全部数据，确定继续吗？');
        if (!ok) return;
      }
      const result = importData(parsed, pendingImportMode);
      toast(pendingImportMode === 'merge' ? `已合并，新增 ${result.entries} 条记录` : '已用备份覆盖数据');
    } catch (err) {
      console.error('[settings] 导入失败', err);
      toast('导入失败，文件格式不正确');
    }
  });
}

function downloadBackup() {
  const payload = exportData();
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = exportFileName();
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('已导出备份文件');
}

function yuanInput(cents) {
  const value = Number(cents) || 0;
  return value === 0 ? '' : (value / 100).toFixed(2);
}

function backupStatusText(lastBackupAt) {
  if (!lastBackupAt) return '还没有导出过备份，建议现在就导出一份。';
  const last = new Date(lastBackupAt);
  if (Number.isNaN(last.getTime())) return '还没有导出过备份，建议现在就导出一份。';
  const days = Math.floor((Date.now() - last.getTime()) / 86400000);
  const dateText = `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, '0')}-${String(last.getDate()).padStart(2, '0')}`;
  if (days <= 0) return `上次备份：今天（${dateText}）`;
  if (days >= 7) return `上次备份：${days} 天前（${dateText}），已超过一周，建议重新导出。`;
  return `上次备份：${days} 天前（${dateText}）`;
}
