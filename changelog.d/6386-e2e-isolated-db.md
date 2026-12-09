## Fixed

- **E2E 主链路基线红**（ISSUE #6386）：本机开发库的 `generationControl.paused=1`
  （#5055，落库后重启仍保持）加上历次失败留下的 `QUEUED` 任务，让 `main-journey`
  的生图任务排在它们后面、60s 内到不了终态，报告读起来像「执行链断了」；干净
  master 同样红。
  - `pnpm test:e2e` 改用 **E2E 专用空库** `.tmp/e2e-db/e2e.sqlite`（`scripts/e2e/e2e-run.mjs`
    每次跑前清主文件与 `-wal` / `-shm`），schema 由既有空库预检建齐；开发库的暂停 /
    队列状态不再影响 E2E，也不碰开发者真实队列。
  - 直接 `pnpm exec playwright test` 不经 e2e-run 时，`main-journey` 的 `beforeAll`
    先读一次暂停状态、临时恢复，`afterAll` 按原值恢复；不静默改用户设置。
  - 首页冒烟锚点从旧文案「新建画布项目」改回 `HomePage.tsx` 的可见文字「新建项目」
    （ISSUE #6386 现场的同族漂移）。
  - 用例：E2E 库准备（清主文件 / WAL 旁文件、固定 URL）单测。
