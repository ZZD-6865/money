// views/month.js —— 本月概览、结转拆解、月底预测、趋势图与历史

import { getState } from '../store.js';
import {
  dailyCompliance, dailySeries, dailyTargetCents, forecast, monthHistory, monthLabel, monthStats,
  nowMonthKey, plannedSaveCents, shiftMonth, todayStr,
} from '../calc.js';
import { fmtPercent, fmtYuan } from '../format.js';

let viewMonth = null;
let resizeBound = false;

export function renderMonth(root) {
  const state = getState();
  const today = todayStr();
  const curMonth = nowMonthKey();
  if (!viewMonth) viewMonth = curMonth;
  if (viewMonth > curMonth) viewMonth = curMonth;

  const stats = monthStats(state, viewMonth);
  const fc = forecast(state, viewMonth, today);
  const isCurrent = viewMonth === curMonth;
  const isPast = viewMonth < curMonth;
  const available = stats.carryInCents + stats.limitCents;
  const planned = Math.max(0, Number(state.settings.plannedSpendCents) || 0);
  const planSave = plannedSaveCents(state.settings);
  const limitMissing = stats.limitCents <= 0;
  const dailyTarget = dailyTargetCents(state, viewMonth, today);
  const comp = dailyTarget > 0 ? dailyCompliance(state, viewMonth, today) : null;

  const timeRatio = fc.daysTotal > 0 ? fc.daysElapsed / fc.daysTotal : 0;
  const spendRatio = available > 0 ? stats.spentCents / available : (stats.spentCents > 0 ? 1 : 0);

  const bandLow = fc.band.low;
  const bandHigh = fc.band.high;
  const bandPos = bandHigh > bandLow
    ? Math.min(1, Math.max(0, (fc.band.mid - bandLow) / (bandHigh - bandLow)))
    : 0.5;

  const confidenceText = { low: '样本不足', mid: '参考', high: '较可靠' }[fc.confidence];
  const targetDiff = planned > 0 ? fc.predictedBalanceCents - planSave : null;

  root.innerHTML = `
    <div class="stack">
      <div class="card card-tight month-switch">
        <button type="button" data-act="prev" aria-label="上个月">‹</button>
        <div class="m-label">${monthLabel(viewMonth)}</div>
        <button type="button" data-act="next" aria-label="下个月"${isCurrent ? ' disabled' : ''}>›</button>
      </div>

      ${limitMissing ? `
        <div class="banner banner-info">
          <span>本月还没有填金额，先填一下本月金额和计划花销，才有对比基准。</span>
          <a class="banner-btn" href="#/settings">去设置</a>
        </div>` : ''}

      ${stats.balanceCents < 0 ? `
        <div class="banner banner-warn">
          <span>本月已超支 ${fmtYuan(Math.abs(stats.balanceCents))}，建议先收紧接下来几天的开销。</span>
        </div>` : ''}

      <section class="card">
        <h3 class="card-title">
          <span>${isCurrent ? '本月可用资金' : '当月可用资金'}</span>
          ${stats.overridden ? '<span class="badge">结转已手动校准</span>' : ''}
        </h3>
        <div class="big-number">${fmtYuan(available)}</div>

        <div class="overview-lines">
          <div class="oline"><span>上月结转</span><span>${signedMoney(stats.carryInCents)}</span></div>
          <div class="oline"><span>本月金额</span><span>${signedMoney(stats.limitCents)}</span></div>
          <div class="oline"><span>本月已花</span><span>${stats.spentCents === 0 ? fmtYuan(0) : `− ${fmtYuan(stats.spentCents)}`}</span></div>
          <div class="oline total">
            <span>当前账面还剩</span>
            <span class="${stats.balanceCents >= 0 ? 'text-accent' : 'text-warn'}">${fmtYuan(stats.balanceCents)}</span>
          </div>
        </div>

        ${isCurrent && (planned > 0 || planSave !== 0) ? `
          <div class="overview-lines" style="margin-top:10px;">
            <div class="oline"><span>计划花销</span><span>${fmtYuan(planned)}</span></div>
            <div class="oline total">
              <span>按计划预计攒下</span>
              <span class="${planSave >= 0 ? 'text-accent' : 'text-warn'}">${fmtYuan(planSave)}</span>
            </div>
          </div>` : ''}

        <div class="progress-row">
          <div class="progress-head"><span>时间进度</span><span>${fmtPercent(timeRatio)}（第 ${fc.daysElapsed}/${fc.daysTotal} 天）</span></div>
          <div class="bar"><div class="bar-fill is-time" style="width:${Math.min(100, timeRatio * 100).toFixed(1)}%"></div></div>
        </div>
        <div class="progress-row">
          <div class="progress-head"><span>花销进度</span><span>${fmtPercent(spendRatio)}（已花 ${fmtYuan(stats.spentCents)}）</span></div>
          <div class="bar">
            <div class="bar-fill${spendRatio > 1 ? ' is-over' : ''}" style="width:${Math.min(100, spendRatio * 100).toFixed(1)}%"></div>
          </div>
        </div>
        <div class="hint" style="margin-top:8px;">
          ${spendRatio > timeRatio
            ? '花销进度快于时间进度，节奏偏紧，稍微收一收。'
            : '花销进度慢于时间进度，保持这个节奏就能省下来。'}
        </div>
      </section>

      ${isPast ? `
        <section class="card">
          <h3 class="card-title"><span>当月结算</span></h3>
          <div class="big-number ${stats.balanceCents >= 0 ? 'text-accent' : 'text-warn'}">${fmtYuan(stats.balanceCents)}</div>
          <div class="hint">这个月已经结束，结余会全部结转到下个月。</div>
        </section>` : `
        <section class="card">
          <h3 class="card-title">
            <span>月底预测</span>
            <span class="badge${fc.confidence === 'low' ? ' badge-warn' : ' badge-accent'}">${confidenceText}</span>
          </h3>
          <div class="big-number ${fc.predictedBalanceCents >= 0 ? 'text-accent' : 'text-warn'}">${fmtYuan(fc.predictedBalanceCents)}</div>
          <div class="hint" style="margin-top:6px;">
            按目前节奏（日均 ${fmtYuan(Math.round(fc.daily))}），预计全月花 ${fmtYuan(fc.predictedSpendCents)}，
            月底${fc.predictedBalanceCents >= 0 ? '能省下' : '会超支'} ${fmtYuan(Math.abs(fc.predictedBalanceCents))}。
          </div>
          ${planned > 0 && targetDiff !== null ? `
            <div class="hint" style="margin-top:4px;">
              ${targetDiff >= 0
                ? `按计划能攒 ${fmtYuan(planSave)}，照现在节奏还能多攒 ${fmtYuan(targetDiff)}。`
                : `按计划能攒 ${fmtYuan(planSave)}，照现在节奏会少 ${fmtYuan(Math.abs(targetDiff))}。`}
            </div>` : ''}
          ${fc.confidence === 'low' ? '<div class="hint" style="margin-top:4px;">记录满 5 天后预测会更准，当前仅供参考。</div>' : ''}

          <div class="band">
            <div class="band-track">
              <div class="band-marker" style="left:${(bandPos * 100).toFixed(1)}%"></div>
            </div>
            <div class="band-labels">
              <span>保守<b class="${bandLow >= 0 ? '' : 'text-warn'}">${fmtYuan(bandLow)}</b></span>
              <span style="text-align:center">中性<b>${fmtYuan(fc.band.mid)}</b></span>
              <span style="text-align:right">乐观<b>${fmtYuan(bandHigh)}</b></span>
            </div>
          </div>

          <div class="oline total" style="margin-top:14px;">
            <span>还剩 ${fc.remainingDays} 天，每天可花</span>
            <span class="${fc.dailyAllowanceCents >= 0 ? 'text-accent' : 'text-warn'}">${fmtYuan(fc.dailyAllowanceCents)}</span>
          </div>
        </section>`}

      <section class="card">
        <h3 class="card-title">
          <span>每日支出</span>
          <span>虚线为日均${comp ? ' · 点线为日额度' : ''}</span>
        </h3>
        <div class="chart-wrap"><canvas id="chart"></canvas></div>
        ${comp ? `
          <div class="mini-stats">
            <div class="mini-stat"><span>达标</span><b class="text-accent">${comp.onTrack} 天</b></div>
            <div class="mini-stat"><span>超支</span><b class="${comp.over > 0 ? 'text-warn' : ''}">${comp.over} 天</b></div>
            <div class="mini-stat"><span>日均</span><b>${fmtYuan(comp.avgSpentCents)}</b></div>
          </div>
          <div class="hint" style="margin-top:8px;">
            每日额度 ${fmtYuan(dailyTarget)}，已过 ${comp.days} 天里有 ${comp.onTrack} 天没超标。
          </div>` : ''}
      </section>

      <section class="card">
        <h3 class="card-title"><span>历史月份</span><span>点一行可切换查看</span></h3>
        ${historyHTML(state)}
      </section>
    </div>
  `;

  const wrap = root.firstElementChild;
  wrap.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-act]');
    if (btn) {
      if (btn.dataset.act === 'prev') viewMonth = shiftMonth(viewMonth, -1);
      if (btn.dataset.act === 'next') viewMonth = shiftMonth(viewMonth, 1);
      renderMonth(root);
      return;
    }
    const histRow = ev.target.closest('[data-month]');
    if (histRow) {
      viewMonth = histRow.dataset.month;
      renderMonth(root);
    }
  });

  drawChart(wrap.querySelector('#chart'), dailySeries(state, viewMonth), fc.daily, dailyTarget);

  if (!resizeBound) {
    resizeBound = true;
    let timer = 0;
    window.addEventListener('resize', () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const canvas = document.getElementById('chart');
        if (!canvas) return;
        const st = getState();
        drawChart(canvas, dailySeries(st, viewMonth), forecast(st, viewMonth).daily, dailyTargetCents(st, viewMonth));
      }, 200);
    });
  }
}

function historyHTML(state) {
  const curMonth = nowMonthKey();
  const rows = monthHistory(state, curMonth).slice(-12).reverse();
  if (!rows.length) return '<div class="empty">还没有历史月份</div>';
  return `<div class="list">${rows.map((m) => `
    <div class="hist-row${m.key === viewMonth ? ' is-active' : ''}" data-month="${m.key}">
      <div class="hist-month">${monthLabel(m.key)}</div>
      <div class="hist-spent">已花 ${fmtYuan(m.spentCents)}</div>
      <div class="hist-balance ${m.balanceCents >= 0 ? 'text-accent' : 'text-warn'}">${fmtYuan(m.balanceCents)}</div>
    </div>`).join('')}</div>`;
}

function signedMoney(cents) {
  if (cents === 0) return fmtYuan(0);
  const v = fmtYuan(Math.abs(cents));
  return cents > 0 ? `+ ${v}` : `− ${v}`;
}

function drawChart(canvas, series, avgCents, targetCents = 0) {
  if (!canvas) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(120, canvas.clientWidth || 300);
  const h = Math.max(80, canvas.clientHeight || 132);
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);

  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const css = getComputedStyle(document.documentElement);
  const accent = (css.getPropertyValue('--accent') || '#16a34a').trim();
  const lineColor = (css.getPropertyValue('--line') || '#e6e9ef').trim();
  const mutedColor = (css.getPropertyValue('--muted') || '#8b95a5').trim();

  const padTop = 14;
  const padBottom = 16;
  const innerH = h - padTop - padBottom;
  const max = Math.max(1, ...series.map((s) => Math.max(0, s.cents)), avgCents || 0, targetCents || 0);
  const n = series.length || 1;
  const slot = w / n;
  const barW = Math.max(2, Math.min(16, slot * 0.6));
  const baseY = h - padBottom;

  // 基线
  ctx.strokeStyle = lineColor;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, baseY + 0.5);
  ctx.lineTo(w, baseY + 0.5);
  ctx.stroke();

  // 柱状
  series.forEach((point, i) => {
    const cents = Math.max(0, point.cents);
    if (!cents) return;
    const barH = Math.max(2, (cents / max) * innerH);
    const x = i * slot + (slot - barW) / 2;
    ctx.fillStyle = accent;
    ctx.globalAlpha = 0.9;
    roundedRect(ctx, x, baseY - barH, barW, barH, Math.min(3, barW / 2));
    ctx.fill();
    ctx.globalAlpha = 1;
  });

  // 日均虚线
  if (avgCents > 0) {
    const y = baseY - (avgCents / max) * innerH;
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = mutedColor;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
    ctx.restore();
  }

  // 每日额度点线
  if (targetCents > 0) {
    const y = baseY - (targetCents / max) * innerH;
    ctx.save();
    ctx.setLineDash([1.5, 3]);
    ctx.strokeStyle = accent;
    ctx.globalAlpha = 0.75;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
    ctx.restore();
  }

  // 日期刻度
  ctx.fillStyle = mutedColor;
  ctx.font = '10px -apple-system, "PingFang SC", sans-serif';
  ctx.textBaseline = 'top';
  const ticks = [1, Math.ceil(n / 2), n];
  ticks.forEach((day, idx) => {
    const i = day - 1;
    if (i < 0 || i >= n) return;
    const x = i * slot + slot / 2;
    ctx.textAlign = idx === 0 ? 'left' : idx === ticks.length - 1 ? 'right' : 'center';
    ctx.fillText(String(day), Math.min(Math.max(x, 0), w), baseY + 4);
  });
}

function roundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h);
  ctx.beginPath();
  ctx.moveTo(x, y + h);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h);
  ctx.closePath();
}
