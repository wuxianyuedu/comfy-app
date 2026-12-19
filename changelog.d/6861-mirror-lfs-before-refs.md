## Fixed

- 修复 GitHub 镜像同步格在新增 git-lfs 资产时必被拒推（`GH008: Your push referenced unknown Git LFS objects`）：改为先推 LFS 对象并核对、再推 refs；`explainRemoteProbeFailure()` 补 GH008 这一支（下一动作指回 LFS，不再误指 ruleset）；镜像出勤分类同时认「推送本身没通」这句现行话术
