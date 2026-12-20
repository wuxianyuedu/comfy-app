import type { AnimePackAnalysis } from "~/lib/workshop/anime-workflow-pack";

/** 本地目录扫描的墙钟预算：主扫描与 checksum 重关联扫描同用一份——
 *  某些文件系统（网络驱动器 / WSL 路径 / 云盘占位符）会让 fs.promises 长时间
 *  挂起而不抛错，没预算的请求一直不返回、前端无限转圈。 */
export const SCAN_TIMEOUT_MS = 30_000;

export type AnimePackCandidate = { analysis: AnimePackAnalysis; name: string; path: string };
