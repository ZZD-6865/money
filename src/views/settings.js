// views/settings.js —— 额度、结转、手动校准、备份与数据管理

import {
  exportData, exportFileName, getState, importData, resetAll, setCarryOverride, updateSettings,
} from '../store.js';
import {
  dailyTargetCents, dayStats, derivedLimitCents, forecast, monthLabel, monthStats, nowMonthKey,
  plannedSaveCents, todayStr,
} from '../calc.js';
import { fmtYuan, parseAmountToCents } from '../format.js';
import { toast } from '../ui.js';

let pendingImportMode = 'merge';

const DAILY_PRESETS = [20, 30, 50, 100];

export function renderSettings(root) {
  const state = getState();
  const s = state.settings;
  const curMonth = nowMonthKey();
  const today = todayStr();
  const amount = derivedLimitCents(s);
  const planned = Math.max(0, Number(s.plannedSpendCents) || 0);
  const planSave = plannedSaveCents(s);
  const stats = monthStats(state, curMonth);
  const fc = forecast(state, curMonth, today);
  const override = s.carryOverrides?.[curMonth];
  const backupHint = backupStatusText(s.lastBackupAt);

  const daily = s.daily || { enabled: false, mode: 'balance', capCents: 0 };
  const isFixed = daily.mode === 'fixed';
  const dailyCap = dailyTargetCents(state, curMonth, today);
  const dailySuggest = fc.dailyAllowanceCents;
  const spentBeforeToday = Math.max(0, stats.spentCents - dayStats(state, today, today).spentCents);

  root.innerHTML = `
    <div class="stack">
      <section class="card">
        <h3 class="card-title"><span>本月金额与计划</span><span>预计攒下 ${fmtYuan(planSave)}</span></h3>

        <div class="field">
          <label class="field-label" for="base-input">本月金额（元）</label>
          <input id="base-input" type="text" inputmode="decimal" placeholder="0.00" value="${yuanInput(amount)}" />
          <div class="field-desc">
            这个月到手多少钱（工资、生活费都算）。加上月结转后，本月一共能花
            ${fmtYuan(stats.carryInCents + stats.limitCents)}。
          </div>
        </div>

        <div class="field">
          <label class="field-label" for="planned-input">本月计划花销（元）</label>
          <input id="planned-input" type="text" inputmode="decimal" placeholder="0.00" value="${yuanInput(planned)}" />
          <div class="field-desc">打算这个月花掉多少。填完就直接算出预计攒下多少。</div>
        </div>

        <div class="overview-lines">
          <div class="oline"><span>本月金额</span><span>${fmtYuan(amount)}</span></div>
          <div class="oline"><span>上月结转</span><span>${signedMoney(stats.carryInCents)}</span></div>
          <div class="oline"><span>计划花销</span><span>− ${fmtYuan(planned)}</span></div>
          <div class="oline total">
            <span>预计攒下</span>
            <span class="${planSave >= 0 ? 'text-accent' : 'text-warn'}">${fmtYuan(planSave)}</span>
          </div>
        </div>

        <div class="overview-lines" style="margin-top:10px;">
          <div class="oline"><span>本月已花</span><span>− ${fmtYuan(stats.spentCents)}</span></div>
          <div class="oline total">
            <span>还剩 ${fc.remainingDays} 天，每天最多花</span>
            <span class="${dailySuggest >= 0 ? 'text-accent' : 'text-warn'}">${fmtYuan(dailySuggest)}</span>
          </div>
        </div>

        <div class="field-desc" style="margin-top:10px;">
          预计攒下 = 本月金额 − 计划花销；每天最多花 =（上月结转 + 本月金额 − 已花）÷ 剩余天数。
          改金额只影响本月及以后，历史月份保持原样。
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
            <button type="button" data-daily-mode="balance" aria-pressed="${!isFixed}">按余额均摊</button>
            <button type="button" data-daily-mode="fixed" aria-pressed="${isFixed}">固定额度</button>
          </div>
          <div class="field-desc">
            ${isFixed
              ? '每天都用同一个上限，简单直接。'
              : `今天额度 =（结转 ${fmtYuan(stats.carryInCents)} + 本月金额 ${fmtYuan(amount)} − 今天之前已花 ${fmtYuan(spentBeforeToday)}）÷ 剩余 ${fc.remainingDays} 天。今天花得越多，后面几天的额度就越小。`}
          </div>
        </div>

        <div class="field">
          <label class="field-label" for="daily-cap-input">每天最多花（元）</label>
          <input id="daily-cap-input" type="text" inputmode="decimal"
            placeholder="${isFixed ? '0.00' : (dailyCap > 0 ? (dailyCap / 100).toFixed(2) : '0.00')}"
            value="${isFixed ? yuanInput(daily.capCents) : ''}" />
          <div class="chips">
            ${DAILY_PRESETS.map((v) => `<button class="chip" type="button" data-daily-preset="${v}">¥${v}</button>`).join('')}
            ${dailySuggest > 0
              ? `<button class="chip" type="button" data-act="suggest-daily">按剩余余额 ${fmtYuan(dailySuggest)}</button>`
              : ''}
          </div>
          <div class="field-desc">
            ${!daily.enabled
              ? '点一个常用金额，会立刻开启每日额度（并切换为固定额度）。'
              : isFixed
                ? '固定额度不随余额变化；想让它跟着余额每天自动调，选上面的「按余额均摊」。'
                : `现在按余额自动算：今天约 ${fmtYuan(dailyCap)}（灰字是算出来的值）。想自己定，直接在这里填数字，会切换成「固定额度」。`}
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
  const plannedEl = wrap.querySelector('#planned-input');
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
  plannedEl.addEventListener('change', () => applyNumber(plannedEl.value, 'plannedSpendCents'));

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
      const raw = dailyCapEl.value.trim();
      const cur = getState();
      if (!raw) {
        // 清空：固定额度归零；均摊模式恢复显示自动算出来的值
        if (cur.settings.daily.mode === 'fixed') {
          updateSettings({ daily: { capCents: 0 } });
          toast('已清空固定额度');
        } else {
          rerender();
        }
        return;
      }
      const cents = parseAmountToCents(raw);
      if (cents === null || cents <= 0) {
        toast('请输入有效金额');
        rerender();
        return;
      }
      const switched = cur.settings.daily.mode !== 'fixed';
      updateSettings({ daily: { enabled: true, mode: 'fixed', capCents: cents } });
      toast(switched ? `已切换为固定额度 ${fmtYuan(cents)} / 天` : `每天最多花 ${fmtYuan(cents)}`);
    });
  }

  wrap.addEventListener('click', (ev) => {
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
        // 固定额度模式下还没填金额时，先用当前剩余余额的建议值兜底
        if (enabled && cur.settings.daily.mode === 'fixed' && Number(cur.settings.daily.capCents) <= 0) {
          patch.capCents = Math.max(0, forecast(cur, nowMonthKey(), todayStr()).dailyAllowanceCents);
        }
        updateSettings({ daily: patch });
        toast(enabled
          ? (patch.capCents ? `每天最多花 ${fmtYuan(patch.capCents)}` : '每日花销额度已开启')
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
      const cents = Math.max(0, forecast(getState(), nowMonthKey(), todayStr()).dailyAllowanceCents);
      if (cents <= 0) {
        toast('先填本月金额，再按余额均摊');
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

function signedMoney(cents) {
  if (!cents) return fmtYuan(0);
  return cents > 0 ? `+ ${fmtYuan(cents)}` : `− ${fmtYuan(Math.abs(cents))}`;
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
