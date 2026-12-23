"use client";

import { useMemo, useState, type Dispatch, type SetStateAction, type RefObject } from "react";
import type { ManifestNodeRaw } from "~/config/custom-nodes";
import { useExpansionSet, type ExpansionSet } from "~/components/ui/expansion-set";
import type {
  DiscoveredSubpkg,
  ParseLogEntry,
  ParseProgress,
  ParseReport,
  SettingsResp,
  SummaryPkg,
} from "../types";

import { deriveParentBlocks, deriveTotals, type ParentBlock } from "./custom-nodes-blocks";
import { useCustomNodesSettingsData } from "./use-custom-nodes-settings-data";
import { useCustomNodesSettingsParse } from "./use-custom-nodes-settings-parse";

export type { ParentBlock } from "./custom-nodes-blocks";
export { consumeParseStream } from "./custom-nodes-stream";

/** 自定义节点 / 本地工作流对话框的全部状态、派生数据与操作。
 *  容器与视图组件只消费这个 controller，不自己持有任何逻辑。 */
export type CustomNodesSettingsController = {
  byPath: Record<string, SummaryPkg>;
  consoleRef: RefObject<HTMLDivElement | null>;
  discoveredByParent: Record<string, Array<DiscoveredSubpkg>>;
  loading: boolean;
  logs: Array<ParseLogEntry>;
  logsRef: RefObject<HTMLDivElement | null>;
  manifestByNode: Record<string, ManifestNodeRaw>;
  /** 节点预览卡展开集合。 */
  nodeCardExpansion: ExpansionSet;
  /** 子包「节点清单」展开集合。 */
  nodeListExpansion: ExpansionSet;
  onParseAll: () => Promise<void>;
  onParseAllParent: (parent: string) => Promise<void>;
  onParseSingle: (pkgPath: string) => Promise<void>;
  open: boolean;
  parentBlocks: Array<ParentBlock>;
  /** 父目录展开集合（`~/components/ui/expansion-set`，规范 16 §16.2.4.17）。 */
  parentExpansion: ExpansionSet;
  parsing: boolean;
  perPkgParsing: Record<string, boolean>;
  progress: ParseProgress;
  report: ParseReport | null;
  savedPaths: Array<string>;
  /** 目录配置相关错误（如 ComfyUI 路径未配置）。 */
  saveErr: string | null;
  setOpen: Dispatch<SetStateAction<boolean>>;
  summary: SettingsResp["summary"];
  totalAcrossParents: {
    loaded: number;
    outdated: number;
    total: number;
    unimported: number;
  };
};

/** 自定义节点 / 本地工作流对话框的全部状态、派生数据与操作（controller）。
 *  数据拉取与收尾在 `use-custom-nodes-settings-data.ts`，解析控制台与三处入口在
 *  `use-custom-nodes-settings-parse.ts`；本函数只做展开集合、派生分组与合并返回。 */
export function useCustomNodesSettings(): CustomNodesSettingsController {
  const [open, setOpen] = useState(false);
  const parentExpansion = useExpansionSet();
  /* 只取 `seedDefaults` 出来用在 `useCallback` 里：它的引用是稳定的
   * （`useExpansionSet` 里用 `useCallback([])` 给出），而 `parentExpansion`
   * 整个对象每次渲染都换引用（它带 `map`）—— 依赖整个对象会让那个
   * `useCallback` 每轮重建，那正是它此前 `[]` 想避免的事。 */
  const { seedDefaults: seedParentDefaults } = parentExpansion;
  // 每个子包：内联节点列表是否展开？
  const nodeListExpansion = useExpansionSet();
  // 每个 classType：节点预览卡是否展开显示端口+控件？默认折叠 —— 一个 146 节点的
  // 包会产生海量叶子，全展开会过度膨胀。
  const nodeCardExpansion = useExpansionSet();

  const data = useCustomNodesSettingsData({ open, seedParentDefaults });
  const parse = useCustomNodesSettingsParse({
    savedPaths: data.savedPaths,
    discoveredByParent: data.discoveredByParent,
    report: data.report,
    setReport: data.setReport,
    setSaveError: data.setSaveError,
    reloadFromServer: data.reloadFromServer,
  });

  // 跨所有已配置父目录的扁平子包列表。一个顶层包（如 Anima-Artist-Mixer）即便用户
  // 输入的是父 custom_nodes 路径也只显示一次 —— 不渲染父卡片本身。
  // 按父目录分组，使用户能独立折叠/展开每个源目录。每个子行通过对接到 manifest 的
  // byPath 映射携带自己的 state（loaded / outdated / unimported / error / missing）。
  const parentBlocks = useMemo(
    () => deriveParentBlocks(data.savedPaths, data.discoveredByParent, data.byPath),
    [data.savedPaths, data.discoveredByParent, data.byPath],
  );

  const totalAcrossParents = useMemo(() => deriveTotals(parentBlocks), [parentBlocks]);

  return {
    open,
    setOpen,
    savedPaths: data.savedPaths,
    saveErr: data.saveErr,
    loading: data.loading,
    progress: data.progress,
    parsing: parse.parsing,
    perPkgParsing: parse.perPkgParsing,
    report: data.report,
    summary: data.summary,
    discoveredByParent: data.discoveredByParent,
    byPath: data.byPath,
    parentExpansion,
    logs: parse.logs,
    consoleRef: parse.consoleRef,
    logsRef: parse.logsRef,
    manifestByNode: data.manifestByNode,
    nodeListExpansion,
    nodeCardExpansion,
    onParseAll: parse.onParseAll,
    onParseSingle: parse.onParseSingle,
    onParseAllParent: parse.onParseAllParent,
    parentBlocks,
    totalAcrossParents,
  };
}
