/* sequential-await: 用例逐轮 await 以保持断言顺序与桩状态 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";

import { Button } from "./button";
import { Hint, resolveContentsAnchor } from "./hint";
import { TooltipProvider } from "./tooltip";

afterEach(cleanup);

const wrap = (ui: ReactNode) => <TooltipProvider delay={0}>{ui}</TooltipProvider>;

/**
 * `Hint` 是「原生 `title=` → Tooltip」治理线唯一的落点（规范 16 §16.2.3），三件事必须钉住：① 提示真的出得来（否则治理等于把文案删了）；② 点击 / 禁用等原有交互不被 `TooltipTrigger` 的 render 接管吃掉；③ 图标按钮的可访问名（规范 §6.1）在 `title=` 撤掉后仍然在。
 */
/** Base UI 的 tooltip 浮层不带 `role="tooltip"`（也不在 jsdom 里挂
 *  `aria-describedby`），所以按 `data-slot` 取那一层。 */
async function findHintPopup(text: string) {
  const popup = await screen.findByText(text);
  expect(popup.dataset["slot"]).toBe("tooltip-content");
  return popup;
}

describe("Hint", () => {
  it("悬停出提示，文案落在浮层里而不是原生 title 属性上", async () => {
    const user = userEvent.setup();
    render(
      wrap(
        <Hint label="撤销这一步">
          <Button>撤销</Button>
        </Hint>,
      ),
    );
    const btn = screen.getByRole("button", { name: "撤销" });
    expect(btn).not.toHaveAttribute("title");
    await user.hover(btn);
    await findHintPopup("撤销这一步");
  });

  it("label 为空（undefined / 空串 / false）时不出浮层，按钮照常可点", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      wrap(
        <>
          <Hint label={undefined}>
            <Button onClick={onClick}>甲</Button>
          </Hint>
          <Hint label="">
            <Button onClick={onClick}>乙</Button>
          </Hint>
          <Hint label={false}>
            <Button onClick={onClick}>丙</Button>
          </Hint>
        </>,
      ),
    );
    for (const name of ["甲", "乙", "丙"]) {
      await user.hover(screen.getByRole("button", { name }));
      expect(document.querySelector('[data-slot="tooltip-content"]')).toBeNull();
    }
    await user.click(screen.getByRole("button", { name: "甲" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("纯图标按钮：accessibleName 把 label 同步成 aria-label（规范 §6.1）", () => {
    render(
      wrap(
        <Hint accessibleName label="关闭">
          <Button>✕</Button>
        </Hint>,
      ),
    );
    expect(screen.getByRole("button", { name: "关闭" }).textContent).toBe("✕");
  });

  it("wrap 与可访问名是两件事：`wrap` 只多套锚点，不擅自补名（#6089）", () => {
    render(
      wrap(
        <Hint label="为什么不能点" wrap>
          <Button disabled>保存</Button>
        </Hint>,
      ),
    );
    /* 没有 `accessibleName` ⇒ 名字仍是可见文字；`wrap` 不能顺手把它改掉 ——
     * 两个 prop 各管一件事，此前实现里 `wrap` 那条路径另写了一份补名逻辑，
     * 与 `accessibleName` 抢同一个默认值。 */
    const button = screen.getByRole("button", { name: "保存" });
    expect(button).toBeDisabled();
    /* 锚点是 `display: contents`：它是把 trigger 挪出来的一层壳，**不占盒子**
       （换成 inline-flex 会在按钮里多出一份宽度，图标按钮的 padding / gap 全对不上，
       ISSUE #6171）。 */
    const anchor = button.closest("span");
    expect(anchor).not.toBeNull();
    expect(anchor!.className).toContain("contents");
    expect(anchor!.className).not.toContain("inline-flex");
  });

  it("wrapBox 档：锚点换成 inline-flex，子节点的布局类才落得到盒子上（#6171）", () => {
    render(
      wrap(
        <Hint label="稍后重试" wrap wrapBox>
          <Button className="w-full">生成</Button>
        </Hint>,
      ),
    );
    /* `display: contents` 的锚点**不生成盒子** ⇒ 子节点的 `w-full` /
       `flex-1 basis-0` 在它身上不生效，父容器把子节点当独立项各自排布
       （实测：等分分格塌回内容宽，ISSUE #6171）。要拿宽度的子节点走这一档。 */
    const button = screen.getByRole("button", { name: "生成" });
    const anchor = button.closest("span");
    expect(anchor).not.toBeNull();
    expect(anchor!.className).toContain("inline-flex");
    expect(anchor!.className).not.toContain("contents");
  });

  it("wrap + accessibleName：锚点与补名同时成立（禁用按钮也能有名字）", () => {
    render(
      wrap(
        <Hint accessibleName label="关闭" wrap>
          <Button aria-disabled="true">✕</Button>
        </Hint>,
      ),
    );
    expect(screen.getByRole("button", { name: "关闭" }).textContent).toBe("✕");
  });

  it("子元素已自带 aria-label 时不覆盖（调用处是更精确的判断）", () => {
    render(
      wrap(
        <Hint accessibleName label="关闭此面板">
          <Button aria-label="关闭设置">✕</Button>
        </Hint>,
      ),
    );
    expect(screen.getByRole("button", { name: "关闭设置" })).toBeInTheDocument();
  });

  it("默认不补名：有可见文字的按钮不该出现「名字与可见文字不一致」", () => {
    render(
      wrap(
        <Hint label="按该条目配置探测接口连通性">
          <Button>探测</Button>
        </Hint>,
      ),
    );
    expect(screen.getByRole("button", { name: "探测" })).toBeInTheDocument();
  });

  it("onClick / disabled 原样透传到被接管的按钮上", () => {
    const onClick = vi.fn();
    render(
      wrap(
        <Hint label="已跑到默认连线">
          <Button disabled onClick={onClick}>
            重置
          </Button>
        </Hint>,
      ),
    );
    const btn = screen.getByRole("button", { name: "重置" });
    expect(btn).toBeDisabled();
    fireEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("wrap：提示挂到锚点上，禁用按钮也能问出「为什么不能点」", async () => {
    const user = userEvent.setup();
    render(
      wrap(
        <Hint label="先选一条素材" wrap>
          <Button disabled>提取</Button>
        </Hint>,
      ),
    );
    expect(screen.getByRole("button", { name: "提取" })).toBeDisabled();
    await user.hover(screen.getByRole("button", { name: "提取" }).parentElement!);
    await findHintPopup("先选一条素材");
  });

  it("wrap（contents 锚点）：定位锚点解析到壳内真实子元素，而非不生成盒子的 contents 壳", () => {
    /* `display: contents` 的壳 getBoundingClientRect 恒为全 0；Base UI 若直接拿它当
     * 锚点，气泡会被算到视口左上角（实测模式契约「必填 / 可选」悬浮说明落在 (-12, 4)）。
     * 定位锚点须改指壳里有盒子的真实子元素（实测回到按钮上方）。 */
    const shell = document.createElement("span");
    shell.className = "contents";
    const button = document.createElement("button");
    shell.append(button);
    expect(resolveContentsAnchor(shell)).toBe(button);
    expect(resolveContentsAnchor(shell)).not.toBe(shell);
    /* 壳无子元素 / 无壳时安全退化，不抛错。 */
    const emptyShell = document.createElement("span");
    expect(resolveContentsAnchor(emptyShell)).toBe(emptyShell);
    expect(resolveContentsAnchor(null)).toBeNull();
  });

  it("wrap 档把定位锚点交给 TooltipContent，TooltipContent 透传给 Positioner（源级钉住）", () => {
    /* happy-dom 不做布局，断言像素位置只会锁死实现（§16.2.3.16）；这里锁住「锚点
     * 有没有真的传到定位层」这条结构链：Hint → TooltipContent(anchor) → Positioner。
     * 四边是否落在视口内由真实浏览器按宽 / 窄两档验。 */
    const hintSource = readFileSync(path.resolve(__dirname, "hint.tsx"), "utf8");
    const tooltipSource = readFileSync(path.resolve(__dirname, "tooltip.tsx"), "utf8");
    expect(hintSource).toContain("anchor={useContentsAnchor ? contentsAnchor : undefined}");
    expect(tooltipSource).toContain("anchor={anchor}");
  });
});
