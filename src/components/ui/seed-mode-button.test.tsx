// @vitest-environment jsdom
/* 为何不留在 DOM 档默认的 happy-dom（本档的例外，口径见规范 §11.17）：与 `option-list-popover.test.tsx` 同因（同一个 base-ui popover 栈的 `getAnimations` 时钟差异）—— happy-dom 不推进动画时钟 ⇒ `useAnimationsFinished` 不 settle ⇒ 面板不卸载，「点选项即收起」那一条永远读到还开着的浮层。 */
/** 「控件后行为」面板的行为回归（ISSUE #349 / #672）。
 * 这个面板曾经自搓过一整套浮层（createPortal + placeFloating 视口翻转 + 遮罩 + 手写 Esc），于是「翻上翻下」「收边」「滚动重定位」「Esc 关闭」四处语义在库里有第二份实现。按规范 16 §16.2.3 P2 收拢到 `ui/popover` 后，定位与关闭不再由本组件负责 —— 那是 base-ui 的 Positioner / Root 的契约（自有上游测试），本文件因此不再断言 `style.top` 这类派生的像素值（旧断言正是「把基元的实现细节当成自己的契约」，基元一换就整片失效）。
 * 现在锁定的是本组件自己欠的语义：四个选项、选中态、点击即回调且关面板。 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { SeedModeButton, SeedModeFormDisabledContext } from "./seed-mode-button";

afterEach(cleanup);

/** 本用例只验渲染，选中回调无副作用。 */
function noop(): void {
  /* 故意留空 */
}

describe("SeedModeButton", () => {
  it("触发器显示当前模式的中文标签", () => {
    render(<SeedModeButton mode="increment" onPick={noop} />);
    const trigger = screen.getByRole("button", { name: "递增值" });
    expect(trigger).toHaveTextContent("递增值");
    expect(trigger).not.toHaveAttribute("title");
  });

  it("未指定模式时如实显示「未设定」，不承诺一个不会下发的档位", () => {
    /* 显示必须与下发同一口径：下发侧对未设定的处理是「不覆盖，按工作流模板自带的
     * control_after_generate 原样下发」。缺省回退「固定值」会让作者看到固定值、
     * 请求里却是模板的 randomize。 */
    render(<SeedModeButton mode={undefined} onPick={noop} />);
    expect(screen.getByRole("button", { name: "未设定" })).toHaveTextContent("未设定");
  });

  it("点开面板后给出四个模式，且当前项带 aria-selected", () => {
    render(<SeedModeButton mode="random" onPick={noop} />);
    fireEvent.click(screen.getByRole("button", { name: "随机值" }));

    /* 触发器自身也带当前标签，故按 `aria-selected` 数选项（P1 判据口径：
       选项行是 `<Button role="option">`）。 */
    const options = screen.getAllByRole("option");
    expect(options.map((element) => element.textContent.slice(0, 3))).toEqual([
      "固定值",
      "递增值",
      "递减值",
      "随机值",
    ]);
    const selected = options.filter((element) => element.getAttribute("aria-selected") === "true");
    expect(selected).toHaveLength(1);
    expect(selected[0]).toHaveTextContent("随机值");
  });

  it("未指定模式时打开面板：四个选项都未选中（与触发器的「未设定」一致）", () => {
    render(<SeedModeButton mode={undefined} onPick={noop} />);
    fireEvent.click(screen.getByRole("button", { name: "未设定" }));

    const options = screen.getAllByRole("option");
    const selected = options.filter((element) => element.getAttribute("aria-selected") === "true");
    expect(selected).toHaveLength(0);
  });

  it("点选项即回调并收起面板", () => {
    const onPick = vi.fn();
    render(<SeedModeButton mode="fixed" onPick={onPick} />);
    fireEvent.click(screen.getByRole("button", { name: "固定值" }));

    fireEvent.click(screen.getByText("递减值"));

    expect(onPick).toHaveBeenCalledWith("decrement");
    /* 面板收了：选项文案不再留在文档里。 */
    expect(screen.queryByText("递减值")).toBeNull();
  });
});

describe("SeedModeButton 只读态（编辑对外参数的宿主卡片）", () => {
  it("disabled：仍念得出当前档位，但不再是按钮、点不出浮层", () => {
    render(<SeedModeButton disabled mode="random" onPick={noop} />);
    expect(screen.getByText("随机值")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("表单上下文整档禁用：同样落只读（DynamicWorkflowForm 整表单注入，不逐层传参）", () => {
    render(
      <SeedModeFormDisabledContext.Provider value>
        <SeedModeButton mode="fixed" onPick={noop} />
      </SeedModeFormDisabledContext.Provider>,
    );
    expect(screen.getByText("固定值")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("disabled 仍与可点档同刻度（h-7），布局不因只读而错位", () => {
    render(<SeedModeButton disabled mode="fixed" onPick={noop} />);
    const chip = screen.getByText("固定值");
    expect(chip.className).toMatch(/\bh-7\b/);
  });
});

describe("SeedModeButton 刻度（ISSUE #5665）", () => {
  it("触发器与步进器同高（h-7 = 28px），不再由 11px 字自己撑成 17px", () => {
    render(<SeedModeButton mode="fixed" onPick={noop} />);
    const trigger = screen.getByRole("button", { name: "固定值" });
    /* 用户现场：「控件后行为那块高度偏小、固定值文本几乎紧贴着边框」。根因是
       `h-auto + py-0` —— 17px 的盒子里塞 11px 字，字腔上下只剩 3px。 */
    expect(trigger.className).toMatch(/\bh-7\b/);
    expect(trigger.className).not.toMatch(/\bh-auto\b/);
    /* `py-*` 一并去掉：高度由刻度给，再叠内边距会把盒子顶到 28px 以上，
       又会与左边 28px 的步进器错开。 */
    expect(trigger.className).not.toMatch(/\bpy-/);
  });

  it("左右内边距 8px，文字不贴边框", () => {
    render(<SeedModeButton mode="fixed" onPick={noop} />);
    const trigger = screen.getByRole("button", { name: "固定值" });
    expect(trigger.className).toMatch(/\bpx-2\b/);
  });
});
