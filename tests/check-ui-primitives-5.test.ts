import { describe, expect, test } from "./helpers/ui-primitives-fixtures";

describe("check-ui-primitives.cjs（提交门槛，规范 §16.2.3） · 第 5 部分", () => {
  test("走 adviseOnError 的落点不再被 P34 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/clean-advice.ts",
      [
        'import { adviseOnError } from "~/lib/comfyui/error-advice";',
        "export function advise(err: string): string | null {",
        "  return adviseOnError(err);",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("亲手拼一个画布节点直接阻断（规范 P35）", ({ repo }) => {
    repo.write(
      "src/components/studio/blank-canvas.tsx",
      [
        "export function add(setNodes: SetNodes) {",
        "  setNodes((nds) => [",
        "    ...nds,",
        "    {",
        '      id: "n_1",',
        '      type: "canvasNode",',
        "      position: { x: 0, y: 0 },",
        '      data: defaultData("image"),',
        "    },",
        "  ]);",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P35");
  });

  test("只改 data 的节点更新助手不算 P35（没有 position）", ({ repo }) => {
    repo.write(
      "src/components/studio/blank-node-patch.ts",
      [
        "export function patch(nodes: CanvasNodeType[], id: string) {",
        '  return nodes.map((n) => (n.id === id ? { ...n, type: "canvasNode" } : n));',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("走 placeCanvasNode 的落点不再被 P35 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/clean-canvas.tsx",
      [
        'import { placeCanvasNode } from "~/lib/project-canvas/canvas-helpers";',
        "export function add(setNodes: SetNodes, flow: Flow) {",
        "  setNodes((nds) =>",
        '    placeCanvasNode({ nodes: nds, flow, data: defaultData("image") }),',
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P36 / P37 / P38：本批三条硬闸（规范 §16.2.4.39 ~ §16.2.4.41）────
   * 三条都按**形态**取锚点，且都**必须同时满足两个条件** —— 单数其中一半会把界面上无处不在的合法写法
   * （左内边距 / 条件渲染 / 当前选中项 / 只读几何）算进来。每条都配反面用例，且都用「先回放改造前的落点」
   * 验过判据真抓得住（判据漏掉更差的那一半，被拦下的就永远只是合规者）。 */

  test("手写「树的缩进档 + 子行集合容器」直接阻断（规范 P36）", ({ repo }) => {
    repo.write(
      "src/components/studio/tree-view.tsx",
      [
        "const isOpen = expanded[parent];",
        "export function Tree() {",
        "  return (",
        "    <div>",
        "      {isOpen && (",
        '        <div className="mt-1 ml-3 space-y-1 border-l-2 border-dashed py-1 pl-3">',
        "          {subs.map((s) => (",
        "            <Row key={s.id} />",
        "          ))}",
        "        </div>",
        "      )}",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P36");
  });

  test("只有左内边距、没有引导线不算 P36（卡片内边距到处都是）", ({ repo }) => {
    repo.write(
      "src/components/studio/card.tsx",
      [
        "export function Card({ open }: { open: boolean }) {",
        "  return (",
        "    <div>",
        '      {open && <div className="ml-3 pl-3">内容</div>}',
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("只有引导线、没有展开判据不算 P36（静态缩进列表是合法形态）", ({ repo }) => {
    repo.write(
      "src/components/studio/static-list.tsx",
      [
        "export function List({ items }: { items: string[] }) {",
        "  return (",
        '    <ul className="ml-3 border-l-2 border-dashed pl-3">',
        "      {items.map((i) => (",
        "        <li key={i}>{i}</li>",
        "      ))}",
        "    </ul>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("走 TreeChildren 的落点不再被 P36 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/tree-clean.tsx",
      [
        'import { TreeChildren } from "~/components/ui/tree-rows";',
        "export function Tree({ isOpen, subs }: Props) {",
        "  return (",
        "    <div>",
        "      {isOpen && (",
        "        <TreeChildren depth={1}>",
        "          {subs.map((s) => (",
        "            <Row key={s.id} />",
        "          ))}",
        "        </TreeChildren>",
        "      )}",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("自写「某一条在忙」的执行态直接阻断（规范 P37）", ({ repo }) => {
    repo.write(
      "src/components/workshop/busy-list.tsx",
      [
        "export function List({ items, busyId }: Props) {",
        "  return (",
        "    <ul>",
        "      {items.map((item) => (",
        "        <li key={item.id} data-busy={busyId === item.id} />",
        "      ))}",
        "    </ul>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P37");
  });

  test("控制器里声明的忙碌位也计 P37（声明与比较可能分处两个文件）", ({ repo }) => {
    repo.write(
      "src/components/workshop/hooks/use-thing.ts",
      [
        'import { useState } from "react";',
        "export function useThing() {",
        "  const [polishBusyId, setPolishBusyId] = useState<string | null>(null);",
        "  return { polishBusyId, setPolishBusyId };",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P37");
  });

  test("「当前选中项」不算 P37（useState<string|null> 到处都是合法写法）", ({ repo }) => {
    repo.write(
      "src/components/studio/selection.tsx",
      [
        "export function Menu({ items, activeId }: Props) {",
        "  return (",
        "    <ul>",
        "      {items.map((item) => (",
        "        <li key={item.id} data-active={activeId === item.id} />",
        "      ))}",
        "    </ul>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("走 useItemAction 的落点不再被 P37 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/workshop/busy-clean.tsx",
      [
        'import { useItemAction } from "~/components/ui/use-item-action";',
        "export function List({ items }: Props) {",
        "  const action = useItemAction(items.map((i) => i.id));",
        "  return (",
        "    <ul>",
        "      {items.map((item) => (",
        "        <li key={item.id} data-busy={action.isBusy(item.id)} />",
        "      ))}",
        "    </ul>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("手写两个 rect 相减的面板内偏移直接阻断（规范 P38）", ({ repo }) => {
    repo.write(
      "src/components/studio/scroll-to.ts",
      [
        "export function scrollToRow(panel: HTMLElement, row: HTMLElement) {",
        "  const top = row.getBoundingClientRect().top - panel.getBoundingClientRect().top;",
        "  panel.scrollTop = Math.max(0, panel.scrollTop + top - 8);",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P38");
  });

  test("按行数估行高也计 P38（除数为 0 时给出 Infinity）", ({ repo }) => {
    repo.write(
      "src/components/studio/jump-line.ts",
      [
        "export function jumpToLine(el: HTMLTextAreaElement, line: number, lines: string[]) {",
        "  const lineHeight = el.scrollHeight / lines.length;",
        "  el.scrollTo({ top: line * lineHeight });",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P38");
  });

  test("自己接 ResizeObserver 量盒子也计 P38（量测接线各写一遍）", ({ repo }) => {
    repo.write(
      "src/components/studio/measure.ts",
      [
        "export function useSize(el: HTMLElement, set: (s: Size) => void) {",
        "  const sync = () => {",
        "    const rect = el.getBoundingClientRect();",
        "    set((prev) =>",
        "      prev.width === rect.width ? prev : { width: rect.width },",
        "    );",
        "  };",
        "  sync();",
        "  const observer = new ResizeObserver(sync);",
        "  observer.observe(el);",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P38");
  });

  test("只读尺寸不写（对齐检查）不算 P38（更差的一半是先减了再滚）", ({ repo }) => {
    repo.write(
      "src/components/studio/audit.ts",
      [
        "export function overlaps(a: HTMLElement, b: HTMLElement) {",
        "  const ra = a.getBoundingClientRect();",
        "  const rb = b.getBoundingClientRect();",
        "  return ra.bottom > rb.top && ra.top < rb.bottom;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("用 ResizeObserver 观测内容变化不算 P38（React Flow 的约定用法）", ({ repo }) => {
    repo.write(
      "src/components/studio/wire-flow.ts",
      [
        "export function watchNode(el: HTMLElement, update: () => void) {",
        "  const observer = new ResizeObserver(() => update());",
        "  observer.observe(el);",
        "  return () => observer.disconnect();",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("走 offsetWithin 的落点不再被 P38 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/scroll-clean.ts",
      [
        'import { offsetWithin } from "~/lib/dom-rect";',
        "export function scrollToRow(panel: HTMLElement, row: HTMLElement) {",
        "  const top = offsetWithin(row, panel);",
        "  if (top === null) return;",
        "  panel.scrollTop = Math.max(0, panel.scrollTop + top - 8);",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P39 / P40 / P41：本批三条硬闸（规范 §16.2.4.42 ~ §16.2.4.44）────
   * 三条同样按**形态**取锚点，且都排除了「形态相近、语义不同」的合法写法：P39 排除帧循环（`step` 自递归采样器，
   * 不是「等一帧」）；P40 排除出口自身实现与「纯编排 / 域转发」两层；P41 排除字段级校验（`BodySchema` 那类域
   * 判据）与出口自身。每条都配反面用例。 */

  test("裸写 requestAnimationFrame 调度直接阻断（规范 P39）", ({ repo }) => {
    repo.write(
      "src/components/studio/after-frame.ts",
      [
        "export function recenter(el: HTMLElement) {",
        "  requestAnimationFrame(() => {",
        '    el.scrollIntoView({ block: "nearest" });',
        "  });",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P39");
  });

  test("帧循环（回调里再次 rAF 自己）不算 P39（那是采样器，不是等一帧）", ({ repo }) => {
    repo.write(
      "src/components/studio/hooks/fixture-use-fps.ts",
      [
        "export function useFps() {",
        "  let raf = 0;",
        "  const tick = (now: number) => {",
        "    sample(now);",
        "    raf = requestAnimationFrame(tick);",
        "  };",
        "  raf = requestAnimationFrame(tick);",
        "  return () => cancelAnimationFrame(raf);",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
    expect(output).toContain("0 处");
  });
});
