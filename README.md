# Pi Workbench

在本机浏览器里管理 Pi 的项目会话。包内还包含 `ask_user_question`，支持单选、多选、是／否和自由输入；在终端或工作台中回答。

## 安装与启动

使用 Node.js 版 Pi（已验证 Pi 1.8.0），从 GitHub 安装指定版本：

```sh
pi install https://github.com/GuoDongdongdong/pi-workbench.git
```

`pi install` 只安装扩展。在 macOS 或 Windows 上，进入要管理的项目，启动交互式 Pi 并运行 `/web-chat`。未安装桌面启动器时，命令会询问是否安装；安装成功后，可以选择立即打开。已安装时，`/web-chat` 会打开工作台，并在左侧显示当前终端所在的项目（已移除的项目可手动重新添加）；如果本机服务已在运行，会复用该服务，不会重新安装。

升级扩展后，等会话空闲再在网页输入 `/reload`，或完整退出并重新打开工作台。只刷新浏览器不会让仍在运行的服务加载新网页资源。

工作台默认使用已安装的官方 Pi CLI，即使是从本地源码版 Pi 运行 `/web-chat`。Windows 在 `PATH` 和 npm 默认全局目录中查找 `@earendil-works/pi-coding-agent`。找不到已安装的版本时，才回退到当前或启动器保存的可用 CLI。

也可以双击启动器来打开独立工作台。退出或重载终端 Pi 不会关闭工作台。网页位于 `http://localhost:3142`，只监听本机。若端口已被其他工作台占用，请先结束旧实例，不要同时写同一个会话文件。

只想在指定项目启用时，使用 `pi install --local <包来源>`。如果项目仍有旧的 `.pi/extensions/ask-user-question.ts`，请用 `pi config` 禁用其中一份，避免重复注册工具。

## 独立启动

安装桌面启动器后，可以直接双击 macOS 的 `~/Applications/Pi Workbench.app` 或 Windows 桌面的 `Pi Workbench` 快捷方式，不必先启动 Pi。启动器会记住安装时的项目目录。macOS 需要 Xcode 命令行工具；Windows 需要 .NET Framework 4.x 编译器和 Windows PowerShell。

也可以不打开 Pi，直接在目标项目目录运行下面的安装脚本。请把路径换成包的实际绝对路径（`pi list` 可查看安装位置）：

```sh
node /path/to/pi-workbench/extensions/web-chat/install-launcher.mjs
```

也可用 `workspace.mjs start` 前台运行。更多细节见[工作台功能说明](extensions/web-chat/README.md)。安装 Pi 包不会安装桌面应用，不会注册登录自启，也不会打开本机端口。

## 选择 GPT-6.3 Astra

终端和网页的 `/model` 都使用 Pi 的模型列表。先在 CMD 运行 `pi update --models` 刷新目录，再运行 `pi --list-models gpt-6.3-astra` 检查是否已收录。

如果尚未收录，可使用 [GPT-6.3 Astra 配置示例](examples/models.gpt-6.3-astra.json)：在 Windows 上将其保存为 `%USERPROFILE%\.pi\agent\models.json`（若设置了 `PI_CODING_AGENT_DIR`，则用该目录）。已有 `models.json` 时，只把示例条目追加到 `providers.openai.models`，不要覆盖其他配置。如果 `openai` 已被配置为代理，请先确认代理支持该模型；示例使用 OpenAI 官方端点。

通过 Pi 的 `/login` 登录 OpenAI 后，用 `/model openai/gpt-6.3-astra` 切换。正在运行的工作台如果没看到新模型，等任务空闲后执行 `/reload`。Codex 客户端可选不代表 Pi 当前登录的账号或工作区也能调用；如果切换成功但请求被拒绝，请确认 Pi 登录的账号及工作区与 Codex 一致。

## 项目

一个页面可同时管理多个项目。点击左侧项目标题可折叠或展开会话列表，拖动标题到另一个项目上可调整顺序。同一浏览器会记住项目顺序和各项目的折叠状态。

点击左侧「添加项目」，可以手动输入项目文件夹的绝对路径，也可以在 Windows / macOS 上点击「选择文件夹…」从系统窗口选取。确认所选文件夹后，项目会自动加入工作台，无需再点「添加」；手动输入路径时仍需点「添加」。每个项目在左侧独立显示，悬停在标题上可查看路径；点项目旁的「＋」可新建会话；在当前项目的空白对话页也可直接按 Enter 发送首条提问，工作台会自动创建会话。点击「×」仅从工作台移除项目，不删除文件或会话，也不会停止任务。重新添加相同路径即可继续查看。

按 `Ctrl+F`（macOS 也可按 `⌘F`）打开右侧全局搜索浮窗，可以按关键词搜索所有已添加项目的提问和回复。结果按项目分组，只显示匹配的提问和回复片段；点击可跳到原文。再次按快捷键或点击「关闭」可以收起浮窗。搜索只检查各会话当前分支，不会切换分支或中断任务。

不要将 3142 端口转发到其他设备。分享会话是可选操作，确认后才会把当前分支上传到指定的分享服务；它不是把本地工作台公开到网上。
