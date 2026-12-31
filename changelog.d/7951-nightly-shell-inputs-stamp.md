## Fixed

- 从 nightly 取回的壳现在会按构建信息附件里的 `inputs_hash` 在壳旁写入 `.comfy-shell-inputs.json` 内容指纹戳记，壳时效判据不再退回 mtime；旧包附件缺字段时不写戳记。同步把桌包回传上传链与取壳落位段拆到独立叶子模块，让两个超限脚本降到 500 行以内。
