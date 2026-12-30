import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import type { WorkflowIOMap, WorkflowIOEntry } from "~/components/studio/workflow/workflow-io";
import { isPlainRecord } from "~/lib/is-record";
import { WorkflowLibraryIoPanel } from "./WorkflowLibraryIoPanel";

afterEach(cleanup);

/** 服务端富化后的条目（带 type / label / defaultValue）。 */
const enriched: WorkflowIOMap = {
  "7::widget::steps": {
    direction: "input",
    kind: "widget",
    nodeId: "7",
    name: "steps",
    label: "步数",
    type: "INT",
    defaultValue: 20,
  },
};

/** 模板原始 DB 列：只有身份字段（富化字段不该由这里写回）。 */
const stored = {
  "7::widget::steps": {
    direction: "input",
    kind: "widget",
    nodeId: "7",
    name: "steps",
  },
};

function setup(ioSource: "appMode" | "inApp" = "inApp") {
  const onPatchWorkflowIO = vi.fn().mockResolvedValue(undefined);
  const onActiveModeChange = vi.fn();
  const onModesChange = vi.fn();
  const view = render(
    <WorkflowLibraryIoPanel
      activeMode="t2i"
      defaultMode="t2i"
      ioSource={ioSource}
      modes={["t2i", "i2v"]}
      onActiveModeChange={onActiveModeChange}
      onModesChange={onModesChange}
      onPatchWorkflowIO={onPatchWorkflowIO}
      storedIO={stored}
      workflowId="wf-1"
      workflowIO={enriched}
    />,
  );
  return { onPatchWorkflowIO, onActiveModeChange, onModesChange, view };
}

describe("工作流库 IO 预览页签（ISSUE #3632）", () => {
  it("渲染富化后的参数行，并以原始 DB 列为落库底稿", () => {
    setup();
    expect(screen.getByText("步数")).toBeInTheDocument();
    /* 类型芯片来自富化条目：证明显示源取的是 workflowIO，不是原始列。 */
    expect(screen.getByText("INT")).toBeInTheDocument();
  });

  it("切换必填：把 required 写进当前模式覆盖并即时落库（不改富化字段）", () => {
    const { onPatchWorkflowIO } = setup();
    /* 「可选 / 必填」是行内带可见文字的编辑态按钮，点它即触发一次整列落库。 */
    fireEvent.click(screen.getByRole("button", { name: "可选" }));

    expect(onPatchWorkflowIO).toHaveBeenCalledTimes(1);
    const payload: unknown = onPatchWorkflowIO.mock.calls[0]![0];
    expect(isPlainRecord(payload)).toBe(true);
    if (!isPlainRecord(payload)) {
      throw new Error("落库载荷不是对象");
    }
    const steps = payload["7::widget::steps"];
    expect(isPlainRecord(steps)).toBe(true);
    if (!isPlainRecord(steps)) {
      throw new Error("steps 条目不是对象");
    }
    expect(steps["modeOverrides"]).toEqual({ t2i: { required: true } });
    /* 落库底稿里没有富化字段：type / label / defaultValue 没被写回。 */
    expect(steps).not.toHaveProperty("type");
    expect(steps).not.toHaveProperty("defaultValue");
  });

  it("还没有暴露任何 IO 时给出去编辑器勾选的提示", () => {
    render(
      <WorkflowLibraryIoPanel
        activeMode="t2i"
        defaultMode="t2i"
        ioSource="inApp"
        modes={["t2i"]}
        onActiveModeChange={vi.fn()}
        onModesChange={vi.fn()}
        onPatchWorkflowIO={vi.fn().mockResolvedValue(undefined)}
        storedIO={{}}
        workflowId="wf-empty"
        workflowIO={{}}
      />,
    );
    expect(screen.getByText(/还没有暴露任何 IO/)).toBeInTheDocument();
  });

  it("App Mode 配置时显示来源徽标，并说明引脚以 App Mode 为准（#5666）", () => {
    setup("appMode");
    expect(screen.getByText("App Mode 配置")).toBeInTheDocument();
    expect(screen.queryByText("应用内配置")).toBeNull();
    expect(screen.getByText(/引脚以工作流 App Mode 为准/)).toBeInTheDocument();
  });

  it("应用内配置时显示对应来源徽标（#5666）", () => {
    setup("inApp");
    expect(screen.getByText("应用内配置")).toBeInTheDocument();
    expect(screen.queryByText("App Mode 配置")).toBeNull();
  });
});

/* ISSUE #3800：IO 预览页签与编辑器 IO 面板同一形式 —— 模式数据用真实 modes
 * （不做 [taskType] 兜底），没配模式时给编辑器同款提示，并就地给「选择模式」
 * 入口（MultiModeSelect），不再指去已不存在的「类型」页签。 */
describe("IO 预览页签与编辑器同形（ISSUE #3800）", () => {
  it("模式行右侧挂「选择模式」就地管理入口（MultiModeSelect）", () => {
    setup();
    expect(screen.getByRole("button", { name: "选择模式" })).toBeInTheDocument();
  });

  it("模式页签不挂删除按钮：增删统一走「选择模式」下拉（ISSUE #4073 复审）", () => {
    setup();
    /* 删除 × 与下拉取消勾选本是同一件事；面板内不再留第二入口，也不再弹
     * 二次确认框。两个模式页签各自只剩一个切换按钮。 */
    expect(screen.queryByRole("button", { name: /移除模式/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    /* 模式管理入口（选择模式下拉）仍在，参数表单照常渲染。 */
    expect(screen.getByRole("button", { name: "选择模式" })).toBeInTheDocument();
    expect(screen.getByText("步数")).toBeInTheDocument();
  });

  it("没有真实模式时：表单不渲染，给编辑器同款提示，且仍可就地选模式", () => {
    render(
      <WorkflowLibraryIoPanel
        activeMode={null}
        defaultMode=""
        ioSource="inApp"
        modes={[]}
        onActiveModeChange={vi.fn()}
        onModesChange={vi.fn()}
        onPatchWorkflowIO={vi.fn().mockResolvedValue(undefined)}
        storedIO={stored}
        workflowId="wf-1"
        workflowIO={enriched}
      />,
    );
    /* 提示与编辑器 IO 面板同一句（口径只有一份，见面板内注释）。 */
    expect(screen.getByText(/该工作流还没有配置模式/)).toBeInTheDocument();
    expect(screen.getByText(/之后才能在这里配置参数/)).toBeInTheDocument();
    /* 出路就在本页签：选择模式入口照常在。 */
    expect(screen.getByRole("button", { name: "选择模式" })).toBeInTheDocument();
    /* 参数表单不渲染（旧兜底会拿 [taskType] 造一个空模式把表单摆出来）。 */
    expect(screen.queryByText("步数")).not.toBeInTheDocument();
  });
});

describe("IO 预览草稿按工作流隔离（回显记忆不串写）", () => {
  it("切到 storedIO 等于 A 历史发送快照的 B 时，显示 B 自己的草稿", () => {
    const onPatchWorkflowIO = vi.fn().mockResolvedValue(undefined);
    const baseStored = {
      "7::widget::steps": {
        direction: "input",
        kind: "widget",
        nodeId: "7",
        name: "steps",
      },
    };
    const requiredStored = {
      "7::widget::steps": {
        direction: "input",
        kind: "widget",
        nodeId: "7",
        name: "steps",
        modeOverrides: { t2i: { required: true } },
      },
    };
    const enrichedBase: WorkflowIOMap = {
      "7::widget::steps": {
        direction: "input",
        kind: "widget",
        nodeId: "7",
        name: "steps",
        label: "步数",
        type: "INT",
        defaultValue: 20,
      },
    };

    const view = render(
      <WorkflowLibraryIoPanel
        activeMode="t2i"
        defaultMode="t2i"
        ioSource="inApp"
        modes={["t2i"]}
        onActiveModeChange={vi.fn()}
        onModesChange={vi.fn()}
        onPatchWorkflowIO={onPatchWorkflowIO}
        storedIO={baseStored}
        workflowId="wf-a"
        workflowIO={enrichedBase}
      />,
    );

    // A: 可选 -> 必填（发送 S1，recentlySent 记录 S1）
    fireEvent.click(screen.getByRole("button", { name: "可选" }));
    expect(onPatchWorkflowIO).toHaveBeenCalledTimes(1);
    // A: 必填 -> 可选（发送 S0，recentlySent 记录 S0；草稿当前=S0）
    fireEvent.click(screen.getByRole("button", { name: "必填" }));
    expect(onPatchWorkflowIO).toHaveBeenCalledTimes(2);

    // 切到 B：B 的 storedIO = S1（恰好等于 A 曾发出的快照），B 应显示“必填”
    view.rerender(
      <WorkflowLibraryIoPanel
        activeMode="t2i"
        defaultMode="t2i"
        ioSource="inApp"
        modes={["t2i"]}
        onActiveModeChange={vi.fn()}
        onModesChange={vi.fn()}
        onPatchWorkflowIO={onPatchWorkflowIO}
        storedIO={requiredStored}
        workflowId="wf-b"
        workflowIO={enrichedBase}
      />,
    );

    expect(screen.getByRole("button", { name: "必填" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "可选" })).not.toBeInTheDocument();
    // 切换不应触发落库
    expect(onPatchWorkflowIO).toHaveBeenCalledTimes(2);
  });
});

/* #4458：storedIO 是服务端事实源（原始 DB 列）。「从 JSON 更新」/「同步」摘除
 * IO 口并失效缓存后，草稿若只在上次挂载时播种，下一次编辑会把已摘除的口
 * 整份写回（复活）。这里钉住：外部事实源变化 → 草稿重播种 → 已摘除的口
 * 不随下一次编辑写回。 */
describe("IO 预览草稿随服务端事实源重播种（#4458）", () => {
  const stepsStored = { direction: "input", kind: "widget", nodeId: "7", name: "steps" };
  const seedStored = { direction: "input", kind: "widget", nodeId: "9", name: "seed" };
  const stepsEnriched: WorkflowIOEntry = {
    ...stepsStored,
    direction: "input",
    label: "步数",
    type: "INT",
    defaultValue: 20,
  };
  const seedEnriched: WorkflowIOEntry = {
    ...seedStored,
    direction: "input",
    label: "种子",
    type: "INT",
    defaultValue: 1,
  };
  const stepsKey = "7::widget::steps";
  const seedKey = "9::widget::seed";

  function renderPanel(props: { storedIO: Record<string, unknown>; workflowIO: WorkflowIOMap }) {
    const onPatchWorkflowIO = vi.fn().mockResolvedValue(undefined);
    const view = render(
      <WorkflowLibraryIoPanel
        activeMode="t2i"
        defaultMode="t2i"
        ioSource="inApp"
        modes={["t2i"]}
        onActiveModeChange={vi.fn()}
        onModesChange={vi.fn()}
        onPatchWorkflowIO={onPatchWorkflowIO}
        storedIO={props.storedIO}
        workflowId="wf-1"
        workflowIO={props.workflowIO}
      />,
    );
    return { onPatchWorkflowIO, view };
  }

  it("服务端摘除的口：重播种后不再被下一次编辑写回", () => {
    const { onPatchWorkflowIO, view } = renderPanel({
      storedIO: { [stepsKey]: stepsStored, [seedKey]: seedStored },
      workflowIO: { [stepsKey]: stepsEnriched, [seedKey]: seedEnriched },
    });

    /* 作者先改「步数」的必填 —— 草稿带上这条编辑。 */
    fireEvent.click(screen.getAllByRole("button", { name: "可选" })[0]!);
    expect(onPatchWorkflowIO).toHaveBeenCalledTimes(1);
    const firstPayload: unknown = onPatchWorkflowIO.mock.calls[0]![0];
    expect(isPlainRecord(firstPayload)).toBe(true);
    if (!isPlainRecord(firstPayload)) {
      throw new Error("落库载荷不是对象");
    }
    expect(Object.keys(firstPayload)).toContain(stepsKey);

    /* 服务端更新 JSON：steps 口被摘除（事实源里只剩 seed）。 */
    view.rerender(
      <WorkflowLibraryIoPanel
        activeMode="t2i"
        defaultMode="t2i"
        ioSource="inApp"
        modes={["t2i"]}
        onActiveModeChange={vi.fn()}
        onModesChange={vi.fn()}
        onPatchWorkflowIO={onPatchWorkflowIO}
        storedIO={{ [seedKey]: seedStored }}
        workflowId="wf-1"
        workflowIO={{ [seedKey]: seedEnriched }}
      />,
    );
    expect(screen.queryByText("步数")).not.toBeInTheDocument();

    /* 再编辑「种子」：落库载荷里不应再把已摘除的 steps 写回。 */
    fireEvent.click(screen.getAllByRole("button", { name: "可选" })[0]!);
    expect(onPatchWorkflowIO).toHaveBeenCalledTimes(2);
    const secondPayload: unknown = onPatchWorkflowIO.mock.calls[1]![0];
    expect(isPlainRecord(secondPayload)).toBe(true);
    if (!isPlainRecord(secondPayload)) {
      throw new Error("落库载荷不是对象");
    }
    expect(Object.keys(secondPayload)).toEqual([seedKey]);
  });
});

/**
 * 连续输入那一档（连续输入吞字符那一单）：作者反馈「打两个 g 先出 2 个再掉 1 个」「删完又冒回来」
 * 加上「快速输入掉帧严重」。两件事同源 —— 每击键一次 PATCH + 整表失效重拉，而重拉带回的
 * 是**滞后一版**的服务端内容，旧规则把它当「外部变化」重播种，把刚打的字符吞掉。
 */
describe("IO 预览连续输入：去抖落库，且自家写回显不覆盖草稿（连续输入吞字符那一单）", () => {
  const triggerKey = "7::widget::trigger";

  /** 富化条目：STRING 控件，图内默认值 `a`。 */
  const stringEnriched: WorkflowIOMap = {
    ...enriched,
    [triggerKey]: {
      defaultValue: "a",
      direction: "input",
      kind: "widget",
      label: "触发词",
      name: "trigger",
      nodeId: "7",
      type: "STRING",
    },
  };
  const stringStored = {
    ...stored,
    [triggerKey]: {
      direction: "input",
      kind: "widget",
      name: "trigger",
      nodeId: "7",
    },
  };

  function setupTyping() {
    const onPatchWorkflowIO = vi.fn().mockResolvedValue(undefined);
    const view = render(
      <WorkflowLibraryIoPanel
        activeMode="t2i"
        defaultMode="t2i"
        ioSource="inApp"
        modes={["t2i", "i2v"]}
        onActiveModeChange={vi.fn()}
        onModesChange={vi.fn()}
        onPatchWorkflowIO={onPatchWorkflowIO}
        storedIO={stringStored}
        workflowId="wf-1"
        workflowIO={stringEnriched}
      />,
    );
    return { onPatchWorkflowIO, view };
  }

  /** 把「服务端此刻的原始列」换成某一版内容（模拟重拉带回的结果）。 */
  const storedWithDefault = (value: string) => ({
    ...stringStored,
    [triggerKey]: { ...stringStored[triggerKey], modeOverrides: { t2i: { defaultValue: value } } },
  });

  it("连打多个字符只在停手后发一次 PATCH", () => {
    vi.useFakeTimers();
    try {
      const { onPatchWorkflowIO } = setupTyping();
      const input = screen.getByRole("textbox", { name: /触发词/ });
      fireEvent.change(input, { target: { value: "ab" } });
      fireEvent.change(input, { target: { value: "abc" } });
      expect(onPatchWorkflowIO).not.toHaveBeenCalled();
      vi.advanceTimersByTime(400);
      expect(onPatchWorkflowIO).toHaveBeenCalledTimes(1);
      const payload: unknown = onPatchWorkflowIO.mock.calls[0]![0];
      expect(isPlainRecord(payload)).toBe(true);
      if (!isPlainRecord(payload)) {
        throw new Error("落库载荷不是对象");
      }
      const entry: unknown = payload[triggerKey];
      expect(isPlainRecord(entry)).toBe(true);
      if (!isPlainRecord(entry)) {
        throw new Error("trigger 条目不是对象");
      }
      const overrides: unknown = entry["modeOverrides"];
      expect(isPlainRecord(overrides)).toBe(true);
      if (!isPlainRecord(overrides)) {
        throw new Error("modeOverrides 不是对象");
      }
      const t2i: unknown = overrides["t2i"];
      expect(isPlainRecord(t2i)).toBe(true);
      if (!isPlainRecord(t2i)) {
        throw new Error("t2i 覆盖不是对象");
      }
      expect(t2i["defaultValue"]).toBe("abc");
    } finally {
      vi.useRealTimers();
    }
  });

  /* 主案发现场：PATCH 之后重拉带回的是**上一字符**落库后的内容。旧规则按「内容变了」
   * 重播种 ⇒ 刚打的字符被吞；现在认得出它是自家回声 ⇒ 草稿保住最新值。 */
  it("滞后的写回显不得覆盖草稿（打进去的字符不能被吞回去）", () => {
    vi.useFakeTimers();
    try {
      const { onPatchWorkflowIO, view } = setupTyping();
      const input = screen.getByRole("textbox", { name: /触发词/ });
      fireEvent.change(input, { target: { value: "b" } });
      vi.advanceTimersByTime(400);
      expect(onPatchWorkflowIO).toHaveBeenCalledTimes(1);
      /* 继续打第二枚，然后让「上一版」的回显先到。 */
      fireEvent.change(input, { target: { value: "bb" } });
      view.rerender(
        <WorkflowLibraryIoPanel
          activeMode="t2i"
          defaultMode="t2i"
          ioSource="inApp"
          modes={["t2i", "i2v"]}
          onActiveModeChange={vi.fn()}
          onModesChange={vi.fn()}
          onPatchWorkflowIO={onPatchWorkflowIO}
          storedIO={storedWithDefault("b")}
          workflowId="wf-1"
          workflowIO={stringEnriched}
        />,
      );
      expect(screen.getByRole("textbox", { name: /触发词/ })).toHaveValue("bb");
    } finally {
      vi.useRealTimers();
    }
  });

  it("反向那一形：删空之后旧回显不得把内容灌回来", () => {
    vi.useFakeTimers();
    try {
      const { onPatchWorkflowIO, view } = setupTyping();
      const input = screen.getByRole("textbox", { name: /触发词/ });
      fireEvent.change(input, { target: { value: "gg" } });
      vi.advanceTimersByTime(400);
      fireEvent.change(input, { target: { value: "" } });
      view.rerender(
        <WorkflowLibraryIoPanel
          activeMode="t2i"
          defaultMode="t2i"
          ioSource="inApp"
          modes={["t2i", "i2v"]}
          onActiveModeChange={vi.fn()}
          onModesChange={vi.fn()}
          onPatchWorkflowIO={onPatchWorkflowIO}
          storedIO={storedWithDefault("gg")}
          workflowId="wf-1"
          workflowIO={stringEnriched}
        />,
      );
      expect(screen.getByRole("textbox", { name: /触发词/ })).toHaveValue("");
    } finally {
      vi.useRealTimers();
    }
  });

  it("卸载时把压在去抖里的最后一次编辑送出去（切走工作流不静默丢）", () => {
    vi.useFakeTimers();
    try {
      const { onPatchWorkflowIO, view } = setupTyping();
      const input = screen.getByRole("textbox", { name: /触发词/ });
      fireEvent.change(input, { target: { value: "xyz" } });
      expect(onPatchWorkflowIO).not.toHaveBeenCalled();
      view.unmount();
      expect(onPatchWorkflowIO).toHaveBeenCalledTimes(1);
      const payload: unknown = onPatchWorkflowIO.mock.calls[0]![0];
      expect(isPlainRecord(payload)).toBe(true);
      if (!isPlainRecord(payload)) {
        throw new Error("落库载荷不是对象");
      }
      const entry: unknown = payload[triggerKey];
      expect(isPlainRecord(entry)).toBe(true);
      if (!isPlainRecord(entry)) {
        throw new Error("trigger 条目不是对象");
      }
      const overrides: unknown = entry["modeOverrides"];
      expect(isPlainRecord(overrides)).toBe(true);
      if (!isPlainRecord(overrides)) {
        throw new Error("modeOverrides 不是对象");
      }
      const t2i: unknown = overrides["t2i"];
      expect(isPlainRecord(t2i)).toBe(true);
      if (!isPlainRecord(t2i)) {
        throw new Error("t2i 覆盖不是对象");
      }
      expect(t2i["defaultValue"]).toBe("xyz");
    } finally {
      vi.useRealTimers();
    }
  });

  it("离散动作（显隐 / 必填）仍即时落库，不被去抖拖走", () => {
    vi.useFakeTimers();
    try {
      const { onPatchWorkflowIO } = setupTyping();
      fireEvent.click(screen.getAllByRole("button", { name: "可选" })[0]!);
      expect(onPatchWorkflowIO).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

/* IO 预览页签：参数行右侧常驻显示来源节点名（同名 image 两行靠它分辨），
 * 与「编辑对外参数」的宿主卡片同一口径；悬停提示仍保留 #节点ID · 节点标题 · 原始参数名。 */
describe("IO 预览页签：参数行常驻显示来源节点名", () => {
  const twoImages: WorkflowIOMap = {
    "11::widget::image": {
      direction: "input",
      kind: "widget",
      nodeId: "11",
      name: "image",
      label: "image",
      nodeTitle: "加载首帧图像",
      type: "COMBO",
    },
    "12::widget::image": {
      direction: "input",
      kind: "widget",
      nodeId: "12",
      name: "image",
      label: "image",
      nodeTitle: "加载尾帧图像",
      type: "COMBO",
    },
  };

  it("同名参数两行各自显示自己的来源节点名", () => {
    render(
      <WorkflowLibraryIoPanel
        activeMode="t2i"
        defaultMode="t2i"
        ioSource="appMode"
        modes={["t2i"]}
        onActiveModeChange={vi.fn()}
        onModesChange={vi.fn()}
        onPatchWorkflowIO={vi.fn().mockResolvedValue(undefined)}
        storedIO={{}}
        workflowId="wf-1"
        workflowIO={twoImages}
      />,
    );
    expect(screen.getByText("加载首帧图像")).toBeInTheDocument();
    expect(screen.getByText("加载尾帧图像")).toBeInTheDocument();
  });

  it("恢复默认会清除显示名、排序和当前模式覆盖", () => {
    const { onPatchWorkflowIO } = renderPanel({
      storedIO: {
        [stepsKey]: {
          ...(stepsStored as Record<string, unknown>),
          label: "自定义步数",
          displayOrder: 9,
          modeOverrides: { t2i: { enabled: false } },
        },
        [seedKey]: seedStored,
      },
      workflowIO: { [stepsKey]: stepsEnriched, [seedKey]: seedEnriched },
    });

    const reset = screen.getByRole("button", { name: "恢复默认" });
    expect(reset).toBeEnabled();
    fireEvent.click(reset);
    expect(onPatchWorkflowIO).toHaveBeenCalled();
    const payload = onPatchWorkflowIO.mock.calls.at(-1)?.[0] as Record<
      string,
      Record<string, unknown>
    >;
    expect(payload[stepsKey]?.label).toBeUndefined();
    expect(payload[stepsKey]?.displayOrder).toBeUndefined();
    expect(
      (payload[stepsKey]?.modeOverrides as Record<string, unknown> | undefined)?.t2i,
    ).toBeUndefined();
  });
});
