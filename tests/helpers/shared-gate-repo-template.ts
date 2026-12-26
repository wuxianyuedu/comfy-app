import { cpSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  createGateRepo,
  type GateRepo,
  type GateRepoHandle,
  type GateRepoOptions,
} from "./gate-repo";

export type SharedGateRepoTemplate = {
  copyTo: (repo: GateRepo) => void;
  dispose: () => void;
  options: GateRepoOptions;
};

/**
 * 一份按需创建的共享真 git 模板：各用例的 GateRepo 把模板目录整体拷贝到自己的工作区，
 * 隔离度不变，`git init` / `commit` 与运行时源索引只付一次。
 */
export function sharedGateRepoTemplate(
  options: Omit<GateRepoOptions, "setup" | "workdir">,
  workdir: string,
): SharedGateRepoTemplate {
  const seed = (repo: GateRepo): void => {
    repo.git("init", "-q");
    repo.write("README.md", "seed\n");
    repo.git("add", "-A");
    repo.git("commit", "-qm", "seed");
  };
  let template: GateRepoHandle | undefined;
  const templateDir = (): string => {
    template ??= createGateRepo({ ...options, setup: seed, workdir });
    return template.repo.dir;
  };
  return {
    options: { ...options, setup: seed },
    copyTo: (repo) => {
      for (const entry of readdirSync(repo.dir)) {
        rmSync(join(repo.dir, entry), { recursive: true, force: true });
      }
      cpSync(templateDir(), repo.dir, { recursive: true });
    },
    dispose: () => template?.dispose(),
  };
}
