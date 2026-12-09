# 网页翻译 · Fanyi

一个轻量的浏览器网页翻译扩展，支持 **Chrome / Edge / Firefox**。

不依赖官方 API Key，默认使用必应翻译接口（国内外均可访问），把整页文本翻译成目标语言，并以**双语对照**或**仅译文**的方式显示。还支持右键划词翻译、动态内容翻译、按域名自动翻译。

> 项目位置：`/home/daodao1999/AI/fanyi`

---

## 功能

- **整页翻译**：一键翻译当前网页的标题、正文、列表、表格等文本块。
- **双语对照**：原文保留，译文显示在下方，适合阅读和学习。
- **仅译文**：隐藏原文，只显示译文。
- **自动翻译**：可对指定网站、或所有网站自动翻译。
- **划词翻译**：选中文本后右键“翻译选中文本”，弹出小面板显示译文。
- **动态内容**：通过 `MutationObserver` 自动翻译新加载的内容（无限滚动、SPA 等）。
- **多翻译服务**：必应（默认）/ 谷歌 / MyMemory / 自建 LibreTranslate / 自动降级。
- **格式保留**：译文以独立文本块插入，不破坏原网页链接、图片和事件。
- **还原**：一键恢复原文。
- **快捷键**：`Alt + T` 翻译 / 还原当前页面。
- **深色模式**：弹窗、设置页、划词面板自动适配系统主题。

---

## 构建

```bash
cd /home/daodao1999/AI/fanyi
chmod +x build.sh
./build.sh
```

构建产物：

| 产物 | 用途 |
| --- | --- |
| `dist/chrome/` | Chrome / Edge 加载已解压的扩展 |
| `dist/firefox/` | Firefox 临时载入 |
| `dist/fanyi-chrome.zip` | Chrome 网上应用店 / 分发 |
| `dist/fanyi-firefox.zip` / `.xpi` | Firefox 分发 / 临时安装 |

> 需要 Python 3 + Pillow 生成图标，以及 `zip` 打包。图标也可以直接用 `src/icons/` 中的现成文件。

---

## 安装

### Chrome / Edge

1. 打开 `chrome://extensions/`（Edge 为 `edge://extensions/`）。
2. 右上角打开 **开发者模式**。
3. 点击 **加载已解压的扩展程序**，选择 `dist/chrome/` 目录。
4. 固定工具栏中的“译”图标即可使用。

### Firefox

临时安装（重启后失效）：

1. 打开 `about:debugging#/runtime/this-firefox`。
2. 点击 **临时载入附加组件**。
3. 选择 `dist/firefox/manifest.json`。

永久安装需要签名：可以把 `dist/fanyi-firefox.zip` 上传到 [addons.mozilla.org](https://addons.mozilla.org/) 进行自助分发，或在 Firefox Developer Edition / Nightly 中设置 `xpinstall.signatures.required = false` 后安装 `.xpi`。

> Firefox 首次使用时，如果页面是在安装扩展之前打开的，点击工具栏图标会自动注入脚本。

---

## 使用

1. 打开任意网页。
2. 点击工具栏图标，选择目标语言和服务。
3. 点击 **翻译此页**。
4. 需要还原时点击 **还原**，或按 `Alt + T`。
5. 右键菜单：
   - **翻译此页面**
   - **翻译选中文本**
   - **还原原文**

设置页（弹窗右上角齿轮）可以调整：

- 默认翻译服务、必应站点、并发数、每批段数
- 目标语言 / 源语言
- 双语对照 / 仅译文、译文左侧竖线、译文颜色
- 所有网站自动翻译、指定网站自动翻译、排除网站

### 快捷键修改

Chrome / Edge：`chrome://extensions/shortcuts` 可以修改 `Alt+T`。
Firefox：`about:addons` → 齿轮 → 管理扩展快捷键。

---

## 翻译服务说明

| 服务 | 特点 | 适用场景 |
| --- | --- | --- |
| **必应（默认）** | 免费接口，无需 Key，使用 `cn.bing.com`，国内外都可访问 | 日常首选 |
| **谷歌** | 免费非官方接口，质量好 | 网络可访问 Google 时 |
| **MyMemory** | 免费，有每日额度，长文本不支持 | 兜底 |
| **LibreTranslate** | 可自建、可离线，需填写地址和 Key | 隐私要求高 / 内网 |
| **自动选择** | 依次尝试 必应 → 谷歌 → MyMemory | 不确定网络环境时 |

> 这些免费接口均为非官方公开接口，可能因服务方调整、频率限制或人机验证而短时失效。遇到失败时可以：
> 1. 等待几分钟再试；
> 2. 在设置中切换服务；
> 3. 降低并发数（默认 3）。

---

## 项目结构

```
fanyi/
├── build.sh                  # 构建脚本
├── src/
│   ├── manifest.chrome.json  # Chrome / Edge 清单
│   ├── manifest.firefox.json # Firefox 清单
│   ├── background.js         # 后台：翻译请求、令牌、右键菜单、快捷键
│   ├── content.js            # 内容脚本：文本采集、渲染、划词面板
│   ├── content.css           # 译文样式
│   ├── popup.html/.css/.js   # 工具栏弹窗
│   ├── options.html/.css/.js # 设置页
│   ├── lib/
│   │   ├── compat.js         # Chrome/Firefox API 兼容层
│   │   └── languages.js      # 语言表与代码映射
│   └── icons/                # 图标
├── tools/make_icons.py       # 图标生成
├── test/sample.html          # 手动测试页
└── dist/                     # 构建产物（运行 build.sh 后生成）
```

---

## 工作原理

1. 内容脚本遍历 DOM，挑选“叶子块级元素”（`p`、`li`、`h1-h6`、`td`、`blockquote` 等），跳过代码块、表单、隐藏元素和已翻译区域。
2. 把文本按预算分批发送给后台脚本。
3. 后台脚本优先复用缓存，然后按所选服务请求翻译；必应模式会先抓取翻译页中的 `IG / IID / token / key`，再调用 `ttranslatev3`。
4. 内容脚本把译文插入原文下方（双语）或包装隐藏原文（仅译文），并用 `data-fanyi-unit` 标记避免重复翻译。
5. `MutationObserver` 监听新增节点，自动翻译后续加载的内容。

---

## 已知限制

- 不翻译 `iframe` 内的跨域内容（`all_frames: false`）。
- 不翻译 `chrome://`、`edge://`、`about:`、扩展页等浏览器内部页面。
- 不翻译 `<code>`、`<pre>`、`<script>` 等代码和脚本内容。
- 部分网站使用 `translate="no"` / `notranslate` 标记时会被尊重。
- `file://` 页面需要在扩展详情中开启“允许访问文件网址”（Chrome/Edge）。
- 页面使用 Shadow DOM 渲染的内容暂不覆盖。
- 免费接口有速率限制，大页面首次翻译可能需要几十秒，建议保持默认并发 3。

---

## 隐私

- 扩展不收集任何个人数据，也不包含统计或追踪代码。
- 待翻译文本会发送到你所选择的翻译服务（必应 / 谷歌 / MyMemory / 自建 LibreTranslate）。
- 翻译缓存仅保存在浏览器内存中，关闭页面或后台休眠后可能被清空。
- 设置保存在浏览器同步存储（`chrome.storage.sync`）中。

---

## 开发调试

- Chrome / Edge：`chrome://extensions/` → 打开开发者模式 → 点击扩展的“检查视图 / Service Worker”查看后台日志；在网页控制台查看内容脚本日志。
- Firefox：`about:debugging` → 检查 → 控制台。
- 本地测试页：打开 `test/sample.html`，点击“翻译此页”，再点击“Add dynamic content”验证动态翻译。
- 修改源码后重新执行 `./build.sh`，然后在扩展管理页点击“重新加载”。

---

## License

MIT
