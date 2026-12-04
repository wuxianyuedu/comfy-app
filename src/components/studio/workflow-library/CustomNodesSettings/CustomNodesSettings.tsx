"use client";

import { useRef } from "react";
import { PackagePlus } from "lucide-react";
import { useCustomNodesSettings } from "./hooks/use-custom-nodes-settings";
import { NodesTab } from "./NodesTab";
import { ParseConsole, ReportCards } from "./SettingsParts";
import { Button } from "~/components/ui/button";
import { Dialog, DialogContent } from "~/components/ui/dialog";
import { HEADER_ACTION_OUTLINE_BTN } from "../workflow-library-config";
import { Hint } from "~/components/ui/hint";

/** 自定义节点导入对话框。
 *
 * 目录配置已下线：扫描根目录由设置的 ComfyUI 安装路径自动推导
 * （<comfyuiPath>/custom_nodes），本对话框只保留「导入 / 解析」能力。
 */
export function CustomNodesSettings({ tone = "outline" }: { tone?: "outline" | "quiet" }) {
  const ctrl = useCustomNodesSettings();
  const dialogRef = useRef<HTMLDivElement>(null);
  return (
    <>
      <Hint label="从 ComfyUI 安装目录的 custom_nodes 导入自定义节点（服务端只读、绝不修改这些目录里的任何文件）">
        <Button
          className={
            tone === "quiet"
              ? "text-ink-muted hover:text-ink h-auto shrink-0 rounded-full px-2.5 py-1 text-xs"
              : HEADER_ACTION_OUTLINE_BTN
          }
          onClick={() => {
            ctrl.setOpen(true);
          }}
          variant={tone === "quiet" ? "ghost" : "outline"}
        >
          <PackagePlus size={13} />
          导入自定义节点
        </Button>
      </Hint>

      {/* 关闭语义（Esc / 点遮罩 / 焦点锁与归还）交给 `ui/dialog`：此前自绘
          遮罩 + `onClick` 关闭，Esc 没接、焦点不锁也不归还。 */}
      <Dialog
        onOpenChange={(next) => {
          ctrl.setOpen(next);
        }}
        open={ctrl.open}
      >
        <DialogContent
          aria-label="导入自定义节点"
          className="bg-transparent p-0 ring-0"
          popupClassName="max-w-3xl"
          showCloseButton={false}
        >
          <div
            className="border-border bg-surface w-full max-w-3xl overflow-y-auto rounded-2xl border p-5"
            ref={dialogRef}
            style={{ maxHeight: "92vh" }}
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-ink text-base font-semibold">导入自定义节点</h3>
              <Button
                className="text-muted-foreground hover:bg-subtle hover:text-ink rounded-lg px-2 py-1"
                onClick={() => {
                  ctrl.setOpen(false);
                }}
                size="sm"
                variant="ghost"
              >
                关闭
              </Button>
            </div>

            <p className="text-muted-foreground mb-3 text-xs">
              节点目录自动取自 设置 → 创作后端 中配置的 ComfyUI 路径下的{" "}
              <code className="font-mono">custom_nodes</code> 目录，无需手动填写。
            </p>

            <NodesTab ctrl={ctrl} />

            {/* 实时解析控制台 */}
            <ParseConsole
              consoleRef={ctrl.consoleRef}
              logs={ctrl.logs}
              logsRef={ctrl.logsRef}
              parsing={ctrl.parsing}
            />

            {/* 按包的报告卡片 */}
            {ctrl.report && <ReportCards report={ctrl.report} />}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
