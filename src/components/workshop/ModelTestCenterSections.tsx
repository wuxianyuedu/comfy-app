"use client";

/**
 * 测试模型页中栏的对比面板 / 执行日志 / 运行历史（从 `ModelTestView` 拆出，守住视图热点上限）。
 */
import { ModelTestComparePanel } from "./ModelTestComparePanel";
import { ModelTestRunHistory } from "./ModelTestRunHistory";
import { LogsCard } from "./ModelTestResultPanel";
import type { useModelTest } from "./hooks/use-model-test";
import { candidateValue, modelTestSessionKey } from "./model-test-config";
import { runsForScope } from "./model-test-runs";

type ModelTestController = ReturnType<typeof useModelTest>;

export const ModelTestCenterSections = ({
  c,
  cancelled,
  onOpenLogScreen,
  runScope,
  setRunScope,
}: {
  c: ModelTestController;
  cancelled: boolean;
  onOpenLogScreen: () => void;
  runScope: "all" | "current";
  setRunScope: (scope: "all" | "current") => void;
}) => {
  const currentSessionKey = modelTestSessionKey(c.kind, c.mode, c.selectedModel);
  return (
    <>
      {/* 多模型并排对比：复用同一组表单值并行触发各格生成，
          结果 / 耗时 / 状态 / 错误各格独立，单格可取消。原生 IO 表单
          按工作流各自暴露面填写，没有跨候选共用的一组值，故该模式不提供。 */}
      {c.inputMode !== "native" && (
        <ModelTestComparePanel
          candidates={c.candidates.map((candidate) => {
            const value = candidateValue(candidate);
            return { label: c.candidateLabels[value] ?? candidate.name, value };
          })}
          kind={c.kind}
          mode={c.mode}
          onCancel={c.cancelGenerate}
          onRun={(sessionKeys) => {
            for (const sessionKey of sessionKeys) {
              void c.generate(sessionKey, c.values, c.referenceImages);
            }
          }}
          runs={c.runs}
          sessions={c.sessions}
        />
      )}

      {/* 执行日志放中栏：紧贴生成动作（进度 → 日志），列宽也容得下
          等宽字体行，不再挤在窄右栏里 */}
      <LogsCard
        failed={c.error !== null && !cancelled}
        logs={c.taskLogs}
        onOpenScreen={c.taskId === null ? undefined : onOpenLogScreen}
      />
      <ModelTestRunHistory
        generating={c.generating}
        onClear={() => {
          c.clearRuns(runScope, currentSessionKey);
        }}
        onRetry={(run) => {
          /* 只恢复参数到表单：真实调用仍要用户再点「生成」。 */
          c.restoreRun(run);
        }}
        onScopeChange={setRunScope}
        onView={(run) => {
          /* 查看该次运行：参数 / 参考图 / 产物 / 状态整份载入，不发起生成。 */
          c.viewRun(run);
        }}
        runs={runsForScope(c.runs, runScope, currentSessionKey)}
        scope={runScope}
        storageNotice={c.storageNotice}
      />
    </>
  );
};
