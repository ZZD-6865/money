// views/today.js —— 今日录入与当日账单

import { addEntry, deleteEntry, getState, restoreEntry, updateEntry } from '../store.js';
import {
  derivedLimitCents, entriesOnDate, forecast, monthKeyOf, monthStats, pad2, sumCents, todayStr,
} from '../calc.js';
import { esc, fmtYuan, parseAmountToCents, relativeDayCN } from '../format.js';
import { toast } from '../ui.js';

const QUICK_AMOUNTS = [10, 20, 30, 50, 100];

// 跨重渲染保留的输入草稿
const draft = { date: '', amount: '', category: '', note: '', extraOpen: false };
let editingId = null;
let focusAmount = false;
let firstRender = true;

export function renderToday(root) {
  const state = getState();
  const today = todayStr();
  if (!draft.date) draft.date = today;
  if (draft.date > today) draft.date = today;

  const curMonth = monthKeyOf(today);
  const limit = derivedLimitCents(state.settings);
  const categories = state.settings.categories || [];
  const dayEntries = entriesOnDate(state.entries, draft.date)
    .slice()
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const dayTotal = sumCents(dayEntries);
  const fc = forecast(state, curMonth, today);
  const month = monthStats(state, curMonth);

  root.innerHTML = `
    <div class="stack">
      ${limit <= 0 ? `
        <div class="banner banner-info">
          <span>还没设置本月可花额度，设置后才会显示"月底能省多少"。</span>
          <a class="banner-btn" href="#/settings">去设置</a>
        </div>` : ''}

      <section class="card entry-card">
        <div class="entry-label">
          <span>记一笔</span>
          <input id="date-input" type="date" max="${today}" value="${draft.date}" aria-label="记账日期" />
        </div>
        <div class="entry-amount">
          <span class="cny">¥</span>
          <input id="amount-input" type="text" inputmode="decimal" autocomplete="off"
            placeholder="0.00" value="${esc(draft.amount)}" aria-label="这次花了多少钱" />
        </div>
        <div class="chips">
          ${QUICK_AMOUNTS.map((v) => `<button class="chip" type="button" data-quick="${v}">${v}</button>`).join('')}
          <button class="chip" type="button" id="toggle-extra" aria-pressed="${draft.extraOpen}">分类 / 备注</button>
        </div>
        <div class="btn-row" style="margin-top:14px;">
          <button class="btn btn-primary" id="save-btn" type="button">记一笔</button>
        </div>
        <div class="entry-extra" id="extra" style="display:${draft.extraOpen ? 'flex' : 'none'};">
          <select id="category-select" aria-label="分类">
            <option value="">分类（可选）</option>
            ${categories.map((c) => `<option value="${esc(c)}"${draft.category === c ? ' selected' : ''}>${esc(c)}</option>`).join('')}
          </select>
          <input id="note-input" type="text" placeholder="备注（可选）" maxlength="30" value="${esc(draft.note)}" />
        </div>
      </section>

      <section class="card" id="day-card">
        <h3 class="card-title">
          <span>${relativeDayCN(draft.date, today)}的账单</span>
          <span>${dayEntries.length} 笔 · ${fmtYuan(dayTotal)}</span>
        </h3>
        ${dayEntries.length
          ? `<ul class="list">${dayEntries.map(rowHTML).join('')}</ul>`
          : '<div class="empty">还没有记录，上面输入金额就能记一笔</div>'}
      </section>

      <section class="card card-tight">
        <div class="oline"><span>本月已花</span><b>${fmtYuan(month.spentCents)}</b></div>
        <div class="oline">
          <span>预计月底能省下</span>
          <b class="${fc.predictedBalanceCents >= 0 ? 'text-accent' : 'text-warn'}">${fmtYuan(fc.predictedBalanceCents)}</b>
        </div>
        <div class="oline"><span>还剩 ${fc.remainingDays} 天，每天可花</span><b>${fmtYuan(fc.dailyAllowanceCents)}</b></div>
      </section>
    </div>
  `;

  const wrap = root.firstElementChild;
  const amountEl = wrap.querySelector('#amount-input');
  const dateEl = wrap.querySelector('#date-input');
  const categoryEl = wrap.querySelector('#category-select');
  const noteEl = wrap.querySelector('#note-input');

  const rerender = () => renderToday(root);

  const submit = () => {
    const cents = parseAmountToCents(draft.amount);
    if (cents === null) {
      toast('请输入有效金额（最多两位小数）');
      amountEl.focus();
      return;
    }
    if (cents === 0) {
      toast('金额不能为 0');
      amountEl.focus();
      return;
    }
    if (draft.date > todayStr()) {
      toast('不能记未来的日期');
      return;
    }
    addEntry({
      date: draft.date,
      amountCents: cents,
      category: draft.category,
      note: draft.note.trim(),
    });
    toast(`已记一笔 ${fmtYuan(cents)}`);
    draft.amount = '';
    draft.note = '';
    focusAmount = true;
  };

  amountEl.addEventListener('input', () => {
    draft.amount = amountEl.value;
  });
  amountEl.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      submit();
    }
  });

  dateEl.addEventListener('change', () => {
    draft.date = dateEl.value || today;
    editingId = null;
    rerender();
  });

  if (categoryEl) categoryEl.addEventListener('change', () => { draft.category = categoryEl.value; });
  if (noteEl) noteEl.addEventListener('input', () => { draft.note = noteEl.value; });

  wrap.querySelector('#toggle-extra').addEventListener('click', () => {
    draft.extraOpen = !draft.extraOpen;
    rerender();
  });

  wrap.querySelector('#save-btn').addEventListener('click', submit);

  wrap.addEventListener('click', (ev) => {
    const quick = ev.target.closest('[data-quick]');
    if (quick) {
      draft.amount = quick.dataset.quick;
      amountEl.value = draft.amount;
      amountEl.focus();
      return;
    }

    const btn = ev.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    const rowEl = btn.closest('[data-id]');
    const id = rowEl ? rowEl.dataset.id : null;

    if (act === 'edit') {
      editingId = id;
      rerender();
      return;
    }

    if (act === 'del') {
      const removed = deleteEntry(id);
      if (editingId === id) editingId = null;
      toast('已删除', {
        actionLabel: '撤销',
        onAction: () => {
          restoreEntry(removed);
          toast('已恢复');
        },
        duration: 4000,
      });
      return;
    }

    if (act === 'cancel') {
      editingId = null;
      rerender();
      return;
    }

    if (act === 'save') {
      const cents = parseAmountToCents(rowEl.querySelector('.edit-amount').value);
      if (cents === null || cents === 0) {
        toast('请输入有效金额');
        return;
      }
      const category = rowEl.querySelector('.edit-category').value;
      const note = rowEl.querySelector('.edit-note').value.trim();
      updateEntry(id, { amountCents: cents, category, note });
      editingId = null;
      toast('已保存');
    }
  });

  if (focusAmount || (firstRender && window.matchMedia('(pointer: fine)').matches)) {
    focusAmount = false;
    if (!editingId) amountEl.focus({ preventScroll: true });
  }
  firstRender = false;
}

function rowHTML(e) {
  if (editingId === e.id) return editRowHTML(e);
  const title = e.note || e.category || '支出';
  const sub = [timeLabel(e.createdAt), e.category && e.note ? e.category : ''].filter(Boolean).join(' · ');
  return `
    <li class="row" data-id="${esc(e.id)}">
      <div class="row-main">
        <div class="row-title">${esc(title)}</div>
        <div class="row-sub">${esc(sub)}</div>
      </div>
      <div class="row-amount${e.amountCents < 0 ? ' text-accent' : ''}">${fmtYuan(e.amountCents)}</div>
      <button class="icon-btn" type="button" data-act="edit">改</button>
      <button class="icon-btn" type="button" data-act="del">删</button>
    </li>
  `;
}

function editRowHTML(e) {
  const categories = (getState().settings.categories || []);
  const options = ['', ...categories]
    .map((c) => `<option value="${esc(c)}"${(e.category || '') === c ? ' selected' : ''}>${c ? esc(c) : '不分类'}</option>`)
    .join('');
  return `
    <li class="row-edit" data-id="${esc(e.id)}">
      <input class="edit-amount" type="text" inputmode="decimal" value="${(e.amountCents / 100).toFixed(2)}" aria-label="金额" />
      <select class="edit-category" aria-label="分类">${options}</select>
      <input class="edit-note" type="text" maxlength="30" value="${esc(e.note)}" placeholder="备注" aria-label="备注" />
      <button class="btn btn-sm" type="button" data-act="save">保存</button>
      <button class="btn btn-sm btn-ghost" type="button" data-act="cancel">取消</button>
    </li>
  `;
}

function timeLabel(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
