// 极简 DOM 构建辅助（避免引入框架）。

export type Child = Node | string | number | false | null | undefined;
// props 允许任意 DOM 属性/属性字符串（style 传字符串、aria-*、tabindex、html 等），运行时逐一处理
export type HProps = Record<string, any>;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: HProps = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') el.className = value as string;
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key === 'on') {
      for (const [evt, fn] of Object.entries(value as Record<string, EventListener>)) el.addEventListener(evt, fn);
    } else if (key === 'html') el.innerHTML = value as string;
    else if (key in el) {
      try {
        (el as any)[key] = value;
      } catch {
        el.setAttribute(key, String(value));
      }
    } else {
      el.setAttribute(key, String(value));
    }
  }
  for (const child of children.flat()) {
    if (child === false || child === null || child === undefined) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

export function clear(el: HTMLElement): void {
  el.replaceChildren();
}

export function svg(tag: string, attrs: Record<string, string | number>, ...children: Child[]): SVGElement {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  for (const child of children.flat()) {
    if (child === false || child === null || child === undefined) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

export function fmtPct(x: number, digits = 1): string {
  return (x * 100).toFixed(digits) + '%';
}
