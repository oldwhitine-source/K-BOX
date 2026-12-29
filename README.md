# 见识盒

以简洁的玻璃卡片，在碎片时间发现一个有趣、易懂的小知识。

## 个人抽卡

[公开分享](https://greasy-cobra-d0gufk5lr1abc0d7b-1550027719.ap-shanghai.app.tcloudbase.com/?deck=shared)无需登录。本次经授权发布的是独立副本。以后保存到「我的盒」的记录和新照片仍保持私密。修改或删除私人原件不影响已发布副本。要撤下公开内容，在「公开分享」中用管理员权限移除对应的公共卡。

在当前浏览器打开[我的盒](https://greasy-cobra-d0gufk5lr1abc0d7b-1550027719.ap-shanghai.app.tcloudbase.com/my-box)并登录，首页「随便看看」会混抽公共卡和云端个人卡。[只抽我的](https://greasy-cobra-d0gufk5lr1abc0d7b-1550027719.ap-shanghai.app.tcloudbase.com/?deck=mine)仅从个人云端盒抽取。个人卡不会进入公共库。仅存本机的卡片需在原浏览器登录后点击「同步本机卡片」。

## 回到全页翻卡特效版

注意，历史标签不含 JSH-033 的公开图片接口。重新部署当前主站必须保留部署包中的 `published-images/`，具体见[架构地图](docs/架构地图.md#公开分享与附图)。旧标签程序包仅用于历史还原。

标签 `jsh-027` 保存了双面问答、手机拖动、全页背景特效、个人盒、投稿和批量审核。之后的实验可以在新分支进行。需要对比或从这里重新开发时，在仓库根目录运行以下命令。它会另外打开一份代码，保留当前目录里的实验进度。

```sh
git fetch origin --tags
git worktree add -b restore/jsh-027 ../K-BOX-jsh-027 jsh-027
```

打开新目录后，按下方说明启动本地服务。若需恢复线上版本，可从仓库根目录导出当时的 CloudBase 程序包，再使用原环境配置部署并验证。

```sh
git archive --format=zip --output=../K-BOX-jsh-027.zip jsh-027 scf_bootstrap cloudbase/index.mjs cloudbase/personal-box.mjs cloudbase/store.mjs content/local-db.mjs content/schema.sql content/service.mjs prototype/app.js prototype/import-guide.html prototype/index.html prototype/manage.html prototype/manage.js prototype/my-box.css prototype/my-box.html prototype/my-box.js prototype/style.css
```

取回代码和导出程序包都不会自动更改线上站点。标签不含云端卡片、图片、投稿数据、口令或环境配置。重新部署前应核对现有数据库结构与该版本的兼容性。

项目流程和文档入口见[项目手册](docs/项目手册.md)。新需求可复制[迭代任务模板](docs/迭代任务模板.md)。线上入口和数据流向见[架构地图](docs/架构地图.md)。

## 本地运行

安装 Node.js 22.13 或更高版本后，在本目录运行：

```sh
node prototype/server.mjs
```

打开 http://127.0.0.1:4190 。项目使用 Node 内置功能，无需安装第三方依赖。若端口已被原项目占用，可先关闭原服务，或在 PowerShell 中运行 `$env:PORT=4191` 后启动。

首次启动会在 content/private 中生成本地数据库及本地口令。/import 是草稿投稿页，/admin 是审核页。IMPORT_TOKEN 用于投稿；ADMIN_TOKEN 仅供管理员使用。该目录不会被 Git 跟踪。

```sh
node tools/test-content.mjs
node tools/build-cloud.mjs
```

测试检查内容校验、草稿隔离、发布门槛、版本历史及权限。build 生成云端 Worker，不会自动部署网站。

## 当前功能

- 按领域或随机抽取公开知识卡片。
- 每张卡先显示问题，点击卡面可在问题与答案之间翻转。切换领域或再抽一张时从问题面开始。
- 手机左右慢拖或快扫可翻面，短拖松手会回弹。成功翻面后，随机特效从卡片背后向整页留白扩散。详见 [翻卡验收](prototype/README.md#翻卡验收)。
- 独立内容库、共享口令投稿、管理员审核、修订历史与内容快照导出。
- 个人盒支持跨设备同步、紧凑列表、批量管理和 GPT 卡片附图。

## 目录

| 目录 | 用途 |
| --- | --- |
| prototype | 网页、样式、交互及本地服务 |
| content | 种子内容、分类、数据库结构和服务 |
| tools | 测试、内容维护与云端构建脚本 |
| cloud | 云端 Worker 源码和部署配置 |
| design | 视觉探索素材与说明 |
| 根目录 Markdown | 产品简报、需求、记忆、工作日志 |

## Git 与网站关系

本目录是 2026-12-03 从原见识盒项目整理的 Git 工作副本，日常维护从本目录开始。仓库已配置 `origin`。原项目及历史部署仓库保留，独立存放。

CloudBase 为主站。`cloud/.openai/hosting.json` 是历史 Sites 配置，`npm run build` 生成旧 Worker。开发与线上环境各自使用对应的数据库和口令。私有文件的管理方式见[项目手册](docs/项目手册.md#开发和发布核对)。

上传 GitHub 时使用本项目根目录，不要把 content/private、环境文件或数据库加入版本控制。项目未指定开源许可证；是否公开及采用哪种许可证由项目负责人决定。

完整内容更新流程见《内容更新方案.md》。历史文档中的旧状态以最新工作日志为准。

也可以使用 `npm start` 和 `npm test` 启动本地服务和运行内容回归。


## 跨对话整理与投稿

将 [跨对话知识卡片投稿标准](docs/跨对话知识卡片投稿标准.md) 和材料一起上传到新的 GPT 对话。文档包含编辑标准、来源定位、字段限制、接口和可复制提示词。没有 HTTP 写入工具的对话交付 JSON，由用户粘贴到投稿页面。仅提交待审草稿，不自动发布。

日常投稿与审核使用 CloudBase。维护命令 node tools/remote-library.mjs 默认访问该站点。个人笔记、照片与 GPT 链接导入请使用同站点的 /my-box，数据仍按个人盒权限管理。旧站可导出的公共库及待审历史保存在私有迁移快照中。
