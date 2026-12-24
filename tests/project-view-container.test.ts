/**
 * 「项目内视图收进统一容器」的执行者：判**视图有没有绕开容器**（容器本身由 `src/components/studio/shell/ViewContainer.test.tsx` 在 DOM 上判）。
 * 理由：不配判据，下一个视图会照旁边文件再手抄一遍 div，形状又变成八份。钉四件事：清单视图真引了容器；源码里不许出现手写的
 * 「外层滚动 + 居中列 + 宽度上限」；`className` 不许 `max-w-*`（宽度只从 `width` 档位进来，两份类并存时生效取决于样式表顺序 = 未定义行为）；必须带无变体 `px-*`——容器刻意不管内边距（见 `ViewContainer` 文件头），漏写的表现是内容贴死容器边缘、窗口窄到 `max-w-wide` 不封顶时留白归零。判源码而非渲染结果：渲染判不出「有人手写」。
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { stripComments } from "./helpers/strip-comments";

const ROOT = process.cwd();
const STUDIO = path.join("src", "components", "studio");

/** 已收口的文档型视图。新增同类视图时先加进这张表（漏加会被下面的存在性判据问住）。 */
const DOCUMENT_VIEWS = [
  path.join(STUDIO, "panels", "HomePage.tsx"),
  path.join(STUDIO, "project-home", "ProjectHomePage.tsx"),
  path.join(STUDIO, "shell", "WorksGallery.tsx"),
  path.join(STUDIO, "models", "ModelLibrary.tsx"),
  path.join(STUDIO, "history", "HistoryList.tsx"),
  path.join(STUDIO, "queue", "QueueMonitorView.tsx"),
  path.join(STUDIO, "library", "ResourceLibrary.tsx"),
  /* #5002：资产库从 wide 收到 full 后纳入收口，防止有人把居中窄栏加回来。 */
  path.join(STUDIO, "assets", "AssetLibrary.tsx"),
  /* #5069：风格库同走文档容器 + full 档（左侧画风栏要贴齐内容区左边距）。 */
  path.join(STUDIO, "styles", "StyleLibrary.tsx"),
  /* #5125/#5126：脸库 / 服饰库 / 装饰库把页面布局收进 ResearchLibraryView 共用后，
   *  真正持有 DocumentFrame 的是那个共享视图，薄壳页面不再重复一层容器。判据要跟着
   *  容器宿主走，挂到薄壳上只会得到「没抽出任何 className」的假红（ISSUE #5271）。 */
  path.join(STUDIO, "research", "ResearchLibraryView.tsx"),
  path.join(STUDIO, "canvas", "ProjectOutputs.tsx"),
  // 这三屏是「浮层入口 → 视图」那一批改出来的，收口时漏登记，所以它们各自漏掉的
  // 约定（左右内边距）在这里第一次有了执行者。
  path.join("src", "components", "console", "ConsoleView.tsx"),
];

/** 已收口的工作区型视图。
 *
 * 画布（`ProjectCanvas`）与成片（`FilmStudio`）**刻意不在清单上**：成片根上有 `absolute inset-0` 光斑，锚的是更外层定位祖先，容器带 `relative` 会让它改锚到外框（少盖住页签条那一条），属外观决定；画布是 ReactFlow 的尺寸父级兼拖放目标（`onDragOver` / `onDrop` 在它身上），没有重复形状可收，套壳只是多一层。
 */
const WORKSPACE_VIEWS = [
  path.join(STUDIO, "workflow-library", "WorkflowLibrary.tsx"),
  path.join("src", "components", "workshop", "WorkshopPipeline.tsx"),
  /* 这一屏从文档型挪到工作区型（换壳是布局决定，见 `ModeContractView.tsx` 文件头，ISSUE #1870 / #1871）：模式清单收成
     左侧树形页签后，文档型那层「整屏一条滚动条 + 居中窄栏」会让树随正文被推走且没有可依附的定高边界。于是上面那条「className
     必须带无变体 `px-`」对它**不再适用**（不是豁免）——它判的是居中列没封顶时留白归零，这屏没有居中列；留白下移到屏内，
     实测在 `ModeContractEditorView.tsx` 的页眉与两栏容器（`px-4 sm:px-8`），那层本身是判据看得见的调用点。 */
  path.join("src", "components", "workshop", "mode-contract", "ModeContractView.tsx"),
  /* 「模型适配」同款迁移（ISSUE #3622）：模型清单收成左侧树形页签（图像 / 视频
     分组）后，与模式契约同一布局决定 —— 左栏要有定高边界可依附，文档型的
     整屏滚动条装不下这个形状。 */
  path.join("src", "components", "workshop", "ModelAdaptersViewParts-2.tsx"),
];

/** 剥注释再判：说明文字里出现 `max-w-300` 不等于有人手写那一层。 */
function codeOf(rel: string): string {
  return stripComments(readFileSync(path.join(ROOT, rel), "utf8"));
}

/** 该文件里每一处 `<DocumentFrame …>` 传进去的 `className`（没传则跳过）。 */
function frameClassNamesOf(rel: string): Array<string> {
  const out: Array<string> = [];
  const code = codeOf(rel);
  for (const m of code.matchAll(/<DocumentFrame\b/g)) {
    const className = frameClassNameOf(code, m.index + m[0].length);
    if (className !== undefined) {
      out.push(className);
    }
  }
  return out;
}

/** 只认**顶层**的 `className`，并把开标签结束的 `>` 按花括号深度判：
 *  `backdrop={…}` 里的嵌套元素（含它自己的 `/>` 与 `className`）不算开标签的一部分 ——
 *  拿「第一个 `>` / 第一个 className」当前者会把外层属性读错位。 */
function frameClassNameOf(code: string, start: number): string | undefined {
  const attr = 'className="';
  let braces = 0;
  for (let i = start; i < code.length; i += 1) {
    const ch = code[i];
    if (ch === "{") {
      braces += 1;
    } else if (ch === "}") {
      braces -= 1;
    } else if (ch === ">" && braces === 0) {
      return undefined;
    } else if (braces === 0 && code.startsWith(attr, i)) {
      const end = code.indexOf('"', i + attr.length);
      return end === -1 ? undefined : code.slice(i + attr.length, end);
    }
  }
  return undefined;
}

describe("统一容器的接入约定（文档型）", () => {
  it("清单不为空，且每一项都还在磁盘上（改名/搬走要先同步这张表）", () => {
    // 扫描面为空时，下面那组 it.each 会因为「没人可判」而假绿 —— 先把它钉住。
    expect(DOCUMENT_VIEWS.length).toBeGreaterThanOrEqual(8);
    for (const rel of DOCUMENT_VIEWS) {
      expect(existsSync(path.join(ROOT, rel)), `${rel} 读不到`).toBe(true);
    }
  });

  /* SAFETY: 类型断言已复核 */
  it.for(DOCUMENT_VIEWS.map((rel) => [rel] as [string]))(
    "%s 引了容器，且没再手写那一串形状",
    ([rel]) => {
      const code = codeOf(rel);
      expect(code, `${rel} 没用 DocumentFrame`).toContain("DocumentFrame");
      expect(code).not.toMatch(/className="h-full overflow-y-auto"/);
      expect(code).not.toMatch(/mx-auto[^"]*max-w-/);
      expect(code).not.toMatch(/max-w-\d{3}/);
    },
  );

  it("传给容器的 className 里没有第二份宽度", () => {
    const offenders: Array<string> = [];
    for (const rel of DOCUMENT_VIEWS) {
      if (frameClassNamesOf(rel).some((c) => c.includes("max-w-"))) {
        offenders.push(rel);
      }
    }
    expect(offenders, "这些视图在 className 里写了 max-w").toEqual([]);
  });

  it("传给容器的 className 都带无变体的左右内边距（px-*）", () => {
    /* 只认无变体的 `px-`：`sm:px-8` 在断点以下不生效，而贴边恰恰发生在窗口变窄
       的那一侧 —— 只写带变体的那一半等于没写。 */
    const offenders: Array<string> = [];
    for (const rel of DOCUMENT_VIEWS) {
      const classNames = frameClassNamesOf(rel);
      /* 前置断言：抽不到 className 时上面那个循环会「没人可判」而假绿 —— 那等于
         这一档对整屏失效，必须当场红，而不是安静放过。 */
      expect(
        classNames.length,
        `${rel} 没被抽出任何 <DocumentFrame> 的 className，判据对它失效`,
      ).toBeGreaterThan(0);
      for (const className of classNames) {
        if (!/(?:^|\s)px-/.test(className)) {
          offenders.push(`${rel} :: ${className}`);
        }
      }
    }
    expect(offenders, "这些视图把内容铺到了容器边缘：居中列没封顶时左右留白归零").toEqual([]);
  });
});

describe("统一容器的接入约定（工作区型）", () => {
  it("清单不为空，且每一项都还在磁盘上", () => {
    expect(WORKSPACE_VIEWS.length).toBeGreaterThanOrEqual(2);
    for (const rel of WORKSPACE_VIEWS) {
      expect(existsSync(path.join(ROOT, rel)), `${rel} 读不到`).toBe(true);
    }
  });

  /* SAFETY: 类型断言已复核 */
  it.for(WORKSPACE_VIEWS.map((rel) => [rel] as [string]))(
    "%s 引了 WorkspaceFrame，且不再自己写几何或页面滚动",
    ([rel]) => {
      const code = codeOf(rel);
      expect(code, `${rel} 没用 WorkspaceFrame`).toContain("WorkspaceFrame");
      /* `min-h-screen` 在壳里等于又开一个视口高：内容一高就出现「壳的滚动条 +
         这一屏的滚动条」双层滚动（工坊屏原先正是这个形状）。 */
      expect(code).not.toMatch(/min-h-screen/);
      // 容器那串几何不许在视图里再抄一遍。
      expect(code).not.toMatch(/className="flex h-full[^"]*flex-col overflow-hidden"/);
    },
  );

  it("调用点不再给工作区型包一层滚动容器（双层滚动的另一半）", () => {
    const page = codeOf(path.join("src", "app", "workspace", "page.tsx"));
    expect(page, "工坊的滚动条归它自己的容器管，调用点再包一层就是两条叠着").not.toMatch(
      /<div className="h-full overflow-y-auto">\s*<WorkshopPipeline/,
    );
  });
});
