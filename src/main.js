// main.js —— 应用入口：hash 路由 + 全局重渲染 + PWA 注册

import { subscribe } from './store.js';
import { todayStr } from './calc.js';
import { fmtDateCN } from './format.js';
import { renderToday } from './views/today.js';
import { renderMonth } from './views/month.js';
import { renderSettings } from './views/settings.js';

const ROUTES = {
  today: renderToday,
  month: renderMonth,
  settings: renderSettings,
};

const viewEl = document.getElementById('view');
let lastRoute = null;
let frame = 0;

function currentRoute() {
  const raw = (location.hash || '').replace(/^#\/?/, '').split('?')[0].trim();
  return Object.prototype.hasOwnProperty.call(ROUTES, raw) ? raw : 'today';
}

function render() {
  const route = currentRoute();
  const routeChanged = route !== lastRoute;
  const scrollY = window.scrollY;

  document.querySelectorAll('.tabbar .tab').forEach((tab) => {
    tab.setAttribute('aria-selected', String(tab.dataset.tab === route));
  });

  const dateEl = document.getElementById('topbar-date');
  if (dateEl) dateEl.textContent = fmtDateCN(todayStr());

  viewEl.innerHTML = '';
  try {
    ROUTES[route](viewEl);
  } catch (err) {
    console.error('[main] 渲染失败', err);
    viewEl.innerHTML = '<div class="card"><div class="empty">页面渲染出错了，请刷新重试</div></div>';
  }

  lastRoute = route;
  window.scrollTo(0, routeChanged ? 0 : scrollY);
}

function scheduleRender() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    render();
  });
}

window.addEventListener('hashchange', () => {
  lastRoute = null; // hash 变化时回到页面顶部
  render();
});

subscribe(scheduleRender);
render();

// Service Worker：仅在 http(s) 下注册（file:// 直接打开时跳过）
if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch((err) => {
      console.warn('[sw] 注册失败', err);
    });
  });
}
