import type { WorkshopWorkflowSource } from "~/lib/workshop/generation-client";
import { ALL_WORKFLOW_TYPES } from "~/lib/workflow/workflow-types";
import { MODEL_TEST_KINDS, MODEL_TEST_KIND_LABELS } from "./model-test-config";
import type { ModelTestKind } from "./model-test-config";

/** 树形菜单的布局（浮层里的切换项；顺序即展示顺序）。 */
export type ModelTreeLayoutId = "kind" | "source" | "model";

/** 树里的来源目录：工作流三档 + 本地 Ollama + 远端 API 模型。 */
export type ModelTreeSource = WorkshopWorkflowSource | "local" | "remote";

/** 来源全集（多选筛选的取值空间；顺序即展示顺序，相关记录）。 */
export const TREE_SOURCES: ReadonlyArray<{ id: ModelTreeSource; label: string }> = [
  { id: "disk", label: "磁盘" },
  { id: "official", label: "官方" },
  { id: "cloud", label: "云端" },
  { id: "remote", label: "远端" },
  { id: "local", label: "本地" },
];

/** 树里的一片叶子 = 「某用途下、某模式可测的一个候选」。取值空间与测试页
 *  下拉一致（模型名 / `wf::<工作流id>`，见 candidateValue）；同一个候选支持
 *  多个模式时会展开成多片叶子（对应「用途 + 模式 + 模型」一格一份的会话）。 */
export type ModelTreeEntry = {
  /** 用途（图片 / 视频 / 对话）。 */
  kind: ModelTestKind;
  /** 显示名（模型标签；未封装时附状态后缀）。 */
  label: string;
  /** 本地（工作流 / Ollama）还是远端（设置页 API 条目）。 */
  local: boolean;
  /** 可测的模式码；对话没有模式维度，恒 ""。 */
  mode: string;
  /** 模型名（工作流候选 = 挂的模型标签）——「按模型」布局的聚合键。 */
  modelName: string;
  /** 来源目录；同一模型同一模式可同时有磁盘 / 官方 / 云端多片叶子。 */
  source: ModelTreeSource;
  /** 所属供应商（相关记录）：对话模型按用途布局时用它做二级目录。 */
  supplier?: string;
  /** 候选取值（candidateValue）。 */
  value: string;
};

/** 该用途下「按声明 / 适配器可测」的生成类模式码（顺序 = 工作流类型注册表）。 */
export function generativeModeCodes(kind: ModelTestKind): Array<string> {
  return ALL_WORKFLOW_TYPES.filter((type) => type.isGenerative && type.category === kind).map(
    (type) => type.code,
  );
}

export function workflowTypeLabel(code: string): string {
  return ALL_WORKFLOW_TYPES.find((type) => type.code === code)?.label ?? code;
}

/** 树节点：分组节点带 children，叶子带 entry。key 是「布局前缀 + 层级路径」
 *  的稳定串，给展开集合与用例锚定用（可访问名会随文案变，key 才是身份）。 */
export type ModelTreeNode = {
  children: Array<ModelTreeNode>;
  /** 叶子条目（分组节点没有）。 */
  entry?: ModelTreeEntry;
  key: string;
  kind?: ModelTestKind;
  label: string;
  /** 叶子标签本身就是来源名（相关记录单来源折成叶、相关记录按模型来源收成叶）：
   *  此时行内不再重复挂同一枚来源徽标（对齐相关记录「祖先已表达的维度不重复」）。 */
  labelIsSource?: boolean;
  local?: boolean;
  mode?: string;
  modelName?: string;
  source?: ModelTreeSource;
  /** 供应商分组名（相关记录）：对话模型按用途布局时的二级目录。 */
  supplier?: string;
};

export function leafNode(entry: ModelTreeEntry, key: string): ModelTreeNode {
  return { children: [], entry, key, label: entry.label };
}

/** 同一取值在同一父节点下只出现一次（防御性：装配层本就不该重复）。 */
export function dedupeLeaves(
  entries: ReadonlyArray<ModelTreeEntry>,
  keyOf: (entry: ModelTreeEntry) => string,
): Array<ModelTreeNode> {
  const seen = new Set<string>();
  const nodes: Array<ModelTreeNode> = [];
  for (const entry of entries) {
    const key = keyOf(entry);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    nodes.push(leafNode(entry, key));
  }
  return nodes;
}

export function sourceLabel(source: ModelTreeSource): string {
  return TREE_SOURCES.find((item) => item.id === source)?.label ?? source;
}

/** 一组同来源候选的叶子；keyPrefix 已包含布局与父路径，避免不同布局撞键。 */
export function buildSourceNode(
  source: ModelTreeSource,
  entries: ReadonlyArray<ModelTreeEntry>,
  keyPrefix: string,
): ModelTreeNode {
  return {
    children: dedupeLeaves(entries, (entry) => `leaf:${keyPrefix}${source}:${entry.value}`),
    key: `${keyPrefix}source:${source}`,
    label: sourceLabel(source),
    source,
  };
}

export function buildSourceNodes(
  entries: ReadonlyArray<ModelTreeEntry>,
  keyPrefix: string,
): Array<ModelTreeNode> {
  return TREE_SOURCES.flatMap((source) => {
    const sourceEntries = entries.filter((entry) => entry.source === source.id);
    return sourceEntries.length === 0 ? [] : [buildSourceNode(source.id, sourceEntries, keyPrefix)];
  });
}

/** 图片 / 视频「按用途」布局：来源不再单独占一层（相关记录）。同模型同模式下
 *  单一来源直接把模型叶挂上来；多来源才用来源分组消歧。这样截图里
 *  「图片 › 文生图 › 模型 › 官方 › 模型」的五级压到四级，点「官方」直接打开工作流。 */
export function buildSourceAsLeafNodes(
  entries: ReadonlyArray<ModelTreeEntry>,
  keyPrefix: string,
): Array<ModelTreeNode> {
  return TREE_SOURCES.flatMap((source) => {
    const sourceEntries = entries.filter((entry) => entry.source === source.id);
    if (sourceEntries.length === 0) {
      return [];
    }
    const values = new Set(sourceEntries.map((entry) => entry.value));
    if (values.size === 1) {
      /* 单一取值：来源层与模型叶合并为一片可点叶子，标签显示来源名。 */
      const entry = sourceEntries[0];
      if (entry === undefined) {
        return [];
      }
      const key = `${keyPrefix}source:${source.id}:leaf:${entry.value}`;
      return [
        {
          ...leafNode(entry, key),
          label: sourceLabel(source.id),
          labelIsSource: true,
          source: source.id,
        } satisfies ModelTreeNode,
      ];
    }
    return [buildSourceNode(source.id, sourceEntries, keyPrefix)];
  });
}

/** 对话「按用途」布局：用途下没有模式层，二级目录直接用供应商（相关记录）。
 *  供应商缺失时回落到来源名（本地 / 远端），不丢分组、也不造空壳。 */
export function buildSupplierNodes(
  entries: ReadonlyArray<ModelTreeEntry>,
  keyPrefix: string,
): Array<ModelTreeNode> {
  const groups = new Map<string, Array<ModelTreeEntry>>();
  for (const entry of entries) {
    const name = entry.supplier ?? sourceLabel(entry.source);
    const list = groups.get(name);
    if (list === undefined) {
      groups.set(name, [entry]);
    } else {
      list.push(entry);
    }
  }
  return [...groups.entries()].flatMap(([supplier, groupEntries]) => {
    const supplierKey = `${keyPrefix}supplier:${supplier}`;
    return [
      {
        children: dedupeLeaves(groupEntries, (entry) => `leaf:${supplierKey}:${entry.value}`),
        key: supplierKey,
        kind: "chat",
        label: supplier,
        supplier,
      } satisfies ModelTreeNode,
    ];
  });
}

/**
 * 同一父节点下按模型名聚合，再在模型下按来源分目录。
 *
 * `collapseSingleSource`（相关记录）：按用途布局里来源不是分类维度、只给同模型的
 * 多来源变体消歧；只有一个来源时这层没有信息量，且子叶与父模型同名，于是出现
 * 「对话 › agnes-2.5-flash › 远端 › agnes-2.5-flash」这种重复层。此时直接把叶子
 * 挂到模型节点下。按来源布局的来源层是骨架，调用方传 false 保留。
 */
export function buildModelNodes(
  entries: ReadonlyArray<ModelTreeEntry>,
  keyPrefix: string,
  /**
   * 按用途 / 按来源布局里的来源层如何收起：
   * - `collapse`（相关记录，对话）：单一来源时整层去掉，叶子直接挂模型下；
   * - `asLeaf`（相关记录，图片 / 视频）：单一来源时来源自己变成一片可点叶子；
   * - `modelLeaf`（相关记录，按来源布局）：来源已是顶层骨架，唯一取值时把模型收成
   *   直达叶（点开工作流），去掉其下重复的来源分组与同名叶子；多取值保留分组。
   */
  sourceMode: "collapse" | "asLeaf" | "modelLeaf",
): Array<ModelTreeNode> {
  const groups = new Map<string, Array<ModelTreeEntry>>();
  for (const entry of entries) {
    const list = groups.get(entry.modelName);
    if (list === undefined) {
      groups.set(entry.modelName, [entry]);
    } else {
      list.push(entry);
    }
  }
  return [...groups.entries()].flatMap(([modelName, groupEntries]) => {
    const first = groupEntries[0];
    if (first === undefined) {
      return [];
    }
    const modelKey = `${keyPrefix}model:${modelName}`;
    const sources = new Set(groupEntries.map((entry) => entry.source));
    /* 「按来源」布局（相关记录）：来源已是顶层骨架，模型层再按来源分组纯属重复。
     * 唯一取值时模型节点直接收成可点叶（点开工作流）；多取值才保留分组消歧。 */
    if (sourceMode === "modelLeaf") {
      const values = new Set(groupEntries.map((entry) => entry.value));
      if (values.size === 1) {
        const entry = groupEntries[0];
        if (entry === undefined) {
          return [];
        }
        return [
          {
            children: [],
            entry,
            key: `${modelKey}:leaf:${entry.value}`,
            kind: first.kind,
            label: modelName,
            modelName,
            source: entry.source,
          } satisfies ModelTreeNode,
        ];
      }
      return [
        {
          children: dedupeLeaves(groupEntries, (entry) => `leaf:${modelKey}:${entry.value}`),
          key: modelKey,
          kind: first.kind,
          label: modelName,
          modelName,
        } satisfies ModelTreeNode,
      ];
    }
    if (sourceMode === "collapse" && sources.size === 1) {
      return [
        {
          children: dedupeLeaves(groupEntries, (entry) => `leaf:${modelKey}:${entry.value}`),
          key: modelKey,
          kind: first.kind,
          label: modelName,
          modelName,
        } satisfies ModelTreeNode,
      ];
    }
    /* 按用途（asLeaf）：模型组只有一个来源时，来源层没有信息量 —— 不再挂
       「磁盘 / 官方 / 云端」子行：单一取值直接把模型行收成可点叶（右侧来源
       徽标由渲染层给），多取值保留模型分组并把徽标提到组头。多来源仍按来源
       消歧（上一档 #6503 的来源直达叶）。 */
    if (sourceMode === "asLeaf" && sources.size === 1) {
      const values = new Set(groupEntries.map((entry) => entry.value));
      const source = first.source;
      if (values.size === 1) {
        const entry = groupEntries[0];
        if (entry === undefined) {
          return [];
        }
        return [
          {
            ...leafNode(entry, `${modelKey}:leaf:${entry.value}`),
            kind: first.kind,
            label: modelName,
            modelName,
            source,
          } satisfies ModelTreeNode,
        ];
      }
      return [
        {
          children: dedupeLeaves(groupEntries, (entry) => `leaf:${modelKey}:${entry.value}`),
          key: modelKey,
          kind: first.kind,
          label: modelName,
          modelName,
          source,
        } satisfies ModelTreeNode,
      ];
    }
    return [
      {
        children:
          sourceMode === "asLeaf"
            ? buildSourceAsLeafNodes(groupEntries, `${modelKey}:`)
            : buildSourceNodes(groupEntries, `${modelKey}:`),
        key: modelKey,
        kind: first.kind,
        label: modelName,
        modelName,
      } satisfies ModelTreeNode,
    ];
  });
}

/**
 * 按用途布局（相关记录）：
 * - 对话没有模式层，二级目录直接用供应商（`buildSupplierNodes`），三级直接是模型；
 * - 图片 / 视频 = 用途 → 模式 → 模型 → 来源（单一来源收成可点叶，四级直达工作流）。
 *
 * `forSourceLayout=true` 时（「按来源」布局的组内）保留原口径：对话按模型、来源层
 * 不折叠 —— 那一路的来源已是顶层骨架，不套用按用途的升层规则。
 */
export function buildKindNodes(
  entries: ReadonlyArray<ModelTreeEntry>,
  keyPrefix: string,
  forSourceLayout: boolean,
): Array<ModelTreeNode> {
  const nodes: Array<ModelTreeNode> = [];
  for (const kind of MODEL_TEST_KINDS) {
    const kindEntries = entries.filter((entry) => entry.kind === kind);
    if (kindEntries.length === 0) {
      continue;
    }
    const kindKey = `${keyPrefix}kind:${kind}`;
    const children: Array<ModelTreeNode> =
      kind === "chat"
        ? forSourceLayout
          ? buildModelNodes(kindEntries, `${kindKey}:`, "modelLeaf")
          : buildSupplierNodes(kindEntries, `${kindKey}:`)
        : generativeModeCodes(kind).flatMap((code) => {
            const modeEntries = kindEntries.filter((entry) => entry.mode === code);
            if (modeEntries.length === 0) {
              return [];
            }
            return [
              {
                children: buildModelNodes(
                  modeEntries,
                  `${kindKey}:${code}:`,
                  forSourceLayout ? "modelLeaf" : "asLeaf",
                ),
                key: `${kindKey}:${code}`,
                kind,
                label: workflowTypeLabel(code),
                mode: code,
              } satisfies ModelTreeNode,
            ];
          });
    nodes.push({ children, key: kindKey, kind, label: MODEL_TEST_KIND_LABELS[kind] });
  }
  return nodes;
}

/** 「按来源」= 磁盘 / 官方 / 云端 / 远端 / 本地，组内仍是用途 → 模式 → 模型。 */
export function buildSourceTree(entries: ReadonlyArray<ModelTreeEntry>): Array<ModelTreeNode> {
  return TREE_SOURCES.flatMap((source) => {
    const sourceEntries = entries.filter((entry) => entry.source === source.id);
    if (sourceEntries.length === 0) {
      return [];
    }
    const sourceKey = `source:${source.id}`;
    return [
      {
        children: buildKindNodes(sourceEntries, `${sourceKey}:`, true),
        key: sourceKey,
        label: source.label,
        source: source.id,
      } satisfies ModelTreeNode,
    ];
  });
}

/** 「按模型」= 模型 → 模式 → 来源 → 模型叶；同名本地 / 远端候选归入同一模型组。 */
export function buildModelNameTree(entries: ReadonlyArray<ModelTreeEntry>): Array<ModelTreeNode> {
  const groups = new Map<string, Array<ModelTreeEntry>>();
  for (const entry of entries) {
    const list = groups.get(entry.modelName);
    if (list === undefined) {
      groups.set(entry.modelName, [entry]);
    } else {
      list.push(entry);
    }
  }
  return [...groups.entries()].flatMap(([modelName, groupEntries]) => {
    const first = groupEntries[0];
    if (first === undefined) {
      return [];
    }
    const modelKey = `model:${modelName}`;
    const chatEntries = groupEntries.filter((entry) => entry.kind === "chat");
    const modeNodes = ALL_WORKFLOW_TYPES.filter((type) => type.isGenerative).flatMap((type) => {
      if (type.category === "audio") {
        return [];
      }
      const modeEntries = groupEntries.filter((entry) => entry.mode === type.code);
      if (modeEntries.length === 0) {
        return [];
      }
      return [
        {
          children: buildSourceAsLeafNodes(modeEntries, `${modelKey}:${type.code}:`),
          key: `${modelKey}:${type.code}`,
          kind: type.category,
          label: type.label,
          mode: type.code,
          modelName,
        } satisfies ModelTreeNode,
      ];
    });
    return [
      {
        children: [
          ...modeNodes,
          ...(chatEntries.length === 0
            ? []
            : buildSourceAsLeafNodes(chatEntries, `${modelKey}:chat:`)),
        ],
        key: modelKey,
        kind: first.kind,
        label: modelName,
        modelName,
      } satisfies ModelTreeNode,
    ];
  });
}

/** 按布局把条目组树。三种布局共用同一份条目，只是分组维度不同。 */
export function buildModelTree(
  layout: ModelTreeLayoutId,
  entries: ReadonlyArray<ModelTreeEntry>,
): Array<ModelTreeNode> {
  if (layout === "source") {
    return buildSourceTree(entries);
  }
  if (layout === "model") {
    return buildModelNameTree(entries);
  }
  /* 按用途布局（相关记录）：对话二级用供应商、图片 / 视频单一来源收成可点叶。 */
  return buildKindNodes(entries, "", false);
}

/** 置顶组（「最近使用 / 收藏」页签与树内分组共用一份口径）。 */
export type ModelTreePinnedGroup = {
  entries: Array<ModelTreeEntry>;
  key: string;
  label: string;
};

/** 独立的「最近使用 / 收藏」页签里的树：分组维度跟着当前布局走 —— 用户选
 *  「按来源」时这一列也按来源摆，不会切过去变回按用途。 */
export function buildPinnedTree(
  layout: ModelTreeLayoutId,
  group: ModelTreePinnedGroup,
): Array<ModelTreeNode> {
  const children = buildModelTree(layout, group.entries);
  if (children.length === 0) {
    return [];
  }
  return [{ children, key: group.key, label: group.label }];
}
