"use client";

// ── 「模式契约」编辑器：纯展示视图（规范 17 §17.2 第③层）。两个入口（工坊 / 工作流库）共用同一份表单；契约本身由
// `lib/workshop/model-mode-contract` 定义，展示分组与「已改」判据来自 `mode-contract-config`。
// ISSUE #1870：模式清单收成左侧树形页签（`ModeContractModeNav`，每类可折叠、默认展开），右栏 = 当前模式编辑区，两栏各自滚动。
// 三段口径说明收进可折叠的 `ui/disclosure`（默认收起）；选中态根因与修法见 `ui/select-chip.tsx` 文件头。

import { useState } from "react";
import { ArrowDown, ArrowUp, Check, Plus, X } from "lucide-react";

import {
  customInputKindOf,
  isModeContractInputId,
  modeContractInputIdLabel,
  type ModeContract,
} from "~/lib/workshop/model-mode-contract";
import { isSeedMode } from "~/lib/workflow/seed-mode";
import { SeedModeButton } from "~/components/ui/seed-mode-button";
import {
  contractInputTypeInfo,
  contractModeLabel,
  customInputKindLabel,
  isModeContractCustomized,
} from "../mode-contract-config";
import type { ModeContractEditorController } from "../hooks/use-mode-contract-editor";
import type { ModeUsage } from "../hooks/use-mode-contract-usage";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Disclosure } from "~/components/ui/disclosure";
import { Hint } from "~/components/ui/hint";
import { PageHeader } from "~/components/ui/page-header";
import { Toggle } from "~/components/ui/toggle";
import { SectionLabel } from "~/components/ui/section-label";
import { DataLocationBadge } from "~/components/data-location/DataLocationBadge";
import { cn } from "~/lib/utils";
import { pageHeaderTitle } from "~/components/studio/NavItems";
import { useAppRuntime, type AppRuntime } from "~/components/studio/AppRuntimeContext";
import { SideNavShell } from "~/components/workshop/SideNavShell";
import { ContractCodebasePanel } from "./ContractCodebasePanel";
import { useContractDefaultsWriteBack } from "../hooks/use-contract-defaults-write-back";
import { ContractFormPreview } from "./ContractFormPreview";
import { ContractHistoryControls } from "./ContractHistoryControls";
import { ContractImpactPanel } from "./ContractImpactPanel";
import { ContractInputCatalog } from "./ContractInputCatalog";
import { ContractJsonPanel } from "./ContractJsonPanel";
import { ContractRequiredToggle } from "../ContractRequiredBadge";
import { ModeContractModeNav } from "./ModeContractModeNav";

/** 中文展示名 + 机器 id：界面上只写中文时，对不上代码 / 日志 / 配置里的 id。 */
function LabelWithId({ label, id }: { id: string; label: string }) {
  return (
    <>
      {label}
      <span className="text-ink-muted/60 text-2xs ml-1 font-mono">{id}</span>
    </>
  );
}

export function ModeContractEditorView({
  controller,
  usage,
  usageError = null,
}: {
  controller: ModeContractEditorController;
  /** 各模式的使用量（第④层取数后传入；与影响面区块同一份数字，ISSUE #5755）。 */
  usage: ReadonlyMap<string, ModeUsage>;
  /** 使用量读数失败（#6096）：非 null 时那一行显示「读取失败」而非折算出的 0。 */
  usageError?: string | null;
}) {
  const { mode, draft, stored } = controller;
  /* 开发检出才画「交回代码库」（ISSUE #5879）：判据来自探活那条通道
   * （`AppRuntimeProvider`），不在这里自己再猜一次形态。 */
  const appRuntime = useAppRuntime();

  return (
    /* 两栏分屏：高度由外层 `WorkspaceFrame` 给，这里只是把它切成一左一右。
       `min-h-0` 让两栏都能在自己的滚动条里收缩（缺了它 flex 子项不会缩到内容以外）。 */
    <div className="flex h-full min-h-0 flex-col">
      {/* 页头走 `ui/page-header`（规范 03 §3.10 / 16 §16.2.4.73）。屏名已由页签给出，
          故按 ISSUE #1693 不传可见 `title`（退成 `sr-only`），契约口径说明挂成页眉
          右侧问号的悬浮「说明」（`viewHelp()`）。**不自绘关闭按钮**：「关」由页签承担。
          横向留白只在这一层（`px-4 sm:px-8`）；上内距收成 `pt-4 sm:pt-5`（ISSUE #1871：
          换 `WorkspaceFrame` 后外壳不再给内距，而页眉可见内容只有 sr-only 屏名）。 */}
      <div className="px-4 sm:px-8">
        <PageHeader className="pt-4 pb-3 sm:pt-5" srTitle={pageHeaderTitle("mode-contract")} />
      </div>

      <div className="flex min-h-0 flex-1 gap-6 px-4 pb-5 sm:px-8">
        {/* 左栏：分类树（自己的滚动条，不推正文）。
            外壳与模型适配屏同一份 `SideNavShell`（#6108）。 */}
        <SideNavShell
          heading={
            /* 树的可见名（也是这一屏的稳定内容锚点）—— 不与 `aria-label` 重复，
                后者说的是「这个导航区块叫什么」，这里说的是「选什么」。 */
            <SectionLabel>选择要配置的模式</SectionLabel>
          }
          label="模式契约导航"
        >
          <ModeContractModeNav
            activeMode={mode}
            onBatchApply={(modes) => {
              void controller.applyToModes(modes);
            }}
            onBatchReset={(modes) => {
              void controller.resetModes(modes);
            }}
            onSelect={controller.selectMode}
            storedCustomized={(code) =>
              isModeContractCustomized(code, stored, controller.configured)
            }
            unsavedMode={controller.dirty ? mode : null}
            usage={usage}
          />
        </SideNavShell>

        {/* 右栏：当前模式的编辑区（自己的滚动条）。 */}
        <div className="custom-scrollbar mx-auto min-h-0 max-w-5xl min-w-0 flex-1 overflow-y-auto pb-6">
          {draft ? (
            <ModeContractDraftPanel
              appRuntime={appRuntime}
              configured={controller.configured}
              controller={controller}
              draft={draft}
              usage={usage.get(draft.mode)}
              usageError={usageError}
            />
          ) : (
            <p className="text-ink-soft pt-2 text-sm">
              从左侧选一条模式，配置它对外有哪些统一输入。
            </p>
          )}
        </div>
      </div>

      {/* 修改即自动保存（#3949 需求 1）：草稿有改动就自动落本机覆盖，
          不再有「保存模式契约」按钮与切换确认弹窗。 */}
    </div>
  );
}

/**
 * 当前模式契约的编辑区 —— 输入口清单 + 参数库 + 保存。
 * 抽成局部组件只为让 `ModeContractEditorView` 那层只剩「布局」（规范 §12.13）。
 */
function ModeContractDraftPanel({
  appRuntime,
  configured,
  controller,
  draft,
  usage,
  usageError = null,
}: {
  /** 检出身份（`null` = 分发产物）：只决定开发期那一块画不画。 */
  appRuntime: AppRuntime;
  configured: ReadonlyArray<ModeContract>;
  controller: ModeContractEditorController;
  draft: ModeContract;
  usage: ModeUsage | undefined;
  /** 使用量读数失败（#6096）：非 null 时下面那行数字显示「读取失败」而非折算的 0。 */
  usageError?: string | null;
}) {
  const { nextReferenceImageId } = controller;
  /* 「还原默认」只对真改过的模式出现：判据与左栏「已改」徽标同源（内容比较）。 */
  const customized = isModeContractCustomized(draft.mode, controller.stored, controller.configured);
  const saveStatusText = controller.saving
    ? "正在保存…"
    : controller.saveError === null
      ? controller.dirty
        ? "有修改待自动保存"
        : controller.saved
          ? "已自动保存"
          : "修改即自动保存"
      : "自动保存失败";
  const saveStatusTone =
    controller.saveError === null
      ? controller.saving || controller.dirty
        ? "text-warning-strong"
        : controller.saved
          ? "text-success-strong"
          : "text-ink-muted"
      : "text-danger-strong";
  const [selectedInputs, setSelectedInputs] = useState<Array<ModeContract["inputs"][number]>>([]);
  const toggleSelected = (id: ModeContract["inputs"][number]) => {
    setSelectedInputs((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };
  const writeBack = useContractDefaultsWriteBack(controller.stored);

  return (
    /* 一张卡 + 若干条分隔线（ISSUE #5879）：此前每一块（参数 / 影响面 / 表单预览 /
       历史 / JSON）各画一张同底同边的卡，块间距 16 = 块内间距 16，组内与组间同档
       ⇒ §3.14.2 的近接判据不成立，读者分不出哪一块是哪一块。现在容器**只在最外层**
       画一次，块与块之间只留一条 `divide-y` + 一档更大的留白：分组靠分隔与留白，
       不靠重复的边框（§3.16.2 第 1 条：卡片不套卡片）。 */
    <section className="border-border bg-surface rounded-xl border p-5 shadow-sm">
      <div className="border-border flex flex-wrap items-start justify-between gap-3 border-b pb-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-ink-bright text-base font-semibold">
              {contractModeLabel(draft.mode)} 的统一对外参数
              <span className="text-ink-muted/70 text-2xs ml-1.5 font-mono">{draft.mode}</span>
            </h2>
            <Badge size="pill-md" tone={customized ? "warning" : "success"}>
              {customized ? "已改" : "默认"}
            </Badge>
          </div>
          <p className="text-ink-faint text-xs">
            统一对外参数 · {draft.inputs.length} 个输入口 · 修改即自动保存
          </p>
        </div>
        <div className="text-ink-muted text-2xs flex flex-wrap items-center gap-3">
          <span className="tabular-nums">
            {usageError === null
              ? `${usage?.workflows ?? 0} 条工作流 · ${usage?.models ?? 0} 个适配器`
              : /* 折算出的 0 在 error 档不再出现（#6096）。 */ "使用量读取失败"}
          </span>
        </div>
      </div>

      {/* 自动保存状态常驻在编辑卡顶部：改完上面的输入口就能看到
          「正在保存 / 已保存 / 失败」，不必滚到长编辑器底部才确认落盘。 */}
      <div className="border-border-subtle bg-surface text-2xs z-base sticky top-0 -mx-5 flex flex-wrap items-center gap-2 border-b px-5 py-2">
        <span
          aria-atomic="true"
          aria-live="polite"
          className={cn("font-medium", saveStatusTone)}
          role="status"
        >
          {saveStatusText}
        </span>
        {controller.saveError !== null && (
          <span aria-live="assertive" className="text-danger-strong" role="alert">
            自动保存失败：{controller.saveError}
          </span>
        )}
        {controller.saveError !== null && (
          <Button
            aria-label="重试保存"
            onClick={() => {
              void controller.save();
            }}
            size="xs"
            variant="outline"
          >
            重试保存
          </Button>
        )}
        {appRuntime !== null && (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {writeBack.written && (
              <span className="text-success-strong" role="status">
                已写回本机检出
              </span>
            )}
            {writeBack.error !== null && (
              <span aria-live="assertive" className="text-danger-strong" role="alert">
                {writeBack.error}
              </span>
            )}
            <Button
              aria-label="保存到代码库"
              disabled={writeBack.pending}
              onClick={() => {
                writeBack.write();
              }}
              size="xs"
              variant="outline"
            >
              {writeBack.pending ? "保存中…" : "保存到代码库"}
            </Button>
          </div>
        )}
      </div>

      <div className="divide-border divide-y">
        <ContractSection>
          {/* 口径说明：回答「这套规则怎么理解」，不是「这一步填什么」——
              因此默认收起，不占正文最靠上的位置（用户要看时一次展开看全）。 */}
          <Disclosure
            className="text-ink-muted hover:text-ink text-xs"
            marker="chevron"
            panelClassName="text-ink-muted mt-2 flex flex-col gap-2 text-xs"
            trigger={<>口径说明（必备口、尺寸的两类写法）</>}
          >
            <p>
              「必填」表示这条模式
              <span className="text-ink font-medium">少不得</span>
              这个口：本地工作流缺它的落点时，「工坊封装」会判为未配置
              （工坊驱动不起来）。哪些口必填按模式配，不写死在代码里 ——
              例如纯文生图把「提示词」标成必填、「负向提示词」标成可选（点口名旁的徽标就能翻面）。
            </p>
            <p>
              「尺寸」是两类等价的写法，在尺寸选择器里任选其一：比例 + 分辨率（1k / 2k / 4k），或
              比例 + 百万像素 + 倍数（8 / 16 / 32 /
              64）。选「分辨率」时工坊按场景尺寸表换算成「百万像素 + 倍数」
              再下发，两种写法落到工作流 / 远端接口上的效果一致。
            </p>
            <p>
              输入口（按顺序作为工坊对该模式的统一输入）—— 本地工作流在
              「画布节点」为每个口配落点，远端模型在「模型适配」里为每个口配 请求字段。
            </p>
          </Disclosure>

          <div>
            <SectionLabel hint="顺序即工坊对外的参数顺序">输入口</SectionLabel>
            <div className="flex flex-col gap-1.5">
              {draft.inputs.map((input, i) => (
                <ContractInputRow
                  controller={controller}
                  draft={draft}
                  index={i}
                  input={input}
                  key={input}
                  onToggleSelect={toggleSelected}
                  selected={selectedInputs.includes(input)}
                />
              ))}
            </div>
            {selectedInputs.length > 0 && (
              <div aria-label="批量输入口操作" className="mt-2 flex flex-wrap gap-2" role="group">
                <Button
                  aria-label={`批量设为必备 ${selectedInputs.length} 个输入口`}
                  onClick={() => {
                    controller.setInputsRequired(selectedInputs, true);
                  }}
                  size="sm"
                  variant="outline"
                >
                  设为必备
                </Button>
                <Button
                  aria-label={`批量设为可选 ${selectedInputs.length} 个输入口`}
                  onClick={() => {
                    controller.setInputsRequired(selectedInputs, false);
                  }}
                  size="sm"
                  variant="outline"
                >
                  设为可选
                </Button>
                <Button
                  aria-label={`批量移除 ${selectedInputs.length} 个输入口`}
                  disabled={draft.inputs.length <= selectedInputs.length}
                  onClick={() => {
                    controller.removeInputs(selectedInputs);
                    setSelectedInputs([]);
                  }}
                  size="sm"
                  variant="outline"
                >
                  批量移除
                </Button>
              </div>
            )}
          </div>

          {/* 参数库：全部预制口 + 自定义口（浏览 + 增删改都在这一块）。 */}
          <ContractInputCatalog
            customInputs={draft.customInputs ?? []}
            inputs={draft.inputs}
            onAddCustom={controller.addCustomInput}
            onAddPredefined={(type) => {
              controller.appendInput(
                type === "reference-image" ? (nextReferenceImageId ?? "reference-image") : type,
              );
            }}
            onRemoveCustom={controller.removeInput}
            onRenameCustom={controller.renameCustomInput}
          />
        </ContractSection>

        {/* 保存前就能看到「改这一口会坏谁 / 这一口长什么样」（#5747 / #5748）。 */}
        <ContractSection>
          <ContractImpactPanel configured={configured} draft={draft} usage={usage} />
          <ContractFormPreview draft={draft} />
        </ContractSection>

        <ContractSection>
          <ContractHistoryControls controller={controller} />
          {/* 交回代码库只在开发检出出现：正式包里没有源码可写，
              这一块整块不画 —— 而不是画出来再报错。 */}
          {appRuntime !== null && (
            <ContractCodebasePanel controller={controller} writeBack={writeBack} />
          )}
        </ContractSection>

        <ContractSection>
          <ContractJsonPanel controller={controller} />
        </ContractSection>

        {/* 输出类别不再是契约的一格（ISSUE #4072）：模式本身已按类别区分
            （左栏就按类别分组），再让用户为每个模式挑一次是重复选择。 */}
        <ContractSection>
          {!draft.inputs.includes("prompt") && (
            <p className="bg-warning/10 text-warning-strong rounded-lg px-3 py-2 text-xs">
              契约里没有「提示词」口 —— 工坊生成的提示词将无处可落，保存后该模式无法被工坊驱动。
            </p>
          )}
          {!controller.hasAnyRequired && (
            <p className="bg-warning/10 text-warning-strong rounded-lg px-3 py-2 text-xs">
              一个必备口都没勾 —— 这条模式下任何工作流都会被判为「工坊可用」，
              缺任何口都不再提示。若你不是有意如此，给承载生成输入的那个口勾上。
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {/* 契约有两层，各存在一处（ISSUE #3625）：本机覆盖跟着这台机器走、项目默认
                入库跟代码走（运行期只读不写，ISSUE #5001）。徽标说清「数据落在哪儿」，
                迁移时才不会只搬走一半。 */}
            <DataLocationBadge id="mode-contract-local" />
            <DataLocationBadge id="mode-contract-project" />
          </div>
        </ContractSection>
      </div>
    </section>
  );
}

/** 编辑区里的一段（ISSUE #5879）：块与块之间只靠一条分隔线与一档更大的留白分开，
 *  不再各画一张卡。上下内距 20px 是**块间**档（§3.14.1 布局挡位第 5 档），
 *  块内各元素之间仍是 16px —— 组内 ≤ 组间一半那条判据由此成立。 */
function ContractSection({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="flex flex-col gap-5 pt-6 pb-6 first:pt-1 last:pb-1"
      data-slot="contract-section"
    >
      {children}
    </div>
  );
}

/** 输入口清单里的一行：序号 + 名称（悬停给类型，`size` 展开到组成，ISSUE #3762）
 *  + 调序 / 必填·可选（徽标即开关，ISSUE #4072）/ 移除。 */
function ContractInputRow({
  controller,
  draft,
  input,
  index,
  onToggleSelect,
  selected,
}: {
  controller: ModeContractEditorController;
  draft: ModeContract;
  index: number;
  input: ModeContract["inputs"][number];
  onToggleSelect: (id: ModeContract["inputs"][number]) => void;
  selected: boolean;
}) {
  const label = modeContractInputIdLabel(input, draft.customInputs);
  const kind = customInputKindOf(input);
  const typeInfo = contractInputTypeInfo(input, draft.customInputs ?? []);
  const required = controller.isRequired(input);

  return (
    <div
      className="border-border-subtle bg-surface-1 hover:border-border-strong hover:bg-surface-2 flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 transition-colors"
      draggable
      onDragOver={(event) => {
        event.preventDefault();
      }}
      onDragStart={(event) => {
        event.dataTransfer.setData("text/plain", input);
      }}
      onDrop={(event) => {
        event.preventDefault();
        const id: unknown = event.dataTransfer.getData("text/plain");
        if (isModeContractInputId(id)) {
          controller.moveInputTo(id, index);
        }
      }}
    >
      <span className="flex min-w-0 items-center gap-2">
        <Toggle
          aria-label={`选择输入口 ${label}`}
          className="h-7 px-1.5"
          onPressedChange={() => {
            onToggleSelect(input);
          }}
          pressed={selected}
          size="sm"
          variant="chip"
        >
          {selected ? (
            <Check aria-hidden className="size-4" />
          ) : (
            <Plus aria-hidden className="size-4" />
          )}
        </Toggle>
        {/* 类型与描述分两行（ISSUE #3778）：类型值用英文（与口 id 同一语言），
            描述另起一行；无类型信息（未知口）时只给描述一行。 */}
        <Hint
          label={
            <span>
              {typeInfo.type !== "" && <span className="block">类型：{typeInfo.type}</span>}
              <span className="block">{typeInfo.description}</span>
            </span>
          }
          wrap
        >
          <span className="text-ink-bright min-w-0 cursor-help text-sm">
            <span className="bg-subtle text-ink-muted text-2xs mr-1.5 rounded-md px-1.5 py-0.5 font-medium tabular-nums">
              {index + 1}
            </span>
            <LabelWithId id={input} label={label} />
            {kind && (
              <span className="text-ink-muted bg-subtle border-border-strong text-2xs ml-2 rounded border px-1.5 py-0.5">
                {customInputKindLabel(kind)}
              </span>
            )}
          </span>
        </Hint>
        {/* 必填 / 可选：徽标即开关（点一下改这个口的「必备」状态）。此前那一格
            是「勾选框 + 一句固定的『必备』」—— 勾上写「必备」、没勾也写
            「必备」，读的人看不出「没勾 = 可选」。 */}
        <Hint
          label="必备口：本地工作流缺它的落点时，工坊里驱动不起来（点一下改这一口必不必备）"
          wrap
        >
          <ContractRequiredToggle
            onToggle={() => {
              controller.toggleRequired(input);
            }}
            required={required}
            srLabel={label}
          />
        </Hint>
        {/* seed 口的「控件后行为」四态（ISSUE #6514）：复用画布那颗 `SeedModeButton`
            （不另造控件），选中的值即本模式契约配的 seed 四态，写回草稿后随自动保存落盘。 */}
        {input === "seed" && (
          <SeedModeButton
            mode={draft.seedMode}
            onPick={(value) => {
              if (isSeedMode(value)) {
                controller.setDraft({ ...draft, seedMode: value });
              }
            }}
          />
        )}
      </span>
      <span className="flex shrink-0 items-center gap-1.5">
        {/* 顺序**就是**工坊对外的参数顺序（序号即数组下标），
            所以调序改的是契约本身，不是界面偏好。 */}
        <span className="flex items-center gap-0.5">
          <Button
            aria-label={`上移 ${label}`}
            className="text-ink-muted/70 hover:text-ink disabled:opacity-25"
            disabled={index === 0}
            onClick={() => {
              controller.moveInput(input, -1);
            }}
            size="icon-sm"
            variant="ghost"
          >
            <ArrowUp aria-hidden className="size-4" data-icon="inline-start" />
          </Button>
          <Button
            aria-label={`下移 ${label}`}
            className="text-ink-muted/70 hover:text-ink disabled:opacity-25"
            disabled={index === draft.inputs.length - 1}
            onClick={() => {
              controller.moveInput(input, 1);
            }}
            size="icon-sm"
            variant="ghost"
          >
            <ArrowDown aria-hidden className="size-4" data-icon="inline-start" />
          </Button>
        </span>
        {/* 最后一口禁删的说明走 Hint（P82：不用原生 title=）；禁用态弹不出
            原因，按组件口径挂 wrap 锚点。 */}
        <Hint
          label={
            draft.inputs.length <= 1
              ? "至少保留一个输入口：空清单的契约保存不了，工坊也驱动不起来"
              : undefined
          }
          wrap
        >
          <Button
            aria-label={`移除 ${label}`}
            className="text-ink-muted/60 hover:text-danger-strong disabled:opacity-25"
            disabled={draft.inputs.length <= 1}
            onClick={() => {
              controller.removeInput(input);
            }}
            size="icon-sm"
            variant="ghost"
          >
            <X aria-hidden className="size-4" data-icon="inline-start" />
          </Button>
        </Hint>
      </span>
    </div>
  );
}
