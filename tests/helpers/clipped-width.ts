/**
 * 「这段文字被容器截断了」的**量宽替身**（硬规则 24：同一段样板被抄进 N 个用例文件
 * 时抽共享实现体）。
 *
 * jsdom / happy-dom 不做布局，`scrollWidth` / `clientWidth` 恒为 0 ——
 * `~/components/ui/truncated-text` 的 `isClipped()` 因此**永远落在「没截断」那一侧**，
 * 想要「真截断」那条分支的用例只能自己桩。桩必须挂在 `HTMLElement.prototype` 上
 * （不依赖 happy-dom 把 getter 挂在哪一级原型），并且**只对点名的那段文字生效**：
 * 一刀切成「所有元素都截断 / 都不截断」会把同一次渲染里别的判据一起改掉。
 *
 * 用法（`afterEach` 里必须 `restoreClippedWidthStubs()`）：
 *
 * ```ts
 * commitClippedWidthStubs();              // 挂桩
 * stubClippedWidth("甲", 240, 100);       // textContent === "甲" 的那个元素算被截断
 * ```
 *
 * 为什么要两跳：桩的 getter 在**调用时刻**才读「哪段文字算截断」，所以先挂桩再点名，
 * 用例中途换目标也不用重挂。getter 里的 `this` 是量宽的那个元素，函数按 `this` 判身份。
 */
import { afterEach } from "vitest";

/** 桩的读数：内容宽 > 容器宽 1px 以上才算截断（与 `isClipped` 的容差同一口径）。 */
const CLIPPED_SCROLL_WIDTH = 240;
const CLIPPED_CLIENT_WIDTH = 100;

const WIDTH_STUBS = ["scrollWidth", "clientWidth"] as const;

/** 原型上被替换掉的原始描述符；`restore` 时逐个放回（没挂过桩的元素不受影响）。 */
const originalDescriptors = new Map<string, PropertyDescriptor | undefined>();

/** 「哪段文字算被截断」——按 `textContent` 认元素，默认空集（= 谁都不截断）。 */
let clippedTexts = new Set<string>();

let installed = false;

/** 挂桩（幂等）：只挂一次，重复调用不会把已被替换的描述符当成「原始」再存一遍。 */
export function commitClippedWidthStubs() {
  if (installed) {
    return;
  }
  installed = true;
  for (const name of WIDTH_STUBS) {
    if (!originalDescriptors.has(name)) {
      originalDescriptors.set(name, Object.getOwnPropertyDescriptor(HTMLElement.prototype, name));
    }
  }
  Object.defineProperty(HTMLElement.prototype, "scrollWidth", {
    configurable: true,
    get(this: HTMLElement) {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      return clippedTexts.has(this.textContent ?? "") ? CLIPPED_SCROLL_WIDTH : 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get(this: HTMLElement) {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      return clippedTexts.has(this.textContent ?? "") ? CLIPPED_CLIENT_WIDTH : 0;
    },
  });
}

/** 点名「这段文字的容器装不下它」；不点名的一律按放得下处理。 */
export function stubClippedWidth(text: string) {
  clippedTexts = new Set([...clippedTexts, text]);
}

/** 还原原型描述符并清空点名表（`afterEach` 里调，别让桩漏到下一份用例）。 */
export function restoreClippedWidthStubs() {
  for (const name of WIDTH_STUBS) {
    const original = originalDescriptors.get(name);
    if (original) {
      Object.defineProperty(HTMLElement.prototype, name, original);
    } else {
      Reflect.deleteProperty(HTMLElement.prototype, name);
    }
  }
  originalDescriptors.clear();
  clippedTexts = new Set();
  installed = false;
}

/* 漏了 `afterEach` 的现场由这里兜住：桩挂在原型上，漏还原会把同进程后续用例的布局
 * 读数一起改掉（vitest 同一 project 里多份文件共用 worker）。各用例自己的
 * `afterEach` 照旧能先跑 —— 这一条只保证「至少有一次还原」。 */
afterEach(restoreClippedWidthStubs);
