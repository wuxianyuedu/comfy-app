## Changed

- 补 NAS 挂载与内容寻址去重评估决策记录（路线图 §4.2.1）：SQLite / `data/` 仅限本机本地文件系统，禁止放 SMB / NFS / UNC 共享根；CAS 采用整文件 SHA-256（Node 标准库），放弃 restic / git-lfs 运行时依赖；明确挂载能力边界、启动预检项、多机写入冲突隔离，并把真实 SMB / NFS / macOS 挂载矩阵并入多机验收实施单。
