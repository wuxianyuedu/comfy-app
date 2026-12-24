"use client";

/* 模型标签库弹窗（ISSUE #4102）：按「配置了几个模式」计数（不再显示几个工作流），
 * 每个模式一枚胶囊，悬停显示占用它的工作流名与本地/在线来源。 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ModelTagManager } from "./ModelTagManager";
import type { TagItem } from "../hooks/use-model-tags.ts";
import { TooltipProvider } from "~/components/ui/tooltip";

/* 改名请求打桩：本文件只判「可见铅笔按钮 → 编辑态 → Enter 提交」的 UI 路径，
 * 请求层由 use-model-tags.test.ts / workflow-model.test.ts 覆盖。 */
const renameTag = vi.fn(() => Promise.resolve(true));
vi.mock("../hooks/use-model-tags.ts", () => ({
  useModelTags: ({
    initialTags,
    builtinEditable,
  }: {
    builtinEditable?: boolean;
    initialTags: Array<TagItem>;
  }) => ({
    tags: initialTags,
    errors: new Map(),
    renameTag,
    deleteTag: vi.fn(),
    addTag: vi.fn(),
    addBuiltinTag: vi.fn(),
    builtinEditable: builtinEditable ?? false,
    busy: false,
    draft: "",
    setDraft: vi.fn(),
    pendingDelete: null,
    cancelDeleteTag: vi.fn(),
    confirmDeleteTag: vi.fn(),
  }),
}));

afterEach(() => {
  cleanup();
  renameTag.mockClear();
});

const tags: Array<TagItem> = [
  {
    id: "tag-1",
    name: "z-image",
    builtIn: false,
    count: 2,
    modeBindings: [
      { mode: "T2I", workflowName: "image_z_image_int8_t2i", local: true },
      { mode: "I2I", workflowName: "image_z_image_int8_t2i", local: true },
      { mode: "T2V", workflowName: "image_wan_online", local: false },
    ],
  },
  { id: "tag-2", name: "未用标签", builtIn: false, count: 0, modeBindings: [] },
];

function renderManager(options: { builtinEditable?: boolean; tags?: Array<TagItem> } = {}) {
  return render(
    <TooltipProvider delay={0}>
      <ModelTagManager
        builtinEditable={options.builtinEditable}
        initialTags={options.tags ?? tags}
        onChanged={() => undefined}
        onClose={() => undefined}
      />
    </TooltipProvider>,
  );
}

describe("ModelTagManager（标签库按模式计数，ISSUE #4102）", () => {
  it("每个标签显示「N 个模式」与逐模式胶囊；不再显示「N 个工作流」", () => {
    renderManager();
    expect(screen.getByText("3 个模式")).toBeTruthy();
    /* 旧徽标「N 个工作流」不再出现（说明段落里的「工作流」字样不算）。 */
    expect(screen.queryByText(/^\d+ 个工作流$/)).toBeNull();
    /* 模式胶囊用中文标签（T2I → 文生图 …），同一工作流占两个模式就出两枚。 */
    expect(screen.getByText("文生图")).toBeTruthy();
    expect(screen.getByText("图像编辑")).toBeTruthy();
    expect(screen.getByText("文生视频")).toBeTruthy();
    /* 没有绑定的标签如实显示「未绑定」，不冒充 0 个模式以外的状态。 */
    expect(screen.getByText("未绑定")).toBeTruthy();
  });

  it("悬停模式胶囊：显示占用它的工作流名与本地/在线来源", async () => {
    const user = userEvent.setup();
    renderManager();
    await user.hover(screen.getByText("文生视频"));
    expect(await screen.findByText("「image_wan_online」· 在线工作流")).toBeTruthy();
    await user.hover(screen.getByText("文生图"));
    expect(await screen.findByText("「image_z_image_int8_t2i」· 本地工作流")).toBeTruthy();
  });
});

describe("ModelTagManager — 应用内置 / 用户编辑分组（#5695）", () => {
  const builtinTag: TagItem = {
    id: "tag-builtin",
    name: "MiniMax H3 Image",
    builtIn: true,
    count: 0,
    modeBindings: [],
  };

  it("正式包：内置标签归入「应用内置」组，带「内置」徽标，没有改名 / 删除入口", () => {
    renderManager({ tags: [...tags, builtinTag] });
    expect(screen.getAllByText("应用内置").length).toBeGreaterThan(0);
    expect(screen.getAllByText("用户编辑").length).toBeGreaterThan(0);
    expect(screen.getByText("MiniMax H3 Image")).toBeTruthy();
    expect(screen.getByText("内置")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "重命名 MiniMax H3 Image" })).toBeNull();
    expect(screen.queryByRole("button", { name: "删除 MiniMax H3 Image" })).toBeNull();
  });

  it("开发检出：内置标签保留「内置」徽标，同时有改名 / 删除入口（#5848）", () => {
    renderManager({ builtinEditable: true, tags: [...tags, builtinTag] });
    expect(screen.getByText("内置")).toBeTruthy();
    expect(screen.getByRole("button", { name: "重命名 MiniMax H3 Image" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "删除 MiniMax H3 Image" })).toBeTruthy();
  });

  it("开发检出：点内置标签的重命名按钮 → Enter 提交走 renameTag", async () => {
    const user = userEvent.setup();
    renderManager({ builtinEditable: true, tags: [builtinTag] });
    await user.click(screen.getByRole("button", { name: "重命名 MiniMax H3 Image" }));
    const input = screen.getByDisplayValue("MiniMax H3 Image");
    await user.clear(input);
    await user.type(input, "MiniMax H4{Enter}");
    expect(renameTag).toHaveBeenCalledWith("MiniMax H3 Image", "MiniMax H4");
  });

  it("开发检出才显示「增加内置」入口", () => {
    const view = renderManager({ builtinEditable: true, tags: [...tags, builtinTag] });
    expect(screen.getByRole("button", { name: "增加内置" })).toBeTruthy();
    view.unmount();
    renderManager({ builtinEditable: false, tags: [...tags, builtinTag] });
    expect(screen.queryByRole("button", { name: "增加内置" })).toBeNull();
  });
});

describe("ModelTagManager — 可见重命名入口（#4986）", () => {
  it("每个标签有可见的重命名按钮（无需悬浮即可发现）", () => {
    renderManager();
    expect(screen.getByRole("button", { name: "重命名 z-image" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "重命名 未用标签" })).toBeTruthy();
  });

  it("点重命名按钮 → 出现输入框 → 输入新名 Enter → renameTag(old,new)", async () => {
    const user = userEvent.setup();
    renderManager();
    await user.click(screen.getByRole("button", { name: "重命名 z-image" }));
    const input = screen.getByDisplayValue("z-image");
    await user.clear(input);
    await user.type(input, "z-image-turbo{Enter}");
    expect(renameTag).toHaveBeenCalledTimes(1);
    expect(renameTag).toHaveBeenCalledWith("z-image", "z-image-turbo");
  });

  it("编辑态下不再渲染重命名按钮（名称区换成输入框，无从重复进入）", async () => {
    const user = userEvent.setup();
    renderManager();
    await user.click(screen.getByRole("button", { name: "重命名 z-image" }));
    expect(screen.getByDisplayValue("z-image")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "重命名 z-image" })).toBeNull();
  });
});

/* #5986：只读内置行看全 / 图标统一档 / 空态三句话。 */
describe("ModelTagManager — 只读内置行看全名（#5986 P2）", () => {
  const longBuiltin: TagItem = {
    id: "tag-long",
    name: "一个特别长的内置模型标签名称用于验证截断后仍可看全",
    builtIn: true,
    count: 0,
    modeBindings: [],
  };

  it("正式包只读行的名称带看全 Hint（tooltip 触发器），不再是无处读全的裸 span", () => {
    renderManager({ builtinEditable: false, tags: [longBuiltin] });
    const name = screen.getByText(longBuiltin.name);
    /* Hint 把 TooltipTrigger 的 data-slot 接管到该 span 上 ⇒ 名称被悬浮看全包住。 */
    expect(name.dataset.slot).toBe("tooltip-trigger");
  });
});

describe("ModelTagManager — 图标档位统一（#5986 P2）", () => {
  it("重命名 / 删除按钮的图标走 size-4（16px），与关闭 / 标题同档", () => {
    renderManager();
    const pen = screen.getByRole("button", { name: "重命名 z-image" }).querySelector("svg");
    const trash = screen.getByRole("button", { name: "删除 z-image" }).querySelector("svg");
    expect(pen?.getAttribute("class") ?? "").toContain("size-4");
    expect(trash?.getAttribute("class") ?? "").toContain("size-4");
  });
});

describe("ModelTagManager — 空态三句话（#5986 P3）", () => {
  it("无标签时说清「是什么 / 建了能干什么 / 下一步」", () => {
    renderManager({ tags: [] });
    expect(screen.getByText(/还没有模型标签/)).toBeTruthy();
    expect(screen.getByText(/在这里新增后/)).toBeTruthy();
    expect(screen.getByText(/在上方输入名称即可创建/)).toBeTruthy();
  });
});
