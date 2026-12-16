"use client";

// 剧本阶段那一段（#6444 从 `WorkshopStageBody.tsx` 拆出）：草稿有内容就展示、没有就给
// 「新建 / 导入」入口（含拖拽投放区）。数据与动作全由宿主的 controller 透传。

import React from "react";
import { Button } from "~/components/ui/button";
import { FilePicker } from "~/components/ui/file-picker";
import { TrustedHtml } from "~/components/ui/trusted-html";
import { SCROLLBAR_VISIBLE_CLASSES } from "~/components/workshop/ScriptMarkdownEditor.parts";
import { ScriptReviewButton } from "~/components/workshop/ScriptReviewButton";
import { StageBoundary, LazyScriptGenerator } from "./WorkshopStageChrome";
import type { WorkshopStageViewProps } from "./workshop-stage-view-types";

/**
 * 剧本阶段那一段：草稿有内容就展示、没有就给「新建 / 导入」入口（含拖拽投放区）。
 * 切出来的是**版面**这一层，数据与动作全由宿主的 controller 透传（§12.13 函数长度闸）。
 *
 * 版式（专业编剧工具的形状）：左侧按阅读版心展示剧本，右侧固定一栏放项目信息与
 * 剧本工具。空态与已有内容共用同一副骨架，切换时版面不跳。
 */
export const ScriptStage = ({
  meta,
  setMeta,
  scriptMarkdown,
  setScriptMarkdown,
  scenes,
  scriptPreviewHtml,
  scriptPicker,
  scriptDropZone,
  openScriptEditor,
}: Pick<
  WorkshopStageViewProps,
  | "meta"
  | "setMeta"
  | "scriptMarkdown"
  | "setScriptMarkdown"
  | "scenes"
  | "scriptPreviewHtml"
  | "scriptPicker"
  | "scriptDropZone"
  | "openScriptEditor"
>) => {
  /* 正文字数（去空白字符）：读库/读草稿都是既有状态，这里只派生展示读数。 */
  const scriptChars = React.useMemo(
    () => scriptMarkdown.replaceAll(/\s+/g, "").length,
    [scriptMarkdown],
  );
  const hasScript = scriptMarkdown.trim().length > 0;
  const scriptSectionRef = React.useRef<HTMLElement | null>(null);
  /* 生成成功后把视线带回左侧剧本：滚到内容区并把它设为焦点（#5949）。
   * 目标不是「编辑剧本」按钮 —— 那会顺手打开编辑器，用户只是来核对结果的。 */
  const revealScript = React.useCallback(() => {
    const node = scriptSectionRef.current;
    if (node === null) {
      return;
    }
    node.scrollIntoView({ behavior: "smooth", block: "start" });
    node.focus({ preventScroll: true });
  }, []);

  return (
    <div
      /* 吃满段内剩余高度（父级 `StageShell` 已给 `flex-1`）：剧本卡片要一路
         撑到内容区底边，内层正文区才用得上 `flex-1`（ISSUE #6218）。 */
      className={[
        "flex min-h-0 flex-1 flex-col",
        scriptDropZone.active ? "outline-info/60 outline-2 -outline-offset-2" : "",
      ].join(" ")}
      onDragEnter={scriptDropZone.onDragEnter}
      onDragLeave={scriptDropZone.onDragLeave}
      onDragOver={scriptDropZone.onDragOver}
      onDrop={scriptDropZone.onDrop}
    >
      {/* 拖拽进行中的提示条（#4827）：随文档流插在内容上方 —— 沿工作流库列表
       * 投放区的既有形状（outline 高亮 + 提示条），不造绝对定位覆盖层：
       * 那是 overlay-z 刻度（§16.2.5）与空态卡判据（P75）都要管的形状，
       * 投放区也用不着（drop 直接落在本页内容上）。 */}
      {scriptDropZone.active && (
        <p className="border-info/30 bg-info/10 text-info-strong mb-4 rounded-xl border px-3 py-1.5 text-center text-xs">
          松开导入剧本（.md / .txt）
        </p>
      )}

      <div className="grid min-h-0 min-w-0 flex-1 grid-rows-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0">
          {hasScript ? (
            /* ── 已有剧本内容：阅读版心 + 固定工具栏 ── */
            <section
              aria-label="剧本内容"
              /* `h-full` + `min-h-0`：外层 `div.min-w-0` 是网格项、被拉满列高，
                 卡片跟着吃满，正文区才能用 `flex-1` 一路撑到内容区底部；
                 `min-h-0` 是 flex 子项被允许缩到内容以下的那个前提。 */
              className="border-border bg-surface flex h-full min-h-0 min-w-0 flex-col rounded-2xl border"
              ref={scriptSectionRef}
              tabIndex={-1}
            >
              <div className="border-border flex flex-wrap items-center gap-2 border-b px-5 py-3">
                <h3 className="u-title">剧本内容</h3>
                <span className="text-ink-muted bg-subtle text-2xs rounded-full px-2.5 py-0.5 tabular-nums">
                  约 {scriptChars} 字
                </span>
                {scenes.length > 0 && (
                  <span className="text-ink-muted bg-subtle text-2xs rounded-full px-2.5 py-0.5">
                    场景 {scenes.length}
                  </span>
                )}
                <div className="ml-auto flex items-center gap-2">
                  {/* 剧本评审闭环入口（FR-QA-07 ④ · #2478）：改写成功把新剧本喂回编辑器。 */}
                  <ScriptReviewButton onScriptRevised={setScriptMarkdown} />
                  {/* 品牌渐变每屏只一处：与空态的「新建剧本」处在互斥分支上。 */}
                  <Button
                    className="px-4"
                    onClick={openScriptEditor}
                    type="button"
                    variant="primary-solid"
                  >
                    编辑剧本
                  </Button>
                </div>
              </div>
              {/* 阅读版心：正文行宽收在 70~76 字符，长剧本也按「一页纸」居中，
                  不再横向铺满整屏（行宽过宽会明显降低阅读速度）。

                  高度走 `flex-1`（父级 `section` 是 `flex-col`）而不是
                  `max-h-[calc(100vh-19rem)]`：那个魔法数取的是「一屏减去顶栏 / 段头 /
                  工具栏」的总和，短剧本不溢出时滚动条就停在文字末尾、离窗口底部还剩
                  一大截（ISSUE #6218 的现场）。改成吃满剩余高度 —— 卡片底边贴着
                  内容区底边，滚动条因此贴到窗口底部；剧本比一屏长时代滚动条仍照旧
                  出现。`min-h-80` 保住空 / 短剧本时的最小阅读高度（不必再加
                  `min-h-0`：`min-h-*` 是同一个属性，后者会把这 20rem 的最小高度盖掉）。 */}
              <div className={`${SCROLLBAR_VISIBLE_CLASSES} bg-bg/40 min-h-80 flex-1 p-6`}>
                <TrustedHtml
                  className="text-ink-subtle mx-auto max-w-[74ch] text-sm leading-8"
                  html={scriptPreviewHtml}
                />
              </div>
            </section>
          ) : (
            /* ── 暂无剧本：新建 / 导入 + 流程指引 ── */
            <section className="border-border bg-surface rounded-2xl border p-6">
              <div className="mx-auto flex max-w-2xl flex-col gap-5">
                <div>
                  <h3 className="u-title">新建剧本</h3>
                  <p className="text-ink-soft mt-1.5 text-xs leading-relaxed">
                    可直接编写 markdown 剧本，或导入本地 .md / .txt 文件 ——
                    也可以把文件直接拖到本页。 右侧「剧本工具」还能用一句话灵感生成完整剧本。
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    className="bg-subtle text-ink hover:bg-surface-2 px-4"
                    onClick={scriptPicker.open}
                    type="button"
                    variant="ghost"
                  >
                    导入剧本
                  </Button>
                  <Button
                    className="px-4"
                    onClick={openScriptEditor}
                    type="button"
                    variant="primary-solid"
                  >
                    新建剧本
                  </Button>
                  <FilePicker {...scriptPicker.inputProps} />
                </div>
                {/* 三步流程：让空态直接回答「写完之后会怎样」，而不是一块空卡片。 */}
                <ol className="text-ink-soft text-2xs grid gap-2 leading-relaxed sm:grid-cols-3">
                  <li className="border-border bg-bg/40 rounded-lg border px-3 py-2">
                    <span className="text-ink block font-medium">1 · 写剧本</span>
                    编写 / 导入完整剧本，自动解析场景。
                  </li>
                  <li className="border-border bg-bg/40 rounded-lg border px-3 py-2">
                    <span className="text-ink block font-medium">2 · 提取角色与分镜</span>
                    在后续阶段从剧本提取角色卡与镜头序列。
                  </li>
                  <li className="border-border bg-bg/40 rounded-lg border px-3 py-2">
                    <span className="text-ink block font-medium">3 · 生成画面</span>
                    镜头提示词自动带入生图与视频阶段。
                  </li>
                </ol>
              </div>
            </section>
          )}
        </div>

        {/* 右栏固定：项目信息 + 剧本工具。已有剧本时仍然可用（改类型 / 重写剧本）。 */}
        <aside aria-label="剧本工具" className="min-w-0">
          <StageBoundary label="剧本工具">
            <LazyScriptGenerator
              hasScript={hasScript}
              meta={meta}
              onMetaChange={setMeta}
              onRevealScript={revealScript}
              onScriptChange={setScriptMarkdown}
            />
          </StageBoundary>
        </aside>
      </div>
    </div>
  );
};
