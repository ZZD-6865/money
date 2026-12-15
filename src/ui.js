// ui.js —— 轻量 UI 公共能力（Toast、确认框）

let hideTimer = null;

/**
 * 底部轻提示
 * @param {string} message
 * @param {{actionLabel?: string, onAction?: Function, duration?: number}} opts
 */
export function toast(message, opts = {}) {
  const el = document.getElementById('toast');
  if (!el) return;
  const { actionLabel, onAction, duration = 2600 } = opts;

  el.innerHTML = '';
  const text = document.createElement('span');
  text.textContent = message;
  el.appendChild(text);

  if (actionLabel && typeof onAction === 'function') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = actionLabel;
    btn.addEventListener('click', () => {
      hideToast();
      onAction();
    });
    el.appendChild(btn);
  }

  el.classList.add('is-show');
  clearTimeout(hideTimer);
  hideTimer = setTimeout(hideToast, duration);
}

export function hideToast() {
  const el = document.getElementById('toast');
  if (el) el.classList.remove('is-show');
}

/** 只读展示用的"分"→ 元字符串（不含 ¥） */
export function roundYuan(cents) {
  return Math.round(Number(cents) || 0) / 100;
}
