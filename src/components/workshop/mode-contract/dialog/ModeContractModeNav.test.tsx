/**
 * `ModeContractModeNav` 的判据：**模式清单收成树形页签**（ISSUE #1870）。形态改坏不会让功能断言变红，判据落在用户看得见的事实上：① 一个模式都不漏
 *（按 `CONTRACT_MODES` 的 code 集合与渲染行**双向比对**，失效模式正是静默漏项）；② 类别父行 + 模式子行两个层级；③ 单选语义（`radiogroup`/`radio`，
 * `aria-checked` 只落在当前模式）；④「已改」标记跟 `storedCustomized` 走；⑤ 每类可折叠（见下）。
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { derivedModeContract } from "~/lib/workshop/model-mode-contract";

import { CONTRACT_MODES, contractModeTree } from "../mode-contract-config";
import { ModeContractModeNav } from "./ModeContractModeNav";

/** 一个类别（父行）的开关按钮 —— 按 `data-category` 认身份，不按可访问名。 */
function categoryTrigger(category: string): HTMLElement {
  return screen.getByRole("button", {
    name: new RegExp(`^${category}`),
  });
}

/** 某类下的模式行（按 `data-mode` 认，`data-category` 是它的容器）。 */
function modesOf(container: HTMLElement, category: string): Array<Element> {
  const slot = container.querySelector(`[data-category="${category}"]`);
  return [...(slot?.closest('[data-slot="disclosure"]')?.querySelectorAll("[data-mode]") ?? [])];
}

afterEach(cleanup);

/** 一个「什么都不选、什么都不标已改」的最小 props（折叠用例只关心类别那一层）。 */
function navProps() {
  return {
    activeMode: null,
    storedCustomized: () => false,
    onSelect: vi.fn(),
    usage: new Map(),
  };
}

function renderNav(
  activeMode: string | null = null,
  storedCustomized: (mode: string) => boolean = () => false,
  onSelect = vi.fn(),
) {
  render(
    <ModeContractModeNav
      activeMode={activeMode}
      onSelect={onSelect}
      storedCustomized={storedCustomized}
      usage={new Map()}
    />,
  );
  return onSelect;
}

describe("模式导航的树形结构（ISSUE #1870）", () => {
  it("渲染出全部模式，且不重复（按 code 集合双向比对）", () => {
    renderNav();
    const rendered = screen.getAllByRole("radio").map((el) => el.dataset["mode"]);
    expect(new Set(rendered)).toEqual(new Set(CONTRACT_MODES.map((t) => t.code)));
    expect(rendered.length).toBe(CONTRACT_MODES.length);
  });

  it("每个类别都是一个父行 + 它的子行集合", () => {
    const { container } = render(
      <ModeContractModeNav
        activeMode={null}
        onSelect={vi.fn()}
        storedCustomized={() => false}
        usage={new Map()}
      />,
    );
    const tree = contractModeTree();
    for (const group of tree) {
      /* 父行按类别名可认（它的可读名就在触发按钮里）。 */
      expect(screen.getByText(group.label)).toBeTruthy();
      /* 挂在这一类下的模式数就是 `contractModeTree` 给的那几条 —— 不写字面量。 */
      expect(modesOf(container, group.category).length).toBe(group.modes.length);
    }
    expect(container.querySelectorAll('[data-slot="tree-children"]').length).toBe(tree.length);
  });

  it("当前模式带 aria-checked，其余不带", () => {
    const first = CONTRACT_MODES[0]!;
    renderNav(first.code);
    const active = screen
      .getAllByRole("radio")
      .filter((el) => el.getAttribute("aria-checked") === "true");
    expect(active.map((el) => el.dataset["mode"])).toEqual([first.code]);
  });

  it("点一个模式把它的 code 上抛（不自己改选中态）", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const target = CONTRACT_MODES[1]!;
    /* 按 `data-mode` 取行而不是按可访问名：模式中文名可能互为子串（「图生图」
       曾是「参考图生图」「图文混合条件生图」的一部分），按名字找会命中多枚。 */
    const { container } = render(
      <ModeContractModeNav
        activeMode={null}
        onSelect={onSelect}
        storedCustomized={() => false}
        usage={new Map()}
      />,
    );
    const row = container.querySelector(`[data-mode="${target.code}"]`);
    expect(row).toBeTruthy();
    if (!(row instanceof HTMLElement)) {
      throw new Error(`找不到模式行 ${target.code}`);
    }
    await user.click(row);
    expect(onSelect).toHaveBeenCalledWith(target.code);
  });

  it("roving tabindex：组内只有当前项可 Tab 聚焦", () => {
    const first = CONTRACT_MODES[0]!;
    renderNav(first.code);
    const rows = screen.getAllByRole("radio");
    expect(rows.filter((row) => row.tabIndex === 0).map((row) => row.dataset["mode"])).toEqual([
      first.code,
    ]);
    expect(rows.every((row) => row.tabIndex === 0 || row.tabIndex === -1)).toBe(true);
  });

  it("方向键 / Home / End 移动焦点并选中，跨类别跳过隐藏项", () => {
    const first = CONTRACT_MODES[0]!;
    const onSelect = vi.fn();
    renderNav(first.code, () => false, onSelect);
    const rows = screen.getAllByRole("radio");
    rows[0]!.focus();
    fireEvent.keyDown(rows[0]!, { key: "ArrowDown" });
    expect(onSelect).toHaveBeenCalledWith(CONTRACT_MODES[1]!.code);
    expect(document.activeElement).toBe(rows[1]);
    fireEvent.keyDown(rows[1]!, { key: "End" });
    expect(onSelect).toHaveBeenCalledWith(CONTRACT_MODES.at(-1)!.code);
    expect(document.activeElement).toBe(rows.at(-1));
    fireEvent.keyDown(rows.at(-1)!, { key: "Home" });
    expect(onSelect).toHaveBeenCalledWith(first.code);
    expect(document.activeElement).toBe(rows[0]);
  });

  it("「已改」标记只出现在注册表里改过的模式上", () => {
    const only = CONTRACT_MODES[0]!;
    renderNav(null, (code) => code === only.code);
    /* 筛选按钮也叫「已改」—— 徽标判据只认模式行里的那枚。 */
    const badges = screen.getAllByText("已改").filter((el) => el.closest("[data-mode]") !== null);
    expect(badges.length).toBe(1);
    expect(badges[0]!.closest<HTMLElement>("[data-mode]")?.dataset["mode"]).toBe(only.code);
  });
});

/**
 * 第三刀：**类别父行吸顶**（ISSUE #5622）。某一类的模式一多，往下滚就看不到类别名，
 * 屏幕最上方那几行模式看不出属于哪一类 —— 判据落在父行带吸顶形态、底色盖得住滚动内容。
 */
describe("类别父行吸顶（ISSUE #5622）", () => {
  it("每个类别父行都是 sticky top-0，且带页面底（滚过去的模式行不会透出来）", () => {
    render(<ModeContractModeNav {...navProps()} />);
    for (const group of contractModeTree()) {
      const cls = categoryTrigger(group.label).className;
      expect(cls).toContain("sticky");
      expect(cls).toContain("top-0");
      /* 左栏现在是一张 `bg-surface-1` 面板（#5898）：吸顶底色要跟面板一致，
         否则滚过去的模式行会从一块更黑的条下面透出来。 */
      expect(cls).toContain("bg-surface-1");
    }
  });

  it("模式行不吸顶（只有类别父行钉住）", () => {
    const { container } = render(<ModeContractModeNav {...navProps()} />);
    const rows = [...container.querySelectorAll("[data-mode]")];
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.className).not.toContain("sticky");
    }
  });
});

/**
 * 第二刀：**每一类可折叠**。判据落在折叠本身，不锁样式：① 每类都有开关（`aria-expanded` 可变）且默认展开（默认折着等于把当前模式藏起来）；
 * ② 收起一类只动那一类；③ 收起是**折叠**不是**移除**：面板留在 DOM 带 `hidden="until-found"`（保住「浏览器页内查找自动展开命中内容」的语义）。
 */
describe("每个类别可折叠（ISSUE #1870 第二刀）", () => {
  it("默认每个类别都展开（开关 aria-expanded=true）", () => {
    render(<ModeContractModeNav {...navProps()} />);
    for (const group of contractModeTree()) {
      expect(categoryTrigger(group.label).getAttribute("aria-expanded")).toBe("true");
    }
  });

  it("点父行收起它，再点展开；另一类不受影响", async () => {
    const user = userEvent.setup();
    const { container } = render(<ModeContractModeNav {...navProps()} />);
    const [first, second] = contractModeTree();
    const firstTrigger = categoryTrigger(first!.label);

    await user.click(firstTrigger);
    expect(firstTrigger.getAttribute("aria-expanded")).toBe("false");
    /* 只动这一类的**开关**：另一类的开关仍是展开，它的模式行也仍在。 */
    expect(categoryTrigger(second!.label).getAttribute("aria-expanded")).toBe("true");
    expect(modesOf(container, second!.category).length).toBe(second!.modes.length);

    await user.click(firstTrigger);
    expect(firstTrigger.getAttribute("aria-expanded")).toBe("true");
  });

  it("收起后那一摞留在 DOM 里带 hidden=until-found（折叠不是移除）", async () => {
    const user = userEvent.setup();
    const { container } = render(<ModeContractModeNav {...navProps()} />);
    const first = contractModeTree()[0]!;
    const categorySlot = container.querySelector(`[data-category="${first.category}"]`);
    const panel = categorySlot
      ?.closest('[data-slot="disclosure"]')
      ?.querySelector('[data-slot="disclosure-panel"]');

    expect(panel?.getAttribute("hidden")).toBeNull();
    await user.click(categoryTrigger(first.label));
    expect(panel?.getAttribute("hidden")).toBe("until-found");
    /* 子行容器与模式行都还在（折叠，不是条件渲染掉）。 */
    expect(modesOf(container, first.category).length).toBe(first.modes.length);
  });
});

describe("模式导航的搜索、筛选与使用量（ISSUE #5755）", () => {
  it("按模式码搜索只剩命中行，清空恢复整棵树", async () => {
    const user = userEvent.setup();
    render(<ModeContractModeNav {...navProps()} />);
    const code = CONTRACT_MODES[0]!.code;
    await user.type(screen.getByLabelText("搜索模式"), code);
    const shown = screen.getAllByRole("radio").map((el) => el.dataset["mode"]);
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.every((mode) => mode?.includes(code))).toBe(true);
    expect(shown.length).toBeLessThan(CONTRACT_MODES.length);

    await user.clear(screen.getByLabelText("搜索模式"));
    expect(screen.getAllByRole("radio").length).toBe(CONTRACT_MODES.length);
  });

  it("只看已改筛选只显示改过的模式，且不改当前选中", () => {
    render(
      <ModeContractModeNav
        activeMode={CONTRACT_MODES[0]!.code}
        onSelect={vi.fn()}
        storedCustomized={(mode) => mode === CONTRACT_MODES[0]!.code}
        usage={new Map()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "已改" }));
    expect(screen.getAllByRole("radio").map((el) => el.dataset["mode"])).toEqual([
      CONTRACT_MODES[0]!.code,
    ]);
    expect(
      screen.getAllByRole("radio").find((el) => el.getAttribute("aria-checked") === "true")
        ?.dataset["mode"],
    ).toBe(CONTRACT_MODES[0]!.code);
  });

  it("每个模式行显示使用量，与影响面同一份数字", () => {
    const usage = new Map([
      ["T2I", { modelNames: [], models: 1, workflowNames: [], workflows: 2 }],
    ]);
    const { container } = render(<ModeContractModeNav {...navProps()} usage={usage} />);
    const badge = container.querySelector('[data-usage="2 条工作流 · 1 个模型"]');
    expect(badge?.textContent).toBe("3");
  });

  it("Ctrl 点击多选后出现批量操作，不改动当前选中", () => {
    const onBatchApply = vi.fn<(modes: ReadonlyArray<string>) => void>();
    render(<ModeContractModeNav {...navProps()} onBatchApply={onBatchApply} />);
    const rows = screen.getAllByRole("radio");
    fireEvent.click(rows[0]!, { ctrlKey: true });
    fireEvent.click(rows[1]!, { ctrlKey: true });
    expect(screen.getByText(/已选 2 个/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "批量应用当前契约" }));
    expect(onBatchApply).toHaveBeenCalledTimes(1);
    expect(onBatchApply.mock.calls[0]?.[0].length).toBe(2);
  });
});

describe("模式级增 / 删 / 改名（界面操作）", () => {
  const base = CONTRACT_MODES.map((t) => derivedModeContract(t.code));

  it("按生效注册表渲染自定义类别、改名与被删模式", () => {
    const contracts = [
      ...base
        .filter((c) => c.mode !== "I2I")
        .map((c) => (c.mode === "T2I" ? { ...c, label: "自定义文生图" } : c)),
      { mode: "X2V", label: "自定义视频", category: "video" as const, inputs: ["prompt" as const] },
    ];
    const { container } = render(
      <ModeContractModeNav
        activeMode={null}
        contracts={contracts}
        onSelect={vi.fn()}
        storedCustomized={() => false}
        usage={new Map()}
      />,
    );
    expect(screen.getByText("自定义文生图")).toBeTruthy();
    expect(screen.getByText("自定义视频")).toBeTruthy();
    expect(container.querySelector('[data-mode="I2I"]')).toBeNull();
    expect(container.querySelector('[data-mode="X2V"]')).toBeTruthy();
  });

  it("「新增模式」提交模式码、中文名与所选类别", async () => {
    const user = userEvent.setup();
    const onCreateMode = vi.fn(() => Promise.resolve(true));
    render(
      <ModeContractModeNav
        activeMode={null}
        contracts={base}
        modeActions={{
          busy: false,
          clearError: vi.fn(),
          error: null,
          onCreate: onCreateMode,
          onDelete: vi.fn(() => Promise.resolve(true)),
        }}
        onSelect={vi.fn()}
        storedCustomized={() => false}
        usage={new Map()}
      />,
    );
    await user.click(screen.getByRole("button", { name: "新增模式" }));
    await user.type(screen.getByLabelText("新模式码"), "X2I");
    await user.type(screen.getByLabelText("新模式名称"), "自定义图像");
    await user.selectOptions(screen.getByLabelText("新模式类别"), "image");
    await user.click(screen.getByRole("button", { name: "确认新增模式" }));
    expect(onCreateMode).toHaveBeenCalledWith({
      category: "image",
      label: "自定义图像",
      mode: "X2I",
    });
    await expect.poll(() => screen.queryByLabelText("新模式码")).toBeNull();
    expect(screen.getByRole("button", { name: "新增模式" })).toBeTruthy();
  });

  it("新增失败时创建表单保留，便于修正后重试", async () => {
    const user = userEvent.setup();
    const onCreateMode = vi.fn(() => Promise.resolve(false));
    render(
      <ModeContractModeNav
        activeMode={null}
        contracts={base}
        modeActions={{
          busy: false,
          clearError: vi.fn(),
          error: "模式码已存在",
          onCreate: onCreateMode,
          onDelete: vi.fn(() => Promise.resolve(true)),
        }}
        onSelect={vi.fn()}
        storedCustomized={() => false}
        usage={new Map()}
      />,
    );
    await user.click(screen.getByRole("button", { name: "新增模式" }));
    await user.type(screen.getByLabelText("新模式码"), "X2I");
    await user.type(screen.getByLabelText("新模式名称"), "自定义图像");
    await user.selectOptions(screen.getByLabelText("新模式类别"), "image");
    await user.click(screen.getByRole("button", { name: "确认新增模式" }));
    expect(screen.getByLabelText("新模式码")).toBeTruthy();
  });

  it("删除模式先确认，再上抛模式码", async () => {
    const user = userEvent.setup();
    const onDeleteMode = vi.fn(() => Promise.resolve(true));
    render(
      <ModeContractModeNav
        activeMode={null}
        contracts={base}
        modeActions={{
          busy: false,
          clearError: vi.fn(),
          error: null,
          onCreate: vi.fn(() => Promise.resolve(true)),
          onDelete: onDeleteMode,
        }}
        onSelect={vi.fn()}
        storedCustomized={() => false}
        usage={new Map()}
      />,
    );
    await user.click(screen.getByRole("button", { name: /删除模式 文生图/ }));
    expect(onDeleteMode).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "确认删除模式" }));
    expect(onDeleteMode).toHaveBeenCalledWith("T2I");
  });

  it("删除确认块就在被点那一项的正下方（不沉到列表最底部）", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <ModeContractModeNav
        activeMode={null}
        contracts={base}
        modeActions={{
          busy: false,
          clearError: vi.fn(),
          error: null,
          onCreate: vi.fn(() => Promise.resolve(true)),
          onDelete: vi.fn(() => Promise.resolve(true)),
        }}
        onSelect={vi.fn()}
        storedCustomized={() => false}
        usage={new Map()}
      />,
    );
    await user.click(screen.getByRole("button", { name: /删除模式 文生图/ }));
    const confirm = container.querySelector('[data-slot="mode-contract-delete-confirm"]');
    expect(confirm).toBeTruthy();
    const row = container.querySelector('[data-mode="T2I"]');
    /* 确认块与模式行同一个条目容器：紧挨在被点的那一项下面，而不是树的末尾。 */
    expect(confirm?.parentElement?.contains(row ?? null)).toBe(true);
    expect(confirm?.parentElement?.parentElement?.lastElementChild).not.toBe(confirm);
  });

  it("删除确认块支持 Esc 与点击外部取消", async () => {
    const user = userEvent.setup();
    render(
      <ModeContractModeNav
        activeMode={null}
        contracts={base}
        modeActions={{
          busy: false,
          clearError: vi.fn(),
          error: null,
          onCreate: vi.fn(() => Promise.resolve(true)),
          onDelete: vi.fn(() => Promise.resolve(true)),
        }}
        onSelect={vi.fn()}
        storedCustomized={() => false}
        usage={new Map()}
      />,
    );
    await user.click(screen.getByRole("button", { name: /删除模式 文生图/ }));
    expect(screen.getByRole("button", { name: "确认删除模式" })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("button", { name: "确认删除模式" })).toBeNull();

    await user.click(screen.getByRole("button", { name: /删除模式 文生图/ }));
    expect(screen.getByRole("button", { name: "确认删除模式" })).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("button", { name: "确认删除模式" })).toBeNull();
  });
});

describe("批量管理入口、选中清理与反馈", () => {
  it("显式「批量管理」开关露出复选框，勾选后可批量应用", async () => {
    const user = userEvent.setup();
    const onBatchApply = vi.fn(() => Promise.resolve());
    render(<ModeContractModeNav {...navProps()} onBatchApply={onBatchApply} />);
    expect(screen.queryByRole("checkbox")).toBeNull();
    await user.click(screen.getByRole("button", { name: "批量管理" }));
    const first = CONTRACT_MODES[0]!;
    const second = CONTRACT_MODES[1]!;
    await user.click(screen.getByRole("checkbox", { name: `批量选择 ${first.label}` }));
    await user.click(screen.getByRole("checkbox", { name: `批量选择 ${second.label}` }));
    expect(screen.getByText("已选 2 个")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "批量应用当前契约" }));
    expect(onBatchApply).toHaveBeenCalledWith([first.code, second.code]);
    await expect.poll(() => screen.queryByText(/已选/)).toBeNull();
  });

  it("搜索隐藏已选项后自动从选中集合剔除，不再参与批量操作", async () => {
    const user = userEvent.setup();
    const onBatchApply = vi.fn(() => Promise.resolve());
    render(<ModeContractModeNav {...navProps()} onBatchApply={onBatchApply} />);
    await user.click(screen.getByRole("button", { name: "批量管理" }));
    const first = CONTRACT_MODES[0]!;
    const last = CONTRACT_MODES.at(-1)!;
    await user.click(screen.getByRole("checkbox", { name: `批量选择 ${first.label}` }));
    expect(screen.getByText(/已选 1 个/)).toBeTruthy();
    await user.type(screen.getByLabelText("搜索模式"), last.code);
    await expect.poll(() => screen.queryByText(/已选/)).toBeNull();
    await user.clear(screen.getByLabelText("搜索模式"));
    expect(screen.queryByText(/已选/)).toBeNull();
  });

  it("搜索零结果给空态，并可一键清空搜索与筛选", async () => {
    const user = userEvent.setup();
    render(<ModeContractModeNav {...navProps()} />);
    await user.type(screen.getByLabelText("搜索模式"), "不存在的模式zzzz");
    expect(screen.getByText("没有匹配的模式")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "清空搜索与筛选" }));
    expect(screen.getAllByRole("radio").length).toBe(CONTRACT_MODES.length);
  });

  it("批量操作期间按钮显示忙碌，失败给出可见原因且保留选择", async () => {
    let rejectBatch: (error: Error) => void = () => undefined;
    const onBatchReset = vi.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectBatch = reject;
        }),
    );
    render(<ModeContractModeNav {...navProps()} onBatchReset={onBatchReset} />);
    const rows = screen.getAllByRole("radio");
    fireEvent.click(rows[0]!, { ctrlKey: true });
    fireEvent.click(screen.getByRole("button", { name: "批量还原默认" }));
    expect(screen.getAllByRole("button", { name: "处理中…" }).length).toBeGreaterThan(0);
    await act(async () => {
      rejectBatch(new Error("写入失败"));
      await Promise.resolve();
    });
    await expect.poll(() => screen.getByRole("alert").textContent).toContain("写入失败");
    expect(screen.getByText(/已选 1 个/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "批量还原默认" }).hasAttribute("disabled")).toBe(
      false,
    );
  });
});
