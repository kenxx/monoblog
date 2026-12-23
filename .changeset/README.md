每个面向用户的改动通过 `pnpm changeset` 记录。合并 main 后自动生成版本 PR；版本 PR 合并且对应提交的 CI 通过后发布 GitHub Release，不自动部署。
