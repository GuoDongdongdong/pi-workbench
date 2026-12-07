# Pi Workbench

在本机浏览器里管理 Pi 的项目会话。包内还包含 `ask_user_question`，支持单选、多选、是／否和自由输入；在终端或工作台中回答。

## 安装与启动

使用 Node.js 版 Pi（已验证 Pi 1.8.0）。从 npm 安装：

```sh
pi install npm:@xuguodong/pi-workbench
```

也可以从 Git 安装指定版本：

```sh
pi install git:github.com/GuoDongdongdong/pi-workbench@v0.1.3
```

`pi install` 只安装扩展。在 macOS 或 Windows 上，进入要管理的项目，启动交互式 Pi 并运行 `/web-chat`。未安装桌面启动器时，命令会询问是否安装；安装成功后，可以选择立即打开。已安装时，`/web-chat` 会打开当前终端所在目录的工作台；如果本机服务已在运行，会复用该服务，不会重新安装。

`/web-chat` 安装时优先复用当前 Pi 的 Node.js CLI，不要求把 PowerShell 函数或本地构建加入 `PATH`。如果是直接从 Pi 源码启动，请先在 Pi 源码仓库运行 `npm run build`，生成 `packages/coding-agent/dist/bundle/cli.js`。

也可以双击启动器来打开独立工作台。退出或重载终端 Pi 不会关闭工作台。网页位于 `http://localhost:3142`，只监听本机。若端口已被其他工作台占用，请先结束旧实例，不要同时写同一个会话文件。

只想在指定项目启用时，使用 `pi install --local <包来源>`。如果项目仍有旧的 `.pi/extensions/ask-user-question.ts`，请用 `pi config` 禁用其中一份，避免重复注册工具。

## 独立启动

安装桌面启动器后，可以直接双击 macOS 的 `~/Applications/Pi Workbench.app` 或 Windows 桌面的 `Pi Workbench` 快捷方式，不必先启动 Pi。启动器会记住安装时的项目目录。macOS 需要 Xcode 命令行工具；Windows 需要 .NET Framework 4.x 编译器和 Windows PowerShell。

也可以不打开 Pi，直接在目标项目目录运行下面的安装脚本。请把路径换成包的实际绝对路径（`pi list` 可查看安装位置）：

```sh
node /path/to/pi-workbench/extensions/web-chat/install-launcher.mjs
```

也可用 `workspace.mjs start` 前台运行。更多细节见[工作台功能说明](extensions/web-chat/README.md)。安装 Pi 包不会安装桌面应用，不会注册登录自启，也不会打开本机端口。

## 工作目录

页面顶部显示当前工作目录。点击路径即可输入本机文件夹的绝对路径，也可从最近访问的目录中选择。每个标签页独立选择目录，只列出该目录的会话；新建会话与 `@` 文件补全也使用当前目录。切换不会停止原目录的任务；切换前会提示尚未发送的草稿和附件不会保留。

不要将 3142 端口转发到其他设备。分享会话是可选操作，确认后才会把当前分支上传到指定的分享服务；它不是把本地工作台公开到网上。
