/**
 * 消息中心的键盘可达性（规范 06 §6.11）+ 按「每一次启动」分组的显示。
 * 键盘这条钉收口前后的差别：`<li onClick>` 时键盘用户没有任何路径标记已读，原生
 * `<Button>` 免费给 Enter/Space。分组这条钉「分隔 + 标出本次」真的渲染出来。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MessageCenterPanel } from "./MessageCenterPanel";
import { MessageCenterButton } from "./MessageCenterButton";
import { useMessageCenterStore } from "./message-center-store";

// vitest globals: false 下 RTL 不会自动 cleanup，需手动注册
afterEach(cleanup);

beforeEach(() => {
  useMessageCenterStore.setState({
    open: true,
    messages: [],
    currentRunId: null,
  });
});

describe("MessageCenterPanel 键盘可达性", () => {
  it("消息行是原生按钮：Enter 也能标记已读（不是只有鼠标点得开）", async () => {
    useMessageCenterStore.getState().push({ kind: "info", title: "标题甲", body: "正文甲" });
    const id = useMessageCenterStore.getState().messages[0]!.id;
    render(<MessageCenterPanel />);

    /* 行本身是按钮：可访问名取行内可见文本（标题 + 正文），
     * 所以按 role 取、再用标题过滤，不依赖实现里的 className。 */
    const row = screen.getByRole("button", { name: /标题甲/ });
    await expect
      .poll(() => document.activeElement?.getAttribute("aria-label"))
      .toBe("关闭消息中心");
    row.focus();
    expect(row).toHaveFocus();

    await userEvent.keyboard("{Enter}");

    expect(useMessageCenterStore.getState().messages.find((m) => m.id === id)?.read).toBe(true);
  });

  it("删除按钮是行的兄弟节点（不嵌在行按钮里 → HTML 合法、也各自可 Tab 到）", () => {
    useMessageCenterStore.getState().push({ kind: "info", title: "标题乙", body: "正文乙" });
    render(<MessageCenterPanel />);

    const row = screen.getByRole("button", { name: /标题乙/ });
    const del = screen.getByRole("button", { name: "删除该消息" });

    expect(row.contains(del)).toBe(false);
  });

  it("删除按钮仍能独立触发（从行按钮里拆出来后事件没丢）", async () => {
    useMessageCenterStore.getState().push({ kind: "info", title: "标题丙", body: "正文丙" });
    render(<MessageCenterPanel />);

    await userEvent.click(screen.getByRole("button", { name: "删除该消息" }));

    expect(useMessageCenterStore.getState().messages).toHaveLength(0);
  });

  it("模态框接管初始焦点，Tab 在首尾循环，Esc 关闭后归还铃铛", async () => {
    useMessageCenterStore.setState({ open: false });
    render(
      <>
        <MessageCenterButton />
        <MessageCenterButton />
        <MessageCenterPanel />
      </>,
    );

    const triggers = screen.getAllByRole("button", { name: /^系统消息/ });
    expect(triggers).toHaveLength(2);
    const trigger = triggers[1]!;
    expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");
    await userEvent.click(trigger);

    const dialog = await screen.findByRole("dialog", { name: "消息中心" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    const close = screen.getByRole("button", { name: "关闭消息中心" });
    const footerClose = screen.getByRole("button", { name: "关闭 (Esc)" });
    await expect.poll(() => document.activeElement).toBe(close);

    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    expect(footerClose).toHaveFocus();
    await userEvent.keyboard("{Tab}");
    expect(close).toHaveFocus();

    await userEvent.keyboard("{Escape}");
    await expect.poll(() => document.activeElement).toBe(trigger);
    expect(screen.queryByRole("dialog", { name: "消息中心" })).toBeNull();
  });

  it("确认中经外部铃铛关闭后，重开不残留确认条", async () => {
    useMessageCenterStore.setState({ open: false });
    useMessageCenterStore.getState().push({ kind: "info", title: "待确认", body: "正文" });
    render(
      <>
        <MessageCenterButton />
        <MessageCenterPanel />
      </>,
    );

    const trigger = screen.getByRole("button", { name: /^系统消息/ });
    await userEvent.click(trigger);
    await userEvent.click(screen.getByRole("button", { name: "清空 1 条" }));
    expect(screen.getByRole("button", { name: "取消" })).toBeTruthy();

    /* 直接触发 store 受控的铃铛开关，覆盖绕过 Dialog onOpenChange 的关闭路径。 */
    fireEvent.click(trigger);
    await expect.poll(() => screen.queryByRole("dialog", { name: "消息中心" })).toBeNull();
    await userEvent.click(trigger);

    expect(screen.getByRole("dialog", { name: "消息中心" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "取消" })).toBeNull();
    expect(screen.getByRole("button", { name: "清空 1 条" })).toBeTruthy();
  });

  it("清空需二次确认：取消保留消息，确认后才清空并显示空态", async () => {
    useMessageCenterStore.getState().push({ kind: "info", title: "故障甲", body: "正文甲" });
    useMessageCenterStore.getState().push({ kind: "offline", title: "故障乙", body: "正文乙" });
    render(<MessageCenterPanel />);

    const clear = screen.getByRole("button", { name: "清空 2 条" });
    await userEvent.click(clear);

    expect(useMessageCenterStore.getState().messages).toHaveLength(2);
    expect(screen.getByText("将永久删除全部 2 条消息，且无法撤销。")).toBeTruthy();
    const cancel = screen.getByRole("button", { name: "取消" });
    await expect.poll(() => document.activeElement).toBe(cancel);

    await userEvent.click(cancel);
    expect(useMessageCenterStore.getState().messages).toHaveLength(2);
    expect(screen.queryByText("将永久删除全部 2 条消息，且无法撤销。")).toBeNull();
    expect(clear).toHaveFocus();

    await userEvent.click(clear);
    await userEvent.click(screen.getByRole("button", { name: "确认清空 2 条" }));

    expect(useMessageCenterStore.getState().messages).toHaveLength(0);
    expect(screen.queryByText("将永久删除全部 2 条消息，且无法撤销。")).toBeNull();
    expect(screen.getByText("暂无系统消息")).toBeTruthy();
  });
});

describe("MessageCenterPanel 按「每一次启动」分组", () => {
  /** 按顺序推几条（最新在后推的会被排到更前，这里直接用 runId 显式表达批次）。 */
  function pushBatch(runId: string | null, titles: Array<string>) {
    for (const title of titles) {
      useMessageCenterStore.getState().push({ kind: "info", title, body: "b", runId });
    }
  }

  it("两次启动之间有分隔头，且标出哪一组是「本次启动」", () => {
    useMessageCenterStore.setState({ currentRunId: "b2b2b2" });
    /* 先推旧的那一批（此刻它在最前），再推新的——新的会被排到最前。 */
    pushBatch("a1a1a1", ["旧组甲"]);
    pushBatch("b2b2b2", ["新组甲"]);
    render(<MessageCenterPanel />);

    expect(screen.getByText("本次启动")).toBeTruthy();
    expect(screen.getByText("上一次启动")).toBeTruthy();
    /* 分隔头带上启动标识，用户能直接拿去和 log/runs/ 下的目录对号。 */
    expect(screen.getByText("a1a1a1")).toBeTruthy();
    expect(screen.getByText("b2b2b2")).toBeTruthy();
  });

  it("没有消息时不出现任何组头（空态仍是「暂无系统消息」，并说明原因）", () => {
    render(<MessageCenterPanel />);
    expect(screen.queryByText("未标记启动")).toBeNull();
    expect(screen.queryByText("本次启动")).toBeNull();
    expect(screen.getByText("暂无系统消息")).toBeTruthy();
    expect(
      screen.getByText("系统还没推送更新、重启或断开事件；这类提示出现后会记在这里。"),
    ).toBeTruthy();
  });

  it("组头带条数（同一次启动里的几条能一眼数出来）", () => {
    useMessageCenterStore.setState({ currentRunId: "b2b2b2" });
    pushBatch("b2b2b2", ["甲", "乙", "丙"]);
    render(<MessageCenterPanel />);
    expect(screen.getByText("· 3 条")).toBeTruthy();
  });

  it("写不出 runId 的消息归「未标记启动」，不并进当前那一组", () => {
    useMessageCenterStore.setState({ currentRunId: "b2b2b2" });
    pushBatch(null, ["老消息"]);
    pushBatch("b2b2b2", ["新消息"]);
    render(<MessageCenterPanel />);

    expect(screen.getByText("本次启动")).toBeTruthy();
    expect(screen.getByText("未标记启动")).toBeTruthy();
  });
});
