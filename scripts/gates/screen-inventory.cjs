#!/usr/bin/env node
/* oxlint-disable max-lines -- 存量超长文件（400 行上限）：待拆件时移除本禁用，新文件仍受约束 */
/**
 * 界面清单 —— 从代码派生「这个应用到底有哪些屏、每一屏由哪些文件渲染」（ISSUE #6085）。
 *
 * ## 它治的是哪一类红
 *
 * 设计判据的产物形态是「**按文件**判」（`check-visual-rhythm` / `check-design-slop` /
 * `check-motion-contract` / `check-overlay-z` / `check-ui-primitives` 全部如此），
 * 而界面评审的真实形态是「**按屏**判」：一屏好不好看取决于这一屏上同时出现的东西，
 * 不取决于某一行的间距挡位。仓库里没有把前者归并成后者的那一层，
 * 于是「27 个导航视图 + 12 个设置分区 + 一批浮层」全都只能靠人手逐屏过（§3.16.2）。
 *
 * ## 为什么清单要**派生**而不是写死
 *
 * 写死一份清单就是一份「会静默失效的清单」（§12.18）：新增一个视图而清单没跟上，
 * 那一屏从此不进审计面，而账面全绿。所以这一份从代码现算：
 *
 *   `NavItems.tsx` 的 `WorkspaceView` 联合类型   → 界面 id 的唯一出处
 *   `LazyViews.tsx` 的 `lazyView("<id>", …)`       → 视图 → 模块路径
 *   `WorkspaceViewStack.tsx` 的 `case "<id>":`      → 视图 → 组件名
 *   `SettingsPageView.tsx` 的 `Record<Section, …>` → 设置分区 → 组件名
 *
 * 任何一处对不上，派生结果就少一屏 —— 缺口是**看得见**的（`missing` 那一栏）。
 *
 * ## 屏幕的文件集怎么定
 *
 * 入口组件 + 它的**静态 import 闭包**（限视图层：`src/components/**` 与
 * `src/app/(main)/**`，排除基元库 `src/components/ui/**` 与测试 / 故事文件）。
 * 闭包**不穿过 barrel**（`index.ts` 只算一个文件，不沿它再展开）——
 * 否则一个 `import { HomePage } from "~/components/studio"` 就会把画布引擎整棵树拖进来。
 *
 * ## 边界（别把它读成「什么都管了」）
 *
 * · 它只回答「有哪些屏 / 每屏由哪些文件组成」，**不判断任何界面好不好**。
 * · 它不替附属界面（浮层 / 面板 / 弹窗）找实现 —— 那批没有代码侧的单一出处，
 *   在 `EXTRA_SURFACES` 里逐条声明，**声明的文件不存在 ⇒ 清单漂移**（报出来，不静默）。
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "../..");

/** 界面 id 的唯一出处。 */
const NAV_ITEMS_REL = "src/components/studio/NavItems.tsx";
/** 视图 → 模块路径（懒加载声明）。 */
const LAZY_VIEWS_REL = "src/components/studio/LazyViews.tsx";
/** 视图 → 组件（非懒加载的那几个）。 */
const VIEW_STACK_REL = "src/components/studio/WorkspaceViewStack.tsx";
/** 设置分区 → 组件。 */
const SETTINGS_PAGE_VIEW_REL = "src/app/(main)/settings/SettingsPageView.tsx";
/** 设置分区 id → 中文名。 */
const SETTINGS_SECTIONS_REL = "src/app/(main)/settings/hooks/use-settings-page-types.ts";

/** 单屏文件集的上限（防病态闭包把一次审计拖成全仓扫描）。 */
const MAX_FILES_PER_SCREEN = 250;

/**
 * 不在导航里、但**确实是一屏界面**的那些：应用外壳、命令面板、消息中心面板、反馈弹窗、
 * 日志面板、镜头评审弹窗、视频队列弹窗。
 *
 * 这批没有代码侧的单一出处（它们由各处的「打开」动作唤起，不在 `WorkspaceView` 里），
 * 所以在这里逐条声明 —— 声明面本身由本文件的存在性检查守着：
 * **文件不在了 ⇒ 清单漂移**，报出来而不是静默少一屏。
 *
 * @type {ReadonlyArray<{ id: string, label: string, files: readonly string[] }>}
 */
const EXTRA_SURFACES = [
  {
    id: "shell",
    label: "应用外壳（侧栏 / 顶栏 / 页签条）",
    files: [
      "src/components/studio/AppShell.tsx",
      "src/components/studio/TopBar.tsx",
      "src/components/studio/ShellTabs.tsx",
      "src/components/studio/SidebarBrand.tsx",
      "src/components/studio/TitleBar.tsx",
      "src/components/studio/WindowTitleBar.tsx",
    ],
  },
  {
    id: "command-palette",
    label: "命令面板",
    files: ["src/components/studio/CommandPalette.tsx"],
  },
  {
    id: "message-center",
    label: "消息中心面板",
    files: ["src/components/message-center/MessageCenterPanel.tsx"],
  },
  {
    id: "feedback",
    label: "反馈弹窗",
    files: ["src/components/feedback/FeedbackDialog.tsx"],
  },
  {
    id: "logs",
    label: "日志面板",
    files: ["src/components/studio/logs/LogPanel.tsx"],
  },
  {
    id: "agent-review",
    label: "镜头评审弹窗",
    files: ["src/components/agent-run/ShotReviewDialog.tsx"],
  },
  {
    id: "video-queue",
    label: "视频队列弹窗",
    files: ["src/components/studio/VideoQueueModal.tsx"],
  },
  {
    id: "project-gate",
    label: "项目入口闸",
    files: ["src/components/studio/ProjectGate.tsx"],
  },
];

/**
 * @typedef {object} Screen
 * @property {string} id
 * @property {string} label
 * @property {"view" | "section" | "surface"} kind
 * @property {string | null} entry 入口文件（相对仓库根，正斜杠）
 * @property {string[]} files 该屏的文件集
 */

/**
 * 「视图栈那一跳推出来的组件」**再取一次入口**：`./LazyViews` 取的要走 `lazyExports`
 * 表、其余按 barrel 解析。解析不出就是 null（调用方记进 missing）。
 *
 * @param {string} id
 * @param {{caseTags: Map<string, string>, lazyExports: Map<string, string>,
 *          stackImports: Map<string, string>}} tables
 * @returns {string | null}
 */
function resolveEntryFromTag(id, tables) {
  const tag = tables.caseTags.get(id);
  const tagMod = tag ? tables.stackImports.get(tag) : undefined;
  if (!tag || !tagMod) {
    return null;
  }
  const direct = resolveModuleFile(tagMod, VIEW_STACK_REL);
  if (!direct) {
    return null;
  }
  if (direct === LAZY_VIEWS_REL) {
    /* 视图栈从 `./LazyViews` 取的那几个组件 —— 真正的实现路径在 LazyViews 里。 */
    const lazyMod = tables.lazyExports.get(tag);
    return lazyMod ? resolveModuleFile(lazyMod, LAZY_VIEWS_REL) : null;
  }
  return /(?:^|\/)index\.tsx?$/.test(direct) ? resolveFromBarrel(direct, tag) : direct;
}

/**
 * 读仓库内文件；读不到返回 null（**不抛** —— 清单派生要在「缺件」时给出可读结论）。
 * @param {string} rel 相对仓库根的路径
 * @returns {string | null}
 */
function readRepo(rel) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) {
    return null;
  }
  return fs.readFileSync(abs, "utf8");
}

/**
 * `NavItems.tsx` 的 `WorkspaceView` 联合类型 —— 界面 id 的唯一出处。
 * @param {string} src
 * @returns {string[]}
 */
function parseViewIds(src) {
  const m = src.match(/export type WorkspaceView\s*=\s*(?<union>[\s\S]*?);/);
  if (!m?.groups?.union) {
    return [];
  }
  /** @type {string[]} */
  const ids = [];
  for (const hit of m.groups.union.matchAll(/"(?<id>[^"]+)"/g)) {
    const id = hit.groups?.id;
    if (id && !ids.includes(id)) {
      ids.push(id);
    }
  }
  return ids;
}

/**
 * 导航注册表里的 id → 中文名。
 * @param {string} src
 * @returns {Map<string, string>}
 */
function parseLabels(src) {
  /** @type {Map<string, string>} */
  const labels = new Map();
  for (const m of src.matchAll(/id:\s*"(?<id>[^"]+)"[\s\S]{0,400}?label:\s*"(?<label>[^"]+)"/g)) {
    const id = m.groups?.id;
    const label = m.groups?.label;
    if (id && label && !labels.has(id)) {
      labels.set(id, label);
    }
  }
  return labels;
}

/**
 * `LazyViews.tsx`：视图 id → 模块路径。
 * @param {string} src
 * @returns {Map<string, string>}
 */
function parseLazyViews(src) {
  /** @type {Map<string, string>} */
  const map = new Map();
  const re =
    /lazyView(?:<[\s\S]*?>)?\(\s*"(?<id>[^"]+)"\s*,\s*\(\)\s*=>\s*import\("(?<mod>[^"]+)"\)/g;
  for (const m of src.matchAll(re)) {
    const id = m.groups?.id;
    const mod = m.groups?.mod;
    if (id && mod && !map.has(id)) {
      map.set(id, mod);
    }
  }
  return map;
}

/**
 * `LazyViews.tsx`：导出名 → 模块路径（视图栈从 `./LazyViews` 取的那几个组件）。
 * @param {string} src
 * @returns {Map<string, string>}
 */
function parseLazyExports(src) {
  /** @type {Map<string, string>} */
  const map = new Map();
  const re =
    /export const (?<name>\w+) = lazyView(?:<[\s\S]*?>)?\(\s*"(?<id>[^"]+)"\s*,\s*\(\)\s*=>\s*import\("(?<mod>[^"]+)"\)/g;
  for (const m of src.matchAll(re)) {
    const name = m.groups?.name;
    const mod = m.groups?.mod;
    if (name && mod) {
      map.set(name, mod);
    }
  }
  return map;
}

/**
 * `WorkspaceViewStack.tsx`：视图 id → 组件名。
 *
 * 两种形态都认：`case "<id>":` 与 `if (view === "<id>")`（首页走的是后者）。
 * @param {string} src
 * @returns {Map<string, string>}
 */
function parseCaseTags(src) {
  /** @type {Map<string, string>} */
  const map = new Map();
  const re = /(?:case\s+|if\s*\(\s*view\s*===\s*)"(?<id>[^"]+)"/g;
  for (const m of src.matchAll(re)) {
    const id = m[1];
    if (!id || map.has(id)) {
      continue;
    }
    const rest = src.slice(m.index, m.index + 1200);
    const tag = rest.match(/<(?<tag>[A-Z][A-Za-z0-9]*)\b/)?.groups?.tag;
    if (tag) {
      map.set(id, tag);
    }
  }
  return map;
}

/**
 * 文件里的具名导入 → 模块路径。
 * @param {string} src
 * @returns {Map<string, string>}
 */
function parseNamedImports(src) {
  /** @type {Map<string, string>} */
  const map = new Map();
  for (const m of src.matchAll(
    /import\s+(?:type\s+)?\{(?<names>[^}]*)\}\s+from\s+"(?<mod>[^"]+)"/g,
  )) {
    const mod = m.groups?.mod;
    for (const raw of (m.groups?.names ?? "").split(",")) {
      const name =
        raw
          .trim()
          .replace(/^type\s+/, "")
          .split(/\s+as\s+/)
          .pop()
          ?.trim() ?? "";
      if (name && mod && !map.has(name)) {
        map.set(name, mod);
      }
    }
  }
  return map;
}

/**
 * 设置分区表：`Record<Section, ReactNode>` 字面量里的 `分区 id → 该分区用到的组件们`。
 *
 * 一段分区正文可能是 fragment（`appUpdate` 是 `<AppUpdateSection/> + <UpdateCheckSection/>`），
 * 所以按**分区块**切（键在行首、下一键之前是一整段），把段里所有组件名收齐。
 * @param {string} src
 * @returns {Map<string, string[]>}
 */
function parseSectionTags(src) {
  /** @type {Map<string, string[]>} */
  const map = new Map();
  const start = src.indexOf("const sections = useMemo(");
  const end = src.indexOf("satisfies Record<Section");
  if (start === -1 || end === -1) {
    return map;
  }
  const block = src.slice(start, end);
  const keyRe = /(?:^|\n)\s*(?<key>[a-zA-Z][\w]*):\s*(?=[(<])/g;
  const hits = [...block.matchAll(keyRe)];
  for (let i = 0; i < hits.length; i += 1) {
    const id = hits[i]?.groups?.key;
    if (!id) {
      continue;
    }
    const from = (hits[i]?.index ?? 0) + (hits[i]?.[0].length ?? 0);
    const to = i + 1 < hits.length ? (hits[i + 1]?.index ?? block.length) : block.length;
    const slice = block.slice(from, to);
    /** @type {string[]} */
    const tags = [];
    for (const hit of slice.matchAll(/<(?<tag>[A-Z][A-Za-z0-9]*)\b/g)) {
      const tag = hit.groups?.tag;
      if (tag && !tags.includes(tag)) {
        tags.push(tag);
      }
    }
    if (tags.length > 0) {
      map.set(id, tags);
    }
  }
  return map;
}

/**
 * 设置分区 id → 中文名（`SETTINGS_SECTIONS`）。
 * @param {string} src
 * @returns {Map<string, string>}
 */
function parseSectionLabels(src) {
  /** @type {Map<string, string>} */
  const map = new Map();
  for (const m of src.matchAll(
    /\{\s*id:\s*"(?<id>[^"]+)"\s*,\s*label:\s*"(?<label>[^"]+)"\s*\}/g,
  )) {
    const id = m.groups?.id;
    const label = m.groups?.label;
    if (id && label) {
      map.set(id, label);
    }
  }
  return map;
}

/**
 * 模块路径 → 仓库内真实文件。
 * @param {string} modPath `~/components/x/Y` 或相对路径
 * @param {string} fromRel 相对路径的基准文件
 * @returns {string | null}
 */
function resolveModuleFile(modPath, fromRel) {
  /** @type {string[]} */
  const candidates = [];
  if (modPath.startsWith("~/")) {
    const base = path.join("src", modPath.slice(2));
    candidates.push(
      `${base}.tsx`,
      `${base}.ts`,
      path.join(base, "index.tsx"),
      path.join(base, "index.ts"),
    );
  } else if (modPath.startsWith(".")) {
    const base = path.resolve(path.dirname(fromRel), modPath);
    candidates.push(
      `${base}.tsx`,
      `${base}.ts`,
      path.join(base, "index.tsx"),
      path.join(base, "index.ts"),
    );
  }
  for (const candidate of candidates) {
    const rel = path.relative(ROOT, path.resolve(ROOT, candidate)).split(path.sep).join("/");
    if (fs.existsSync(path.join(ROOT, rel))) {
      return rel;
    }
  }
  return null;
}

/**
 * barrel 里某个具名导出指向哪个文件。
 * @param {string} barrelRel barrel 文件（相对仓库根）
 * @param {string} tag 导出名
 * @returns {string | null}
 */
function resolveFromBarrel(barrelRel, tag) {
  const src = readRepo(barrelRel);
  if (!src) {
    return null;
  }
  const m = src.match(new RegExp(`export\\s*\\{[^}]*\\b${tag}\\b[^}]*\\}\\s*from\\s*"([^"]+)"`));
  if (m?.[1]) {
    return resolveModuleFile(m[1], barrelRel);
  }
  return null;
}

/**
 * 这个文件要不要进审计面。
 * @param {string} rel
 * @returns {boolean}
 */
function isAuditedFile(rel) {
  if (!/\.tsx?$/.test(rel) || rel.endsWith(".d.ts")) {
    return false;
  }
  if (/\.(?:test|stories)\.tsx?$/.test(rel)) {
    return false;
  }
  /* 基元库 `ui/**` 由「UI 控件总览」那一屏单独审，不摊到每个业务屏上。 */
  if (rel.startsWith("src/components/ui/")) {
    return false;
  }
  return rel.startsWith("src/components/") || rel.startsWith("src/app/(main)/");
}

/**
 * 文件里的静态 import（跳过 type-only 与动态 import）。
 * @param {string} src
 * @returns {string[]}
 */
function staticImportSpecifiers(src) {
  /** @type {string[]} */
  const out = [];
  for (const m of src.matchAll(/import\s+(?:type\s+)?[^;]*?\bfrom\s+"(?<mod>[^"]+)"/g)) {
    const mod = m.groups?.mod;
    if (mod) {
      out.push(mod);
    }
  }
  for (const m of src.matchAll(/\n\s*import\s+"(?<mod>[^"]+)"/g)) {
    const mod = m.groups?.mod;
    if (mod) {
      out.push(mod);
    }
  }
  return out;
}

/**
 * 入口组件的静态 import 闭包（视图层；**不穿过 barrel**）。
 * @param {string} entryRel
 * @returns {string[]}
 */
function collectScreenFiles(entryRel) {
  /** @type {Set<string>} */
  const seen = new Set();
  /**
   * 已入队的文件（**与 `seen` 分开**）。
   *
   * 为什么分开：`seen` 记的是「这个文件已经**处理过**」（它的 import 已经被展开），
   * 而入队的那一刻文件还没处理。若两者共用一个集合，被 import 到的文件在**出队时**
   * 就会命中 `seen.has(rel)` 而被跳过 —— 它的 import 永远不会被展开，
   * 闭包于是只剩「入口 + 一层直接 import」（实测：历史屏 14 份文件里没有
   * `HistoryTaskCard.tsx`，它正是 `HistoryVirtualCardGrid.tsx` 静态 import 的）。
   */
  /** @type {Set<string>} */
  const queued = new Set();
  /** @type {string[]} */
  const queue = [entryRel];
  queued.add(entryRel);
  while (queue.length > 0 && seen.size < MAX_FILES_PER_SCREEN) {
    const rel = queue.shift();
    if (!rel || seen.has(rel)) {
      continue;
    }
    seen.add(rel);
    const src = readRepo(rel);
    if (!src) {
      continue;
    }
    for (const spec of staticImportSpecifiers(src)) {
      const dep = resolveModuleFile(spec, rel);
      if (!dep || !isAuditedFile(dep) || queued.has(dep)) {
        continue;
      }
      queued.add(dep);
      /* barrel 只算一个文件，不沿它展开（否则整个 feature 树会被拖进来）。 */
      if (/^index\.tsx?$/.test(dep)) {
        seen.add(dep);
        continue;
      }
      queue.push(dep);
    }
  }
  return [...seen].sort();
}

/**
 * 派生整份界面清单。
 * @returns {{ screens: Screen[], missing: string[], drift: string[] }}
 */
function buildInventory() {
  const navSrc = readRepo(NAV_ITEMS_REL) ?? "";
  const lazySrc = readRepo(LAZY_VIEWS_REL) ?? "";
  const stackSrc = readRepo(VIEW_STACK_REL) ?? "";
  const settingsViewSrc = readRepo(SETTINGS_PAGE_VIEW_REL) ?? "";
  const settingsTypesSrc = readRepo(SETTINGS_SECTIONS_REL) ?? "";

  const viewIds = parseViewIds(navSrc);
  const labels = parseLabels(navSrc);
  const lazy = parseLazyViews(lazySrc);
  const lazyExports = parseLazyExports(lazySrc);
  const caseTags = parseCaseTags(stackSrc);
  const stackImports = parseNamedImports(stackSrc);

  /** @type {Screen[]} */
  const screens = [];
  /** @type {string[]} */
  const missing = [];

  for (const id of viewIds) {
    /** @type {string | null} */
    let entry = null;
    const mod = lazy.get(id);
    if (mod) {
      entry = resolveModuleFile(mod, LAZY_VIEWS_REL);
      if (entry && /(?:^|\/)index\.tsx?$/.test(entry)) {
        entry = null;
      }
    }
    if (!entry) {
      entry = resolveEntryFromTag(id, { caseTags, lazyExports, stackImports });
    }
    if (!entry) {
      missing.push(id);
      screens.push({ id, label: labels.get(id) ?? id, kind: "view", entry: null, files: [] });
      continue;
    }
    screens.push({
      id,
      label: labels.get(id) ?? id,
      kind: "view",
      entry,
      files: collectScreenFiles(entry),
    });
  }

  /* 设置分区：分区 id → 该分区用到的组件们 → 文件（同一份 `SettingsPageView` 的 Record 字面量）。 */
  const sectionTags = parseSectionTags(settingsViewSrc);
  const sectionImports = parseNamedImports(settingsViewSrc);
  const sectionLabels = parseSectionLabels(settingsTypesSrc);
  for (const [id, tags] of sectionTags) {
    /** @type {string[]} */
    const files = [];
    /** @type {string | null} */
    let entry = null;
    for (const tag of tags) {
      const mod = sectionImports.get(tag);
      if (!mod) {
        continue;
      }
      const file = resolveModuleFile(mod, SETTINGS_PAGE_VIEW_REL);
      if (!file) {
        continue;
      }
      entry = entry ?? file;
      for (const member of collectScreenFiles(file)) {
        if (!files.includes(member)) {
          files.push(member);
        }
      }
    }
    if (!entry) {
      missing.push(`settings:${id}`);
      continue;
    }
    screens.push({
      id: `settings:${id}`,
      label: `设置·${sectionLabels.get(id) ?? id}`,
      kind: "section",
      entry,
      files: files.sort(),
    });
  }

  /* 附属界面：声明面；文件不在了就是清单漂移。 */
  /** @type {string[]} */
  const drift = [];
  for (const surface of EXTRA_SURFACES) {
    /** @type {string[]} */
    const files = [];
    for (const file of surface.files) {
      if (!fs.existsSync(path.join(ROOT, file))) {
        drift.push(`${surface.id}：声明的文件不存在（${file}）—— 清单漂移，这一屏没进审计面`);
        continue;
      }
      files.push(file);
      /* 声明面只点名「入口」，但这一屏真正渲染的是它的子组件 ——
       * 与导航视图同一口径：入口的静态 import 闭包一并进审计面
       * （否则浮层里的行组件 / 子面板永远不在读数里）。 */
      for (const member of collectScreenFiles(file)) {
        if (!files.includes(member)) {
          files.push(member);
        }
      }
    }
    screens.push({
      id: `surface:${surface.id}`,
      label: surface.label,
      kind: "surface",
      entry: files[0] ?? null,
      files: files.sort(),
    });
  }

  return { screens, missing, drift };
}

module.exports = {
  EXTRA_SURFACES,
  MAX_FILES_PER_SCREEN,
  buildInventory,
  collectScreenFiles,
  isAuditedFile,
  parseCaseTags,
  parseLabels,
  parseLazyViews,
  parseNamedImports,
  parseSectionLabels,
  parseSectionTags,
  parseViewIds,
  readRepo,
  resolveFromBarrel,
  resolveModuleFile,
  staticImportSpecifiers,
};
