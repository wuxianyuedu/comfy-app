/**
 * 单包节点卡窗口化列表的判据（audit §C.1 F4b / ISSUE #2191）：未量测环境
 * （jsdom clientHeight 恒 0）走全量渲染兜底，TreeChildren 仍是行容器，
 * 空清单与卡片折叠开关不被窗口化吞掉。
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

import { NodesTab } from "./NodesTab";
import type { CustomNodesSettingsController, ParentBlock } from "./hooks/use-custom-nodes-settings";
import type { DiscoveredSubpkg, SummaryPkg } from "~/lib/comfyui/custom-nodes-stream";

const PKG_PATH = "D:/Comfy/custom_nodes/BigPack";

function makeSaved(n: number): SummaryPkg {
  return {
    name: "BigPack",
    path: PKG_PATH,
    status: "ok",
    nodeCount: n,
    nodeTypes: Array.from({ length: n }, (_, i) => `Node_${i}`),
    errors: [],
    contentHash: "a".repeat(64),
    parsedAt: "2026-10-27T10:00:00.000Z",
    parsedFileCount: 3,
    generatedAt: "2026-10-27T10:00:00.000Z",
  };
}

function makeBlock(n: number): ParentBlock {
  const sub: DiscoveredSubpkg = {
    path: PKG_PATH,
    name: "BigPack",
    parent: "D:/Comfy/custom_nodes",
    exists: true,
    isLeaf: true,
    fileCount: 5,
    packageFileCount: 3,
    sizeBytes: 1024,
    contentHash: "a".repeat(64),
    status: "ok",
  };
  return {
    parent: "D:/Comfy/custom_nodes",
    subs: [
      {
        sub,
        saved: makeSaved(n),
        state: { kind: "loaded", savedHash: "a".repeat(64), nodeCount: n },
      },
    ],
    cnt: {
      loaded: 1,
      outdated: 0,
      unimported: 0,
      error: 0,
      missing: 0,
      empty: 0,
    },
    total: 1,
  };
}

function makeCtrl(block: ParentBlock): CustomNodesSettingsController {
  const manifestByNode: CustomNodesSettingsController["manifestByNode"] = {};
  return {
    open: true,
    setOpen: vi.fn(),
    savedPaths: ["D:/Comfy/custom_nodes"],
    saveErr: null,
    loading: false,
    progress: {
      phase: "",
      done: 0,
      total: 0,
      discovered: 0,
      parent: "",
      msg: "",
    },
    parsing: false,
    perPkgParsing: {},
    report: null,
    summary: null,
    discoveredByParent: {},
    byPath: {},
    parentExpansion: {
      map: {},
      isExpanded: (k) => k === block.parent,
      hasKey: () => true,
      toggle: vi.fn(),
      set: vi.fn(),
      seedDefaults: vi.fn(),
      replace: vi.fn(),
      collapseAll: vi.fn(),
    },
    logs: [],
    consoleRef: { current: null },
    logsRef: { current: null },
    manifestByNode,
    nodeListExpansion: {
      map: {},
      isExpanded: (k) => k === PKG_PATH,
      hasKey: () => true,
      toggle: vi.fn(),
      set: vi.fn(),
      seedDefaults: vi.fn(),
      replace: vi.fn(),
      collapseAll: vi.fn(),
    },
    nodeCardExpansion: {
      map: {},
      isExpanded: () => false,
      hasKey: () => false,
      toggle: vi.fn(),
      set: vi.fn(),
      seedDefaults: vi.fn(),
      replace: vi.fn(),
      collapseAll: vi.fn(),
    },
    onParseAll: () => Promise.resolve(),
    onParseSingle: () => Promise.resolve(),
    onParseAllParent: () => Promise.resolve(),
    parentBlocks: [block],
    totalAcrossParents: { loaded: 1, outdated: 0, unimported: 0, total: 1 },
  };
}

describe("NodesTab 的单包节点卡列表（窗口化 + 未量测兜底，ISSUE #2191）", () => {
  it("未量测环境（jsdom）⇒ 全量渲染兜底：200 张卡都在", () => {
    const n = 200;
    render(<NodesTab ctrl={makeCtrl(makeBlock(n))} />);
    // 兜底路径：清单里每一张卡都以名字在场（窗口化未接管 —— jsdom 量不出高度）。
    expect(screen.getByText("Node_0")).toBeTruthy();
    expect(screen.getByText("Node_199")).toBeTruthy();
  });

  it("TreeChildren 仍是行容器：列表套在它的子内容里，P36 样本不被替换", () => {
    render(<NodesTab ctrl={makeCtrl(makeBlock(30))} />);
    // 卡列表的外面就是 TreeChildren 的 rail 容器（depth=1）—— 用引导线容器的
    // 存在性钉住「没把 TreeChildren 换成自写行容器」。
    const rail = document.querySelector('[class*="border-l-"]');
    expect(rail).toBeTruthy();
  });

  it("空清单分支不被窗口化吞掉：仍念「没有列出节点类型」", () => {
    render(<NodesTab ctrl={makeCtrl(makeBlock(0))} />);
    expect(screen.getByText("此包的清单中没有列出节点类型")).toBeTruthy();
  });

  it("卡片折叠开关仍工作：点标题走 onToggle", () => {
    const n = 5;
    const ctrl = makeCtrl(makeBlock(n));
    render(<NodesTab ctrl={ctrl} />);
    fireEvent.click(screen.getByText("Node_2"));
    expect(ctrl.nodeCardExpansion.toggle).toHaveBeenCalledWith("Node_2");
  });
});

/* #5988：图标统一到 lucide、扫描失败指回重试、空目录补下一步。 */
describe("NodesTab — 图标统一 + 错误 / 空态给下一步（#5988）", () => {
  it("扫描失败：文案指回「解析全部」重试，不再出现手写 ⚠ 符号，改用 lucide", () => {
    const ctrl = { ...makeCtrl(makeBlock(2)), saveErr: "扫描失败：路径不存在" };
    const { container } = render(<NodesTab ctrl={ctrl} />);
    expect(
      screen.getByText(/扫描失败：路径不存在。检查 ComfyUI 安装路径后点「解析全部」重试/),
    ).toBeTruthy();
    expect(container.textContent).not.toContain("⚠");
    expect(container.querySelector("svg")).toBeTruthy();
  });

  it("目录内无子包：补一句可操作下一步（跳过 / 解析本目录）", () => {
    const emptyBlock: ParentBlock = {
      cnt: { empty: 0, error: 0, loaded: 0, missing: 0, outdated: 0, unimported: 0 },
      parent: "D:/Comfy/custom_nodes",
      subs: [],
      total: 0,
    };
    const ctrl = { ...makeCtrl(makeBlock(2)), parentBlocks: [emptyBlock] };
    render(<NodesTab ctrl={ctrl} />);
    expect(screen.getByText(/可跳过；或点上方「解析本目录」重新扫描/)).toBeTruthy();
  });

  it("只读徽标 / 主操作 / 状态位不再有 emoji 或手写符号", () => {
    const { container } = render(<NodesTab ctrl={makeCtrl(makeBlock(2))} />);
    for (const sym of ["🔒", "📁", "▶", "↻"]) {
      expect(container.textContent).not.toContain(sym);
    }
  });
});
