/* `useParamWiring` 的本地 overlay 覆盖范围 —— 回归：右列（输出落点）也曾延迟。
 * 左列一直有 overlay（拖完立刻画线）；右列写在 `output` 命名空间，但
 * `mergeParamMaps` 只合并 `source`，且输出侧此前直接落库，于是要等 PATCH + 查询
 * 重拉（约 2s）。这里钉住：`commitParamMap` 提交后 `effectiveParamMap` **立刻**
 * 含 output 改动，不等落库回调返回。 */

import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { applyOutputBindingEdit, manualOutputSource } from "~/lib/workflow/workflow-output-binding";
import { type ParamWiringController, useParamWiring } from "./use-param-wiring";

describe("useParamWiring — commitParamMap 的本地 overlay（右列输出落点）", () => {
  it("提交后 effectiveParamMap 立即含 output 改动（不等落库回调）", () => {
    const onPatch = vi.fn();
    const { result } = renderHook(() =>
      useParamWiring({
        paramMap: {},
        mode: "T2I",
        onPatchParamMap: onPatch,
      }),
    );
    const next = applyOutputBindingEdit(result.current.effectiveParamMap, {
      outputIoKey: "5::output::IMAGE",
      ioKey: "5::output::IMAGE",
      mode: "T2I",
    });
    act(() => {
      result.current.commitParamMap(next);
    });
    /* 不 await onPatch：本地即可见。 */
    expect(manualOutputSource(result.current.effectiveParamMap, "5::output::IMAGE", "T2I")).toBe(
      "5::output::IMAGE",
    );
    expect(onPatch).toHaveBeenCalledTimes(1);
  });

  it("source 与 output 两个命名空间的本地改动可以叠加共存", () => {
    const { result } = renderHook(() =>
      useParamWiring({
        paramMap: {},
        mode: "T2I",
        onPatchParamMap: vi.fn(),
      }),
    );
    const next = applyOutputBindingEdit(result.current.effectiveParamMap, {
      outputIoKey: "5::output::IMAGE",
      ioKey: "5::output::IMAGE",
      mode: "T2I",
    });
    act(() => {
      result.current.commitParamMap(next);
    });
    /* 左上（source）与右列（output）都经同一份 overlay，互不覆盖。 */
    expect(manualOutputSource(result.current.effectiveParamMap, "5::output::IMAGE", "T2I")).toBe(
      "5::output::IMAGE",
    );
    expect(result.current.effectiveParamMap).toHaveProperty("output");
  });
});

/* #4458：paramMap 是服务端事实源；更新 JSON / 同步重映射连线并失效缓存后，
 * 本地 overlay 若永不清除，会逐键压过新事实 —— 刚报告「已断开」的线复活。 */
describe("useParamWiring — 服务端事实源刷新后 overlay 重对齐（#4458）", () => {
  it("paramMap 被服务端重映射后：旧 overlay 不复活已断开的线", () => {
    const onPatch = vi.fn();
    const initial: Record<string, unknown> = {
      source: { "mode:T2I": { prompt: "1::widget::prompt" } },
    };
    const { result, rerender } = renderHook<
      ParamWiringController,
      { paramMap: Record<string, unknown> }
    >(({ paramMap }) => useParamWiring({ paramMap, mode: "T2I", onPatchParamMap: onPatch }), {
      initialProps: { paramMap: initial },
    });

    /* 作者显式断开 prompt（本地 overlay 立即可见 + 落库）。 */
    act(() => {
      result.current.disconnect("prompt");
    });
    expect(onPatch).toHaveBeenCalledTimes(1);
    expect(result.current.isManual("prompt")).toBe(true);

    /* 服务端更新 JSON 重映射：新事实源里 prompt 的手工线已不存在。 */
    const remapped: Record<string, unknown> = { source: { "mode:T2I": {} } };
    rerender({ paramMap: remapped });

    /* 旧 overlay 不复活：生效映射 = 新事实源，prompt 无手工线。 */
    expect(result.current.effectiveParamMap).toEqual(remapped);
    expect(result.current.isManual("prompt")).toBe(false);
  });

  it("paramMap 内容未变（仅引用变化）时不误清 overlay", () => {
    const onPatch = vi.fn();
    const initial: Record<string, unknown> = {
      source: { "mode:T2I": { prompt: "1::widget::prompt" } },
    };
    const { result, rerender } = renderHook<
      ParamWiringController,
      { paramMap: Record<string, unknown> }
    >(({ paramMap }) => useParamWiring({ paramMap, mode: "T2I", onPatchParamMap: onPatch }), {
      initialProps: { paramMap: initial },
    });
    act(() => {
      result.current.disconnect("prompt");
    });
    /* 同内容的新对象（父组件重算 memo 等）——不应把本地 overlay 抹掉。 */
    const sameContent: Record<string, unknown> = {
      source: { "mode:T2I": { prompt: "1::widget::prompt" } },
    };
    rerender({ paramMap: sameContent });
    expect(result.current.isManual("prompt")).toBe(true);
  });
});

/* 重对齐改成**逐键**判三种情形之后新增的判据。旧实现整表一清，下面前两条都过不了：
 *  ① 服务端已等于送出值 → 摘掉；② 服务端仍等于编辑前的值 → 留着；
 *  ③ 服务端给了第三个值 → 以服务端为准。 */
describe("useParamWiring — 逐键重对齐（回声不吞改动、外部改动不被复活）", () => {
  it("② 编辑还没落库时重拉带回别的变化：这条线不被回声冲掉", () => {
    const { result, rerender } = renderHook<
      ParamWiringController,
      { paramMap: Record<string, unknown> }
    >(({ paramMap }) => useParamWiring({ paramMap, mode: "T2I", onPatchParamMap: vi.fn() }), {
      initialProps: { paramMap: { positiveNode: {}, source: { "mode:T2I": {} } } },
    });
    act(() => {
      result.current.connect("prompt", "1::widget::prompt");
    });
    /* 一次重拉：这条线服务端还没写上（PATCH 尚未落库 / 读到了旧行），但表里别处变了
     * ⇒ 内容快照判得出「服务端动过」。旧实现整表一清，这条线当场被冲掉。 */
    rerender({ paramMap: { positiveNode: { touched: true }, source: { "mode:T2I": {} } } });
    expect(result.current.isManual("prompt")).toBe(true);
    expect(result.current.effectiveParamMap["source"]).toEqual({
      "mode:T2I": { prompt: "1::widget::prompt" },
    });
  });

  it("② 两笔编辑夹一次只含第一笔的重拉：第二笔不被冲掉", () => {
    const patches: Array<Record<string, unknown>> = [];
    const onPatch = vi.fn((next: Record<string, unknown>) => {
      patches.push(next);
    });
    const { result, rerender } = renderHook<
      ParamWiringController,
      { paramMap: Record<string, unknown> }
    >(({ paramMap }) => useParamWiring({ paramMap, mode: "T2I", onPatchParamMap: onPatch }), {
      initialProps: { paramMap: { source: { "mode:T2I": {} } } },
    });
    act(() => {
      result.current.connect("prompt", "1::widget::prompt");
    });
    const afterFirst = patches[0] ?? {};
    /* 第一笔落库回声：该键按 ① 摘掉，此后以服务端事实为准。 */
    rerender({ paramMap: afterFirst });
    act(() => {
      result.current.connect("seed", "2::widget::seed");
    });
    /* 第二笔还没落库，这次重拉却带回别处的变化 ⇒ 内容动过。旧实现整表一清，
     * 第二笔当场回退；新判据逐键看「服务端仍等于我编辑前那一份」⇒ 留着。 */
    rerender({ paramMap: { positiveNode: { touched: true }, source: afterFirst["source"] } });
    expect(result.current.isManual("seed")).toBe(true);
    expect(result.current.effectiveParamMap["source"]).toEqual({
      "mode:T2I": { prompt: "1::widget::prompt", seed: "2::widget::seed" },
    });
  });

  it("① 落库确认之后服务端被别处改回去：不拿旧叠加把它复活", () => {
    const onPatch = vi.fn();
    const { result, rerender } = renderHook<
      ParamWiringController,
      { paramMap: Record<string, unknown> }
    >(({ paramMap }) => useParamWiring({ paramMap, mode: "T2I", onPatchParamMap: onPatch }), {
      initialProps: { paramMap: { source: { "mode:T2I": { prompt: "1::widget::a" } } } },
    });
    act(() => {
      result.current.connect("prompt", "2::widget::b");
    });
    /* 我们的那一份已落库 ⇒ 这条待落库记录应当摘掉（等价回读）。 */
    rerender({ paramMap: { source: { "mode:T2I": { prompt: "2::widget::b" } } } });
    /* 别处（另一个页签 / 同步重映射）把它改回旧值：已确认的编辑不该压过新事实。 */
    rerender({ paramMap: { source: { "mode:T2I": { prompt: "1::widget::a" } } } });
    expect(JSON.stringify(result.current.effectiveParamMap)).toContain("1::widget::a");
    expect(JSON.stringify(result.current.effectiveParamMap)).not.toContain("2::widget::b");
  });

  it("恢复默认当场生效：线立刻从生效表里消失（不等 PATCH + 重拉）", () => {
    /* 旧实现把整份 overlay 与基表做 `{...基, ...覆盖}` 合并，**删掉的键被基表复活**，
     * 于是「恢复默认」点了没反应、`isManual` 仍是改过；落库失败时永远不生效。 */
    const onPatch = vi.fn();
    const { result } = renderHook(() =>
      useParamWiring({
        paramMap: { source: { "mode:T2I": { prompt: "1::widget::prompt" } } },
        mode: "T2I",
        onPatchParamMap: onPatch,
      }),
    );
    act(() => {
      result.current.resetToAuto("prompt");
    });
    expect(result.current.isManual("prompt")).toBe(false);
    expect(result.current.effectiveParamMap).toEqual({ source: { "mode:T2I": {} } });
    expect(onPatch).toHaveBeenCalledTimes(1);
  });

  it("批量恢复默认同样当场生效，且只落一次库", () => {
    const onPatch = vi.fn();
    const { result } = renderHook(() =>
      useParamWiring({
        paramMap: {
          source: {
            "mode:T2I": {
              height: "1::w::h",
              prompt: "1::w::p",
              width: "1::w::w",
            },
          },
        },
        mode: "T2I",
        onPatchParamMap: onPatch,
      }),
    );
    act(() => {
      result.current.resetMany(["prompt", "width", "height"]);
    });
    expect(result.current.effectiveParamMap).toEqual({ source: { "mode:T2I": {} } });
    expect(onPatch).toHaveBeenCalledTimes(1);
  });

  it("本地编辑不碰其它命名空间（正向节点等原样保留）", () => {
    const onPatch = vi.fn();
    const { result } = renderHook(() =>
      useParamWiring({
        paramMap: { positiveNode: { keep: true }, source: { "mode:T2I": {} } },
        mode: "T2I",
        onPatchParamMap: onPatch,
      }),
    );
    act(() => {
      result.current.connect("prompt", "1::widget::prompt");
    });
    expect(result.current.effectiveParamMap["positiveNode"]).toEqual({ keep: true });
    expect(result.current.isManual("prompt")).toBe(true);
  });
});
