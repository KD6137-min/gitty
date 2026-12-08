# Gitty Windows 1.2.1

在 1.2.0 的 Windows 桌面版本上增加 SSH → HTTPS fetch 自动回退。

## 使用方式

直接点击 FETCH，或使用 AUTO 自动抓取；无需改变 origin、SSH 配置或额外打开开关。

1. 首先按远程仓库现有 URL 抓取。
2. 如果 GitHub SSH 发生可识别的连接或认证失败，为该远程临时通过 HTTPS 重试一次。
3. 成功后显示“SSH 失败，已通过 HTTPS 完成 fetch（远程地址未修改）”。悬停 FETCH 可查看最近结果。
4. 两条线路都失败时显示 SSH 和 HTTPS 两侧的诊断，不无限重试。

回退只影响本次 Gitty fetch；不改变 origin、pushurl、SSH 文件、工作文件或当前分支。下一次仍优先使用原 URL。
仍保留原版本的 --prune 行为（清理远端已删除分支对应的远程跟踪引用），以及远程自定义 refspec/tag 选项。

## 范围和安全边界

- 支持 `git@github.com:owner/repo.git`、`ssh://git@github.com[:22]/owner/repo.git` 和官方 `ssh.github.com:443` SSH URL。
- 已配置的 Git URL 重写会先解析；明确解析为上述地址的也支持。
- 不猜测自建 Git 服务或仅在 SSH config 中定义的主机别名的 HTTPS 地址。
- 原本使用 HTTPS 的远程照常抓取，不反向回退 SSH。
- 不绕过主机密钥校验失败，不对本地 ref/lock/磁盘错误、子模块错误或原因不明的进程超时回退。
- HTTPS 私有仓库仍需要本机已有可用凭据；不会打开交互登录窗口，也不会把 SSH 密钥当作 HTTPS 凭据。
- 不禁用 HTTPS 证书校验，不复制密钥，不写入持久 URL 重写规则。
- 多远程逐一处理，尊重 skipFetchAll / skipDefaultUpdate，保留部分成功信息。
- 同一仓库并发 fetch 请求合并，避免 AUTO 与手动抓取重复执行。
- 一次操作总时限 180 秒，单次传输最多 90 秒；界面等待最多 190 秒。

## 安装和构建

- 推荐：运行 `Gitty_1.2.1_x64-setup.exe`，覆盖现有用户级安装。
- 另提供中文和英文 x64 MSI。安装位置和用户设置目录保持与 1.2.0 相同。
- 源码构建：`powershell -ExecutionPolicy Bypass -File scripts/build-windows.ps1 -SkipRuntime`（已有本地工具链/Node 时）。
- 回归测试：`node --test tests/*.test.mjs`；界面测试：`node scripts/smoke-ui.mjs`。

1.2.0 的桌面定位、托盘、主题、图布局与运行时设计仍保留，详见 `docs/windows-1.2.0.md`。
此构建未签名；未发布到 GitHub Releases。
