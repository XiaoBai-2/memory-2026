# 年度记忆 2026 · 独立网页 + 编辑台

把一年的内容装进一本会动的年度册：**十二个问题、八个章节**——年度原声、年度独白、年度群像、年度剧照、年度滋味、年度创作、年度放映、年度拾光。这个文件夹同时包含展示网页和支持手机填写的编辑台，是一个可以单独建仓库、单独部署的项目。

> 适合先看效果：[在线示例（GitHub Pages）](https://xiaobai-2.github.io/memory-2026/)

当前仓库里的照片、文字、音乐和短片都是可替换的示例内容，不代表真实个人经历。换成自己的内容后，再决定哪些适合公开。

## 不会写代码：使用 Windows 离线版

如果你（或买家）只想在 Windows 电脑上填写内容、看成品，不想安装 Node、GitHub 或任何 AI 工具，可以直接使用仓库 [`release`](release) 目录里的离线压缩包。网络上传 GitHub Releases 时，把同名 `.zip` 作为 Release 附件上传即可，不需要把几百 MB 的压缩包提交进 Git。

1. 取得 `年度记忆-离线版-v1.0.0-win-x64.zip`，右键**全部解压**到一个普通文件夹。不要只把 exe 单独拷出来运行。
2. 双击文件夹里的 **`年度记忆.exe`**。第一次打开会把程序准备好，通常几十秒；以后几秒即可。当前版本没有购买代码签名证书，Windows 弹出“已保护你的电脑”时选**更多信息 → 仍要运行**。
3. 在启动窗口点**打开编辑台，开始填写**。填写十二问、上传照片和视频、选择音乐；每次修改后请点相应页面的保存按钮。保存后编辑台会在后台重新生成预览。
4. 点**查看网页效果**看最终效果；满意后用窗口里的**导出一个独立网页**，选择文件夹，程序会给你一份可以上传到静态托管的成品网页。**备份我的内容（ZIP）**可以备份文字与上传的照片、音视频；**从备份恢复…**会先自动备份当前内容，再恢复所选备份。

内容保存在你自己的电脑 `%LOCALAPPDATA%\Memory2026\workspace`，不上传到作者的服务器，也不需要登录。卸载/换电脑前请先在启动窗口备份。离线版不会自动把内容发到 GitHub，也不会替你在公网发布；导出的网页让别人在线看到，仍需你或买家把它交给静态托管服务。

离线版的边界：只支持 Windows 10/11 x64；安装包没有代码签名；它是一份**当前内容的快照**，你后来又改了模板或内容，要重新运行 `npm run offline:pack` 才会包含最新修改。离线版导出的独立网页使用相对资源路径和 hash 路由，可以整文件夹上传到 GitHub Pages（含 `/仓库名/` 项目页）、Netlify、对象存储静态站点或自己的服务器子路径，无需改路径配置。它仍是**单人本地版**，不是多买家注册、付费授权和防分享系统；售卖方式见 [访问控制与售卖指南](docs/访问控制与售卖指南.md)。

更完整的用户说明和打包、发布注意事项见 [Windows 离线版打包与发布指南](docs/离线版打包与发布指南.md)。

## 一分钟了解它能做什么

| 场景 | 命令 | 是否需要口令 | 监听范围 |
| --- | --- | --- | --- |
| 自己在本机编辑、预览 | `npm run studio` | 否 | 只有本机 `127.0.0.1` |
| 分享给同一 Wi-Fi 下受邀的人 | `npm run share` | 是，终端随机生成或由你指定 | 局域网，编辑台和预览都要先输口令 |
| 把年度册发布成公开网页 | GitHub Pages（推送后自动） | **否，网页公开可访问** | 互联网 |

**先说明最重要的一条边界**：GitHub Pages 只能托管纯静态网站，不能运行编辑台，也不能验证口令。所以推上 GitHub 的页面是公开读物；需要口令保护的是你自己电脑上运行的编辑台和预览。要让别人通过分享才有权使用，请用 `npm run share`，不要把公开的 Pages 链接当成私密编辑入口。

更完整的访问控制说明、买家和卖家如何正常使用、售卖前必须补齐的系统，见 [访问控制与售卖指南](docs/访问控制与售卖指南.md)。

## 快速开始

需要 Node.js 20 或更高版本，建议 Windows 10/11、macOS 或 Linux。首次使用先安装依赖：

```bash
npm install
npm run studio
```

然后打开终端提示的地址：

- 编辑台：<http://localhost:5180/>
- 年度册预览：<http://localhost:4180/>

第一次运行或改动数据后会自动构建网页，约 20–40 秒。编辑台保存内容后也会在后台重新生成预览。

## 你要的“分享后才能用”怎么开启

关闭本机服务后，在项目文件夹运行：

```bash
npm run share
```

或者直接双击 Windows 的 `start-share.cmd`。它会：

1. 生成一个本次会话专用的分享口令（形如 `ABCD-2345`），只显示在当前终端窗口，不写进仓库。
2. 同时启动编辑台和年度册预览，并监听局域网地址。
3. 终端会列出可发给受邀者的局域网地址，例如 `http://192.168.1.20:4180/`。

收到地址和口令的人，先看到口令页；输入正确口令后才能打开编辑台和年度册预览。未输入口令时：

- 编辑台页面会跳转到口令页，接口直接返回 `401`；
- 预览页面会跳转到同一个口令入口，图片、音频、视频和脚本同样拿不到；
- 口令连续输错 5 次会被暂时限制 10 分钟；
- 浏览器只保存经过签名的限时 Cookie，默认 12 小时后需要重新输入口令。

按 `Ctrl+C` 或关闭终端窗口后，分享立即停止；下次 `npm run share` 会换一个新口令。想固定本次运行的口令，可在启动前设置环境变量 `EDITOR_ACCESS_CODE`（手机电脑同一 Wi-Fi 时，Windows 需要先在防火墙提示里允许“专用网络”，不要允许“公用网络”）。

### 口令分享的适用边界

- **同一个口令同时进入编辑台和预览**。所以请把它当成“共同编辑邀请”，只发给愿意一起编辑的人；不要把编辑台口令发给只想浏览的读者。
- **这不是给每个买家独立账号的系统**。同一时间只管理一本年度册、一个数据目录。若要让多位买家各自登录、各自填写、互不可见，需要多租户改造，见指南。
- **默认只面向本机或同一局域网**。它没有替你把服务安全地暴露到公网，也不替代 HTTPS、备案、支付和实名等要求。
- **不要依赖明文 HTTP 传输敏感内容**。同一 Wi-Fi 下也尽量只邀请可信的人，用完就停掉分享。

### 可调整的设置（可选）

| 环境变量 | 作用 | 默认 |
| --- | --- | --- |
| `EDITOR_ACCESS_CODE` | 指定分享口令，至少 6 位 | `npm run share` 每次随机生成 |
| `EDITOR_HOST` | 编辑台监听地址 | 有口令时 `0.0.0.0`；无口令时 `127.0.0.1` |
| `PREVIEW_HOST` | 预览监听地址 | 与 `EDITOR_HOST` 相同 |
| `PHOTOS_PORT` / `PHOTOS_SITE_PORT` | 编辑台 / 预览端口 | `5180` / `4180` |
| `EDITOR_SESSION_TTL_SECONDS` | 登录会话有效秒数，范围 5 分钟到 30 天 | `43200`（12 小时） |
| `EDITOR_SESSION_SECRET` | 可选的会话签名密钥，至少 16 字节 | 从口令派生 |
| `EDITOR_TRUST_PROXY=1` | 只应在自己可信的反向代理后面使用 | 不启用 |
| `EDITOR_PUBLIC_ORIGIN` | 编辑台对外公开的 Origin，例如 `https://example.com` | 不设置 |
| `EDITOR_PUBLIC_URL` | 预览服务跳转解锁页时使用的对外编辑台地址 | 同主机的 5180 端口 |

> 反向代理相关变量是给熟悉部署的人准备的，不是“公网一键上线”开关。没有正确配置 HTTPS 和代理时，不要对外暴露端口。更换口令或设置新的会话密钥后，旧会话会失效。

## 推送到 GitHub 并自动发布

### 第一次发布

1. 在 GitHub 新建一个**独立空仓库**，例如 `memory-2026`。不要复用旧的 `你的用户名.github.io` 仓库。
2. 在本项目文件夹执行（把地址换成你的新仓库）：

   ```bash
   git init -b main
   git add .
   git commit -m "Initial standalone memory-2026 site and editor"
   git remote add origin https://github.com/<你的用户名>/memory-2026.git
   git push -u origin main
   ```

3. 打开新仓库的 **Settings → Pages → Build and deployment → Source**，选择 **GitHub Actions**。
4. 等 `Deploy to GitHub Pages` 工作流完成。普通项目仓库会发布到：

   ```text
   https://<你的用户名>.github.io/memory-2026/
   ```

5. 每次推送 `main` 都会重新构建。工作流会自动按仓库名设置 `APP_BASE`：普通仓库用 `/<仓库名>/`，如果仓库名恰好是 `<你的用户名>.github.io` 才用 `/`。

也可以先把整个文件夹压缩备份；`.gitignore` 已经排除了 `node_modules/`、`dist/` 和本地临时文件。

### 上线前请确认

- GitHub Pages 的站点和仓库源代码（公开仓库时）都可能被任何人看到。当前模板内容是示例；换成真实照片、姓名、声音、地址之前，先确认你愿意公开它们。
- 想要私有源码，需要私有仓库和账号套餐支持私有 Pages；否则请只放可以公开的示例或改用其他托管。
- GitHub Pages 上**没有**口令保护和编辑台。要保护内容，就不能把它作为公开的静态页面发出去。
- 其他静态托管可用构建命令 `npm run build`、发布目录 `dist`；若部署在子路径，要设置 `APP_BASE`，例如 `APP_BASE=/annual/ npm run build`。
- 自定义域名或部署在域名根路径时，把工作流中的 `APP_BASE` 改为 `/`，并按需要配置 Pages 的自定义域名。

## 编辑内容

### 1. 标题、年份、刊号

编辑 `src/data/album.json` 的 `meta`（年份、书脊标题、副标题、期号、封底短句等）。首页主视觉来自 `public/images/hero-bg.webp`；页面标题、描述和分享图在 `index.html` 中。

### 2. 十二个问题与回答

`src/data/questions.json` 每题包含：

| 字段 | 用途 |
| --- | --- |
| `question` | 问题 |
| `song` | 这一问的歌名与歌手 |
| `lyric` | 展示的一句歌词 |
| `content` | 回答正文，`\n` 分段；留空时展示模板彩蛋回信 |

可以在编辑台 `/answers` 逐题填写并保存，也可以手改 JSON。模板彩蛋在 `src/data/questions.easter-egg.json`。

### 3. 照片

- 每个问题对应的照片登记在 `album.json` 对应条目的 `photos` 中。
- 不属于具体问题的照片放在 `categories` 的五个抽屉：`people`（年度剧照）、`scenery`（只在拾光隧道出现）、`food`（年度滋味）、`group`（年度群像）、`work`（年度创作）。
- 运行 `npm run photos:sync` 会根据 `album.json` 生成 `src/data/photos.json`、压缩缩略图和清晰版，并生成视频封面。需要 `ffmpeg` 的部分没有安装时会退回原图。

也可以直接运行 `npm run share`（或本机运行 `npm run studio`）用浏览器上传。编辑台各页面：

| 地址 | 功能 | 写入位置 |
| --- | --- | --- |
| `/` | 各板块完成情况和预览入口 | — |
| `/upload` | 按分类批量上传照片 | `public/photos/`、`album.json` |
| `/videos` | 上传、说明、删除成片 | `public/videos/clips/`、`src/data/clips.json` |
| `/answers` | 逐题填写回答 | `src/data/questions.json` |
| `/music` | 歌曲、歌词、音频、封面 | `questions.json`、`public/audio/`、`public/covers/` |
| `/organize` | 照片说明、日期、排序、删除 | `album.json`、`photos.json` |

保存后编辑台会自动重新构建网页；需要线上更新时再提交并推送改动。非 MP3 音频和部分图片处理需要 `ffmpeg`。

### 4. 音乐

- 音频默认 `public/audio/01.mp3` 至 `12.mp3`。
- 曲目信息从 `questions.json` 组装，封面临时使用对应问题的第一张照片。
- 示例音频的授权说明在 `public/audio/LICENSE.md`。

### 5. 短片

- 默认十二段在 `public/videos/01.mp4` 至 `12.mp4`，封面由同步脚本生成。
- 编辑台上传的成片保存在 `public/videos/clips/`，清单是 `src/data/clips.json`；上传内容优先于默认短片，删光后回到默认短片。

### 6. 字体与图片素材

Fontsource 字体通过 npm 安装；打字机纸面使用的 `public/fonts/huiwen-mincho.woff2` 是单独的第三方字体，**商用前请确认授权**，不需要时可删除并让回退字体接管。示例照片是 AI 生成的占位图，可直接替换。

## 验证

```bash
npm test                # 口令门禁、会话、跨站请求、受保护预览、离线版升级保护等 13 项测试
npm run build           # 根路径构建
npm run offline:pack    # Windows x64：重新生成离线压缩包（需先 npm install，PATH 中有 ffmpeg/ffprobe）
```

构建时会先检查 TypeScript，再生成 `dist/` 和深链接回退页 `dist/404.html`。本项目已在 Windows 上用 Node.js 22、Edge 和 Playwright 实际打开 `/memory-2026/` 子路径站点，确认首页、十二问深链接、字体和图片都从子路径加载。

## 目录

```text
.github/workflows/deploy.yml   GitHub Pages 自动测试、构建、发布
src/
  data/                         album/questions/photos/clips/tracks 等内容数据
  pages/                        Home、Questions、Music、Question、Video 等页面
  components/                   打字机、黑胶、照片长河、转场等组件
  lib/asset.ts                  按 Vite base 生成公开资源路径
public/                         图片、照片、音频、视频、字体等静态素材
scripts/
  studio.mjs                    同时启动本机编辑台与预览
  share.mjs                     一键设置口令并开放局域网分享
  build.mjs                     离线打包使用的不依赖 npm 的构建脚本
  offline-build.mjs             组装 Windows 离线版并生成 ZIP
  offline-workspace.mjs         离线版首次安装与升级时保护用户数据
  offline-zip.ps1               压缩离线包
  editor-auth.mjs               会话、口令、Cookie、防爆破
  photo-upload.mjs              编辑台服务（上传、保存、自动构建）
  site-preview.mjs              受口令保护的年度册预览服务
  unlock.html                   分享口令页
  photo-upload/...              编辑台各页面
  sync-photos.mjs、postbuild.mjs 素材同步、构建后处理
tests/                          自动化测试
docs/访问控制与售卖指南.md        分享范围、购买流程、售卖前改造清单
docs/离线版打包与发布指南.md       Windows 离线版的使用、重新打包与发布
launcher/                       Windows 离线版启动器源码、许可与用户说明
```

## 已知取舍

- 这是单租户项目：一个正在运行的实例只对应一本年度册、一套数据。多人共同编辑共享同一份内容，没有买家账号、权限分组或计费。
- 页面按电脑横屏设计，手机查看时缩放；编辑台页面可以用手机填写。
- 照片隧道需要 WebGL2，老旧设备会降级成静态图。
- 如果访客能直接看 GitHub 仓库或 Pages 成品，内容就不再保密；真正的内部预览应走受保护的本地方案或另建服务端。
- 示例照片、短片和文案是模板内容，不代表真实人物或经历。

## 许可

代码以 MIT 许可发布（见 `LICENSE`）。示例图片、音频和第三方字体各自遵循其说明或上游许可；商用前请分别核对。
