"use client";

/* 尺寸表配置面板 + 弹窗（规范 §17.2 第③层：只渲染 + 上抛）。展示并允许修改
 * 「比例 × 分辨率档 → 宽高」，1k/2k/4k 在图片与视频两个场景下不是同一组值，
 * 故按场景分页签；改动即时落到 useSizePresetTable（已挂载的尺寸控件同步换值）。
 * 这里不做换算：表是唯一事实，换算在 lib/size-presets.ts。
 *
 * `SizePresetTablePanel` 是**嵌入面板**（设置页「尺寸配置表」分区也用它，
 * ISSUE #3788）；`SizePresetTableModal` 是弹窗壳（工作坊表单的配置入口）。
 * 两处共用同一份面板，避免长出第二张表（§12.12）。 */

import { useCallback, useState } from "react";

import { Alert, AlertAction, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { ConfirmDialog } from "~/components/ui/confirm-dialog";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "~/components/ui/dialog";
import { NumberField } from "~/components/ui/number-field";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { OVERLAY_MAX_HEIGHT } from "~/components/ui/overlay-max-height";
import {
  RESOLUTION_TIERS,
  SIZE_RATIO_PRESETS,
  SIZE_SCENE_LABELS,
  type ResolutionTier,
  type SizeDims,
  type SizePresetTable,
  type SizeScene,
} from "~/lib/media/size-presets";
import { useSizePresetTable } from "./hooks/use-size-preset-table";

const SCENES: Array<SizeScene> = ["image", "video"];

/** 表里允许的宽高范围：比常规参数的 [64, 4096] 宽 —— 超宽 4k 档要到 5120。 */
const TABLE_MIN = 64;
const TABLE_MAX = 8192;

function cellIsModified(
  scene: SizeScene,
  ratioLabel: string,
  tier: ResolutionTier,
  table: SizePresetTable,
  defaults: SizePresetTable,
): boolean {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
  const current = table[scene]?.[ratioLabel]?.[tier];
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
  const base = defaults[scene]?.[ratioLabel]?.[tier];
  if (current === undefined || base === undefined) {
    return false;
  }
  return current.width !== base.width || current.height !== base.height;
}

function modifiedCellCount(
  scene: SizeScene,
  table: SizePresetTable,
  defaults: SizePresetTable,
): number {
  let count = 0;
  for (const preset of SIZE_RATIO_PRESETS) {
    for (const tier of RESOLUTION_TIERS) {
      if (cellIsModified(scene, preset.label, tier, table, defaults)) {
        count += 1;
      }
    }
  }
  return count;
}

/** 尺寸表面板：场景页签 + 表格 + 按场景恢复默认。设置页与弹窗共用。 */
export const SizePresetTablePanel = ({ initialScene = "image" }: { initialScene?: SizeScene }) => {
  const { table, defaults, saveError, setDims, resetScene, isModified, retryPersist } =
    useSizePresetTable();
  const [scene, setScene] = useState<SizeScene>(initialScene);
  const [confirmReset, setConfirmReset] = useState(false);

  const handleChange = useCallback(
    (ratioLabel: string, tier: ResolutionTier, size: SizeDims) => {
      setDims(scene, ratioLabel, tier, size);
    },
    [scene, setDims],
  );

  const modified = isModified(scene);
  const modifiedCells = modifiedCellCount(scene, table, defaults);

  return (
    <div className="flex flex-col gap-3">
      {/* 场景切换、右侧说明与「恢复默认」是**三件各自独立的控件**（ISSUE #3948）：
          此前三者裹在同一条深色底里（切换按钮与说明文字的背景连成一片，看着像
          一整块控件），说明文字也因此被当成「切换按钮的一部分」。现在切换按钮
          自带一块底，说明文字是普通正文，「恢复默认」回到默认按钮形态。 */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="border-border-strong bg-canvas-deep rounded-lg border p-0.5">
          <ToggleGroup
            aria-label="尺寸档位场景"
            className="gap-1"
            multiple={false}
            onValueChange={(vals) => {
              const next = vals[0];
              if (next === "image" || next === "video") {
                setScene(next);
              }
            }}
            value={[scene]}
          >
            {SCENES.map((item) => (
              <ToggleGroupItem
                className="text-2xs h-auto rounded-md px-2.5 py-1"
                key={item}
                value={item}
              >
                {SIZE_SCENE_LABELS[item]}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        <span className="text-ink-muted text-2xs">
          1k / 2k / 4k 在该场景下的宽高（图片与视频两套口径）
        </span>
        {modified && saveError === null && (
          <span className="text-ink-muted text-2xs ml-auto">已改 {modifiedCells} 格</span>
        )}
        <Button
          className={modified ? "" : "ml-auto"}
          disabled={!modified}
          onClick={() => {
            setConfirmReset(true);
          }}
          variant="outline"
        >
          恢复默认（{SIZE_SCENE_LABELS[scene]}）
        </Button>
      </div>

      {/* 落盘失败常驻一档（#6114）：不再让「已改 N 格」替失败背书；重试成功才解除。 */}
      {saveError !== null && (
        <Alert variant="danger">
          <AlertTitle>尺寸配置表保存失败</AlertTitle>
          <AlertDescription>本次改动未落盘：{saveError}</AlertDescription>
          <AlertAction>
            <Button onClick={retryPersist} size="xs" variant="outline">
              重试保存
            </Button>
          </AlertAction>
        </Alert>
      )}

      <Table className="text-2xs border-separate border-spacing-y-1">
        <TableHeader>
          <TableRow className="text-ink-muted border-0 text-left hover:bg-transparent">
            <TableHead className="w-23 font-medium">比例</TableHead>
            {RESOLUTION_TIERS.map((tier) => (
              <TableHead className="font-medium" key={tier}>
                {tier.toUpperCase()}（宽 × 高）
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {SIZE_RATIO_PRESETS.map((preset) => (
            <TableRow className="align-middle" key={preset.label}>
              <TableCell className="text-ink-bright pr-2">{preset.label}</TableCell>
              {RESOLUTION_TIERS.map((tier) => {
                // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
                const dims = table[scene]?.[preset.label]?.[tier] ?? {
                  width: 1024,
                  height: 1024,
                };
                const changed = cellIsModified(scene, preset.label, tier, table, defaults);
                return (
                  <TableCell className="pr-2" key={tier}>
                    <div
                      className={`flex items-center gap-1 rounded-md ${
                        changed ? "ring-primary/35 ring-1" : ""
                      }`}
                      data-modified={changed ? "true" : undefined}
                    >
                      <NumberField
                        ariaLabel={`${preset.label} ${tier.toUpperCase()} 宽度`}
                        className="w-24"
                        max={TABLE_MAX}
                        min={TABLE_MIN}
                        onChange={(width) => {
                          handleChange(preset.label, tier, {
                            width,
                            height: dims.height,
                          });
                        }}
                        step={8}
                        value={dims.width}
                      />
                      <span className="text-ink-faint">×</span>
                      <NumberField
                        ariaLabel={`${preset.label} ${tier.toUpperCase()} 高度`}
                        className="w-24"
                        max={TABLE_MAX}
                        min={TABLE_MIN}
                        onChange={(height) => {
                          handleChange(preset.label, tier, {
                            width: dims.width,
                            height,
                          });
                        }}
                        step={8}
                        value={dims.height}
                      />
                    </div>
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <ConfirmDialog
        confirmLabel="恢复默认"
        danger
        description={`该场景 ${modifiedCells} 格自定义宽高会回到项目默认，本操作不可撤销。`}
        initialFocus="cancel"
        onClose={() => {
          setConfirmReset(false);
        }}
        onConfirm={() => {
          setConfirmReset(false);
          resetScene(scene);
        }}
        open={confirmReset}
        title={`恢复默认（${SIZE_SCENE_LABELS[scene]}）？`}
      />
    </div>
  );
};

export const SizePresetTableModal = ({
  scene: initialScene = "image",
  title = "尺寸表",
  onClose,
}: {
  onClose: () => void;
  /** 打开时选中的场景页签（当前控件正用的场景）。 */
  scene?: SizeScene;
  title?: string;
}) => {
  return (
    /* 浮层走 `ui/dialog`（规范 16 §16.2.3 P2）：此前这里自搓遮罩 + 手写 Esc，
       与 `ui/dialog` 是同一个能力的第二份实现（Esc / 点遮罩关闭、焦点归还
       只在基元那边有）。尺寸表弹窗要的是「大一点的居中卡片」，这属于形态，
       经 `popupClassName` 覆盖即可。 */
    <Dialog
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
      open
    >
      <DialogContent
        aria-label={`${title}配置`}
        className="max-w-3xl"
        popupClassName={`flex ${OVERLAY_MAX_HEIGHT} w-full max-w-3xl flex-col gap-0 overflow-hidden rounded-xl p-0`}
      >
        <DialogHeader className="border-border-strong flex-row items-center gap-3 border-b px-4 py-3">
          <DialogTitle className="text-ink-bright text-sm font-semibold">{title}配置</DialogTitle>
          {/* 说明文字只在面板里说一次（ISSUE #3948）：此前弹窗头与面板各写一份，
              同一屏里同一句话出现两遍。 */}
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          <SizePresetTablePanel initialScene={initialScene} />
        </div>

        <div className="border-border-strong flex items-center gap-3 border-t px-4 py-3">
          <span className="text-ink-faint text-3xs">
            改动即时生效并记住；选择「百万像素」时宽高由倍数对齐，不查这张表。
          </span>
          {/* 这一屏没有需要「提交」的东西——每个格子的 onChange 已即时落盘，页脚也写明
              「改动即时生效」。所以这里不给实心强调：原名「完成」+ primary-solid 会让人误
              以为要点它才保存、不点就丢。降为 ghost 并改名「关闭」（#5987 P1）。 */}
          <Button className="text-2xs ml-auto h-auto px-3 py-1" onClick={onClose} variant="ghost">
            关闭
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};
