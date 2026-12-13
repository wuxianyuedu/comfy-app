/* ── object_info 缓存查看分区的展示契约 ──
 *
 * 钉住两件会静默失效的事：① 三层统计与播种版本真的画出来（controller 数据
 * 到视图的接线断了，页面就只剩空卡）；② 类名搜索按「类名 + python 模块」命中，
 * 展开才触发按类读取 def。视图只收 controller，不挂 TRPCProvider 也能画
 * （规范 17 §17.3.1 / ISSUE #5472）。 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ObjectInfoCacheView } from "./ObjectInfoCacheSection";
import type { ObjectInfoCacheController } from "../hooks/use-object-info-cache";
import type { ObjectInfoClassDef, ObjectInfoInputSpec } from "~/lib/comfyui/raw";

afterEach(cleanup);

const controller = (over: Partial<ObjectInfoCacheController> = {}): ObjectInfoCacheController => ({
  status: {
    disk: {
      baseline: { classCount: 2, meta: { comfyuiVersion: "0.45.5", generatedAt: 1000 } },
      local: { classCount: 1, updatedAt: 900 },
      merged: { classCount: 2 },
      classes: [
        {
          name: "KSampler",
          at: 500,
          source: "baseline",
          pythonModule: "nodes",
          comboFieldCount: 2,
        },
        {
          name: "ResolutionSelector",
          at: 900,
          source: "local",
          pythonModule: "custom_nodes/resolution",
          comboFieldCount: 1,
        },
      ],
    },
    memory: {
      full: { cached: true, at: 1000, classCount: 2, ageMs: 100 },
      perClass: { count: 3, oldestAt: 900, newestAt: 1000 },
      negativeCache: { active: false, failedAt: 0 },
      inflight: false,
    },
  },
  loading: false,
  error: null,
  refetch: vi.fn(),
  expanded: null,
  setExpanded: vi.fn(),
  expandedDef: null,
  expandedLoading: false,
  expandedError: null,
  ...over,
});

describe("ObjectInfoCacheView", () => {
  it("渲染三层统计与播种版本", () => {
    render(<ObjectInfoCacheView c={controller()} />);
    expect(screen.getByText("编译期基线")).toBeTruthy();
    expect(screen.getByText(/0\.45\.5/)).toBeTruthy();
    expect(screen.getAllByText(/2 类/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("本机快照").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("合并生效")).toBeTruthy();
    expect(screen.getByText("运行时内存")).toBeTruthy();
  });

  it("按类名或 python 模块搜索，命中才留下", async () => {
    const user = userEvent.setup();
    render(<ObjectInfoCacheView c={controller()} />);
    const input = screen.getByLabelText("搜索节点类");
    expect(screen.getByText("KSampler")).toBeTruthy();
    await user.type(input, "custom_nodes/resolution");
    expect(screen.queryByText("KSampler")).toBeNull();
    expect(screen.getByText("ResolutionSelector")).toBeTruthy();
  });

  it("展开态下把 def 交给 JSON 查看器", () => {
    const spec: ObjectInfoInputSpec = [["16:9 (Widescreen)"], {}];
    const def: ObjectInfoClassDef = { input: { required: { aspect_ratio: spec } } };
    render(<ObjectInfoCacheView c={controller({ expanded: "KSampler", expandedDef: def })} />);
    const row = screen.getByRole("button", { expanded: true });
    expect(row.getAttribute("aria-expanded")).toBe("true");
    /* 展开后 def 交给 LazyJsonViewer（懒加载，fallback 文案也能证明接线到位）。 */
    expect(screen.getByText(/KSampler 定义|展开中/)).toBeTruthy();
  });

  it("点击类行触发 setExpanded（展开/收起切换）", async () => {
    const user = userEvent.setup();
    const setExpanded = vi.fn();
    render(<ObjectInfoCacheView c={controller({ setExpanded })} />);
    await user.click(screen.getByRole("button", { name: /KSampler/ }));
    expect(setExpanded).toHaveBeenCalledWith("KSampler");
  });

  it("无数据时给出空引导，不抛错", () => {
    render(
      <ObjectInfoCacheView
        c={controller({
          status: {
            disk: {
              baseline: { classCount: 0, meta: { comfyuiVersion: null, generatedAt: 0 } },
              local: { classCount: 0, updatedAt: 0 },
              merged: { classCount: 0 },
              classes: [],
            },
            memory: {
              full: { cached: false, at: 0, classCount: 0, ageMs: 0 },
              perClass: { count: 0, oldestAt: 0, newestAt: 0 },
              negativeCache: { active: false, failedAt: 0 },
              inflight: false,
            },
          },
        })}
      />,
    );
    expect(screen.getByText("没有匹配的节点类")).toBeTruthy();
  });
});
