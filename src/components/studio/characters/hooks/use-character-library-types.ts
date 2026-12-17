"use client";

// #6444 拆件：角色库 hook 的**类型契约**（四个行类型 + `CharacterLibraryController`）。
// 被主 hook 与子 hook 共同引用，住叶子避免成环；纯类型，无运行时代码。

import type { RouterOutputs } from "~/trpc/react";
import type { CharacterStatusFilter } from "~/components/studio/characters/character-status";

export type CharacterListItem = Omit<
  RouterOutputs["characterLibrary"]["list"]["items"][number],
  "createdAt"
> & {
  createdAt: string;
};

/** 详情接口的行形状。 */
export type CharacterDetail = RouterOutputs["characterLibrary"]["detail"];

/** 工作流库列表行（生图工作流选择器用）。 */
export type WorkflowRow = RouterOutputs["workflow"]["list"]["workflows"][number];

/**
 * 生成历史行：一张候选立绘对应一次生图任务，由详情页按候选的 taskId / url 对上号。
 * 形状直接取服务端 router 出参，避免 UI 侧另抄一份会漂移的契约。
 */
export type CharacterHistoryRow = RouterOutputs["characterLibrary"]["history"][number];

/** 生成对账的轮询间隔（有生成中角色时；确定性短间隔，ISSUE #4118 口径）。 */
export type CharacterLibraryController = {
  /** 并入一批角色 id（全选当前筛选 / Shift 范围）。 */
  addCharacterSelection: (ids: ReadonlyArray<string>) => void;
  /** 单条取消正在生成的角色任务（只对有 taskId 的生成中行生效）。 */
  cancelOne: (id: string) => Promise<void>;
  /** 取消删除（ConfirmDialog 的关闭侧）。 */
  cancelRemove: () => void;
  /** 清空角色多选。 */
  clearCharacterSelection: () => void;
  /** 清空详情里的候选立绘勾选。 */
  clearPortraitSelection: () => void;
  /** 清空标签筛选（#5816）。 */
  clearTags: () => void;
  /** 关闭详情弹层（open 由 detailId 派生，不清掉它就「关不掉」）。 */
  closeDetail: () => void;
  /** 删除（非阻塞确认由视图挂 ConfirmDialog 承接）。 */
  confirmRemove: () => Promise<void>;
  /** 手工创建角色（标签由服务端从描述提取）。 */
  createCharacter: (values: {
    archetype: string;
    description: string;
    gender: string;
    name: string;
  }) => Promise<boolean>;
  /** 创建进行中（按钮禁用）。 */
  creating: boolean;
  /** 删除详情里勾选的候选立绘；成功清勾选并刷新 detail / list。 */
  deleteSelectedPortraits: () => Promise<boolean>;
  /** 删除进行中（按钮禁用）。 */
  deleting: boolean;
  /** 删除选中候选进行中（按钮禁用）。 */
  deletingPortraits: boolean;
  /** 详情弹层的内容（打开时现取；关闭时为 null）。 */
  detail: CharacterDetail | null;
  /** 详情弹层正在展示的角色 id。 */
  detailId: string | null;
  detailLoading: boolean;
  /** 空态文案（区分「还没有角色」与「当前筛选下没有」）。 */
  empty: { hint: string; title: string };
  /** 批量生图（入队后立即刷新列表；进度由轮询对账推进）。显式 ids 可重跑已就绪角色。 */
  enqueueGeneration: (workflowId: string, limit: number, ids?: Array<string>) => Promise<boolean>;
  /** 生图入队进行中（按钮禁用）。 */
  enqueuing: boolean;
  /** 最近一次批量打分发现的问题立绘数（null = 还没打过分）。 */
  flaggedCount: number | null;
  /** 是否存在「生成中」角色（驱动轮询与按钮态）。 */
  generating: boolean;
  /** 当前角色的全部生成历史（null = 没打开详情 / 还没取到）。 */
  history: Array<CharacterHistoryRow> | null;
  /** 生成历史读取失败的原因（#5984 P1-b）：null = 没失败或正在重试。 */
  historyError: string | null;
  /** 生成历史在取数中。 */
  historyLoading: boolean;
  /** 当前角色是否正在取消任务（防连点判据，视图不自己记 id）。 */
  /** 反选当前筛选结果（集合外的选中保留）。 */
  invertCharacterSelection: (ids: ReadonlyArray<string>) => void;
  isCancelBusy: (id: string) => boolean;
  /** 角色行（列表接口的形状）。 */
  items: Array<CharacterListItem>;
  /** 列表查询失败的可读原因（#6096：读失败 ≠ 角色库是空的）。null = 没失败。 */
  listError: string | null;
  loading: boolean;
  /** 打开详情弹层。 */
  openDetail: (id: string) => void;
  /** 打开删除确认弹窗（非阻塞，与资产库同一纪律）。 */
  openRemove: (id: string) => void;
  /** 关键词（受控输入）。 */
  q: string;
  refresh: () => void;
  /** 重新生成有问题的立绘（低分者退回待生成并按原链入队）。 */
  regenerateFlagged: () => Promise<boolean>;
  /** 重生成进行中（按钮禁用）。 */
  regenerating: boolean;
  /** 待删除目标（ConfirmDialog 的 open 侧）。 */
  removeTarget: string | null;
  /** 重取当前角色的生成历史（#5984 P1-b）：历史错误态的「重试」出口。 */
  retryHistory: () => void;
  /** 重试读取列表（#6096 错误态出口）。 */
  retryList: () => void;
  /** 质量打分（批量）：依次给每张已就绪立绘打分；返回有问题的张数（失败 = -1）。 */
  scoreAllQuality: () => Promise<number>;
  /** 质量打分（单张，详情弹窗用）。 */
  scoreOne: (id: string) => Promise<boolean>;
  /** 批量打分进行中（按钮禁用）。 */
  scoring: boolean;
  /** 预置一批角色（组合式生成器；同种子重跑幂等）。 */
  seed: (count: number) => Promise<boolean>;
  seeding: boolean;
  /** 角色卡多选（批量生图只对选中的 id 入队）。 */
  selectedCharacterIds: Array<string>;
  /** 选中 id 的集合视图：卡片判 selected 用 O(1) 的 has，不再逐项 includes。 */
  selectedCharacterIdSet: ReadonlySet<string>;
  /** 详情里勾选待删的候选立绘 url。 */
  selectedPortraitUrls: Array<string>;
  /** 当前选中的标签（多选，AND 语义）。 */
  selectedTags: Array<string>;
  /** 关键词输入。 */
  setQ: (q: string) => void;
  /** 切状态过滤档。 */
  setStatus: (status: CharacterStatusFilter) => void;
  status: CharacterStatusFilter;
  /** 状态角标（各状态角色数）。 */
  statusCounts: Record<string, number>;
  /** 手动触发一次生成对账（轮询之外的即时口）。 */
  syncNow: () => void;
  /** 标签分面（当前过滤条件下每个标签的命中数，降序）。 */
  tagFacets: Array<{ count: number; tag: string }>;
  /** 切换一张角色卡的多选态。 */
  toggleCharacterSelection: (id: string) => void;
  /** 切换一张候选立绘的删除勾选态。 */
  togglePortraitSelection: (url: string) => void;
  /** 切换一个标签的选中态。 */
  toggleTag: (tag: string) => void;
  /** 更新角色档案（描述 / 原型变了由服务端重提标签）。 */
  updateCharacter: (
    id: string,
    values: { archetype: string; description: string; gender: string },
  ) => Promise<boolean>;
  /** 保存修改进行中（按钮禁用）。 */
  updating: boolean;
  /** 工作流库列表（生图工作流选择器；挑可执行图片工作流的职责在视图）。 */
  workflows: Array<WorkflowRow>;
  workflowsLoading: boolean;
};

/** 角色卡多选 + 详情候选勾选的状态与切换（从主 controller 拆出，守住函数长度硬闸）。 */
