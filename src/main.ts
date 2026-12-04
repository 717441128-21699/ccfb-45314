import './styles.css';
import { h } from './app/dom';
import { mountImport } from './app/pages/import-page';
import { mountContour } from './app/pages/contour-page';
import { mountCurve } from './app/pages/curve-page';
import { mountSearch } from './app/pages/search-page';

type RouteKey = '#/import' | '#/contour' | '#/curve' | '#/search';

const NAV: { hash: RouteKey; num: string; label: string }[] = [
  { hash: '#/import', num: '1', label: '照片导入' },
  { hash: '#/contour', num: '2', label: '轮廓提取' },
  { hash: '#/curve', num: '3', label: '剖面曲线' },
  { hash: '#/search', num: '4', label: '分型检索' },
];

const DRUM_ICON =
  '<svg viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">' +
  '<ellipse cx="16" cy="8" rx="11" ry="4.2" fill="#e8cf9a" stroke="#3a2a12" stroke-width="1.6"/>' +
  '<path d="M5 8 C5 14 8 18 10 21 C11.5 23.5 11 26 9 27.5 L23 27.5 C21 26 20.5 23.5 22 21 C24 18 27 14 27 8" fill="#a9824f" stroke="#3a2a12" stroke-width="1.6"/>' +
  '<path d="M10 21 H22" stroke="#3a2a12" stroke-width="1.4"/>' +
  '<path d="M9 27.5 H23" stroke="#3a2a12" stroke-width="2.2" stroke-linecap="round"/>' +
  '<circle cx="16" cy="8" r="2.2" fill="#5d4222"/>' +
  '</svg>';

function buildHeader(): HTMLElement {
  const brand = h(
    'div',
    { class: 'brand' },
    h('div', { class: 'brand-mark', html: DRUM_ICON }),
    h('div', { class: 'brand-text' },
      h('div', { class: 'brand-title' }, '铜鼓形态智能分型系统'),
      h('div', { class: 'brand-sub' }, 'BRONZE DRUM PROFILE · CV + TYPOLOGY'),
    ),
  );
  const nav = h('nav', { class: 'nav-steps', 'aria-label': '主导航' });
  for (const n of NAV) {
    nav.append(
      h(
        'a',
        { class: 'nav-step', href: n.hash, dataset: { route: n.hash } },
        h('span', { class: 'num' }, n.num),
        h('span', { class: 'label' }, n.label),
      ),
    );
  }
  return h('header', { class: 'topbar' }, brand, nav);
}

function buildFooter(): HTMLElement {
  return h(
    'footer',
    { class: 'footer' },
    h('div', {}, '铜鼓侧面照片轮廓提取 · 剖面曲线测量 · 八大类型分型 · 馆藏剖面检索 —— 鼓身分割/轮廓/中轴：OpenCV.js；曲线比较与类型判别：Web Worker；其余：TypeScript'),
    h('div', { style: 'margin-top:4px' }, '合成真值验证覆盖万家坝、石寨山、冷水冲、北流、灵山、麻江、西盟、遵义八型，及正侧/斜拍角度与人物/柱子遮挡。'),
  );
}

const appRoot = document.getElementById('app')!;
appRoot.append(buildHeader());
const view = h('main', { id: 'view' });
appRoot.append(view);
appRoot.append(buildFooter());

const MOUNTERS: Record<RouteKey, (root: HTMLElement) => () => void> = {
  '#/import': mountImport,
  '#/contour': mountContour,
  '#/curve': mountCurve,
  '#/search': mountSearch,
};

let cleanup: (() => void) | null = null;

function currentRoute(): RouteKey {
  const hash = location.hash as RouteKey;
  return MOUNTERS[hash] ? hash : '#/import';
}

function route(): void {
  const key = currentRoute();
  for (const a of document.querySelectorAll<HTMLAnchorElement>('.nav-step')) {
    a.classList.toggle('active', a.dataset.route === key);
  }
  if (cleanup) {
    try {
      cleanup();
    } catch {
      /* ignore */
    }
    cleanup = null;
  }
  view.replaceChildren();
  const pageRoot = h('div', {});
  view.append(pageRoot);
  cleanup = MOUNTERS[key](pageRoot);
  window.scrollTo({ top: 0 });
}

window.addEventListener('hashchange', route);
route();
