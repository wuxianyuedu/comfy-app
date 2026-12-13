// ── 测试模型 · 被测对象身份串（从 model-test-config 抽出，#6458）──
// 用途 + 模式 + 模型名 + 来源（+ 能力）拼成一句完整身份，供统一输入卡片顶部展示。
import {
  candidateLabel,
  MODEL_TEST_KIND_LABELS,
  MODEL_TEST_SOURCE_LABELS,
  type ModelTestKind,
  type TestCandidate,
} from "./model-test-config";

/** 当前被测对象的完整身份：用途 + 模式 + 模型名 + 来源。 */
export function modelTestIdentity(args: {
  candidateLabels: Record<string, string>;
  kind: ModelTestKind;
  mode: string;
  selectedCandidate: TestCandidate | null;
  selectedModel: string;
}): string {
  const { candidateLabels, kind, mode, selectedCandidate, selectedModel } = args;
  if (selectedModel === "") {
    return "未选择模型";
  }
  const modelName =
    candidateLabels[selectedModel] ??
    (selectedCandidate === null ? selectedModel : candidateLabel(selectedCandidate));
  const workflow = selectedCandidate?.workflow;
  const source =
    workflow === undefined
      ? selectedCandidate?.local === true
        ? MODEL_TEST_SOURCE_LABELS.local
        : MODEL_TEST_SOURCE_LABELS.remote
      : MODEL_TEST_SOURCE_LABELS[workflow.source];
  const capabilities = selectedCandidate?.capabilities ?? [];
  return [
    MODEL_TEST_KIND_LABELS[kind],
    mode === "" ? null : mode,
    modelName,
    source,
    capabilities.length === 0 ? null : `能力：${capabilities.join(" / ")}`,
  ]
    .filter((part): part is string => part !== null && part !== "")
    .join(" · ");
}
