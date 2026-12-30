// @vitest-environment happy-dom
/**
 * 改名自动保存的判据：改名进入待保存 → 去抖后自动入队落盘 →
 * 服务端读回（键序可能与草稿不同）后 dirty 归零、状态不再卡在「保存中」。
 */
import { act, renderHook } from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ModeContract } from "~/lib/workshop/model-mode-contract";

const store = vi.hoisted(() => ({
  configured: [
    { mode: "T2I", inputs: ["prompt"], required: ["prompt"] },
    { mode: "I2I", inputs: ["prompt"], required: ["prompt"] },
  ] as Array<ModeContract>,
  contracts: [
    { mode: "T2I", inputs: ["prompt"], required: ["prompt"] },
    { mode: "I2I", inputs: ["prompt"], required: ["prompt"] },
  ] as Array<ModeContract>,
  listeners: new Set<() => void>(),
  saves: [] as Array<Array<ModeContract>>,
}));

function setContracts(next: Array<ModeContract>) {
  store.contracts = next;
  store.listeners.forEach((listener) => {
    listener();
  });
}

vi.mock("./use-mode-contracts", () => ({
  useModeContracts: () => {
    const contracts = useSyncExternalStore(
      (listener) => {
        store.listeners.add(listener);
        return () => {
          store.listeners.delete(listener);
        };
      },
      () => store.contracts,
      () => store.contracts,
    );
    return {
      contracts,
      configured: store.configured,
      devCheckout: true,
      loading: false,
      save: (next: Array<ModeContract>) => {
        store.saves.push(next);
        /* 模拟服务端读回：字段顺序与本地草稿不同，但内容一致。 */
        setContracts(
          next.map((contract) => ({
            inputs: contract.inputs,
            mode: contract.mode,
            ...(contract.label ? { label: contract.label } : {}),
            ...(contract.required ? { required: contract.required } : {}),
          })),
        );
        return Promise.resolve();
      },
      resetToDefault: vi.fn((mode: string) =>
        Promise.resolve({ mode, inputs: ["prompt"], required: ["prompt"] }),
      ),
      saving: false,
      resetting: false,
      refetch: vi.fn(),
    };
  },
}));

import { useModeContractEditor } from "./use-mode-contract-editor";

beforeEach(() => {
  store.contracts = [
    { mode: "T2I", inputs: ["prompt"], required: ["prompt"] },
    { mode: "I2I", inputs: ["prompt"], required: ["prompt"] },
  ];
  store.saves = [];
});

describe("改名自动保存", () => {
  it("改名后去抖自动保存，服务端读回后不再显示有修改待保存", async () => {
    vi.useFakeTimers();
    try {
      const { result } = renderHook(() => useModeContractEditor());
      act(() => {
        result.current.selectMode("T2I");
      });
      act(() => {
        result.current.renameMode("T2I", "自定义文生图");
      });
      expect(result.current.draft?.label).toBe("自定义文生图");
      expect(result.current.dirty).toBe(true);

      await act(async () => {
        vi.advanceTimersByTime(800);
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(store.saves.length).toBe(1);
      expect(store.saves[0]?.find((c) => c.mode === "T2I")?.label).toBe("自定义文生图");
      expect(result.current.dirty).toBe(false);
      expect(result.current.saved).toBe(true);
      expect(result.current.saveError).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
