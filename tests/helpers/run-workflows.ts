// run.start 用例共用夹具：种两条可用工作流 + 一条带项目默认工作流的生产数据行。
import { productionRepository } from "~/lib/core/repository-production";
import { seedWorkflowTemplate, type TestDb } from "../harness";

export const TEST_IMAGE_WORKFLOW_ID = "wf-test-image";
export const TEST_IMAGE_WORKFLOW_ID_ALT = "wf-test-image-2";
export const TEST_VIDEO_WORKFLOW_ID = "wf-test-video";

export function seedRunWorkflowPair(tdb: TestDb, userId: string): void {
  seedWorkflowTemplate(tdb, {
    id: TEST_IMAGE_WORKFLOW_ID,
    name: "测试图类工作流",
    taskType: "T2I",
    userId,
  });
  seedWorkflowTemplate(tdb, {
    id: TEST_IMAGE_WORKFLOW_ID_ALT,
    name: "测试备选图类工作流",
    taskType: "T2I",
    userId,
  });
  seedWorkflowTemplate(tdb, {
    id: TEST_VIDEO_WORKFLOW_ID,
    name: "测试视频工作流",
    taskType: "I2V",
    userId,
  });
}

export async function seedProductionWithWorkflows(
  tdb: TestDb,
  userId: string,
  id: string,
  over: Partial<{
    characters: Array<unknown>;
    scriptMarkdown: string;
    shots: Array<unknown>;
  }> = {},
): Promise<string> {
  seedRunWorkflowPair(tdb, userId);
  await productionRepository.upsertForUser(userId, {
    id,
    title: "T",
    type: "short_video",
    tone: "",
    logline: "",
    scriptMarkdown: over.scriptMarkdown ?? "",
    scenes: [],
    characters: over.characters ?? [],
    shots: over.shots ?? [],
    progress: { stage: "script", rendered: false },
    workflowDefaults: {
      imageWorkflowId: TEST_IMAGE_WORKFLOW_ID,
      videoWorkflowId: TEST_VIDEO_WORKFLOW_ID,
    },
  });
  return id;
}
