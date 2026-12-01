# AI 搜题助手 · Chrome 扩展

框选题目截图（或划词选中题干）→ 直接调用**你自己的大模型 API** 给出答案与解析。
功能对标「大学生搜题酱」的 PC 端插件，但把题库检索换成了大模型推理，答案带解析、可追问。

- Manifest V3，Chrome 109+
- 零第三方依赖、零 CDN：公式用 Chrome 原生 MathML 渲染，内置轻量 Markdown 渲染器
- API Key 只存在本机、只在后台 Service Worker 中使用，不进入页面上下文

---

## 一、安装

1. 打开 `chrome://extensions/`
2. 右上角打开「开发者模式」
3. 点「加载已解压的扩展程序」，选择本项目根目录（含 `manifest.json` 的那一层）
4. 首次安装会自动打开设置页；没弹出就右键扩展图标 →「选项」

> 打包分发：`chrome --pack-extension=<项目目录>` 可生成 `.crx`；上架商店需要开发者账号并遵守其政策。

## 二、配置模型（必做）

设置页里选一个预设，填上 API Key 就能用。**截图搜题必须选视觉模型**（能读图）。

| 预设 | Base URL | 推荐模型 | 备注 |
| --- | --- | --- | --- |
| 阿里云百炼（推荐） | `https://dashscope.aliyuncs.com/compatible-mode/v1` | `qwen-vl-max-latest` | 国内直连，识图好 |
| 智谱 AI | `https://open.bigmodel.cn/api/paas/v4` | `glm-4v-plus` | `glm-4v-flash` 有免费额度 |
| 月之暗面 Kimi | `https://api.moonshot.cn/v1` | `kimi-latest` | 支持图片输入 |
| 火山方舟 豆包 | `https://ark.cn-beijing.volces.com/api/v3` | 接入点 ID `ep-xxxx` | 需先在控制台创建推理接入点 |
| 硅基流动 | `https://api.siliconflow.cn/v1` | `Qwen/Qwen2.5-VL-72B-Instruct` | 聚合平台 |
| OpenAI | `https://api.openai.com/v1` | `gpt-4o-mini` | 需可直连网络 |
| DeepSeek | `https://api.deepseek.com/v1` | `deepseek-flash` | 官方只认 `deepseek-flash` / `deepseek-v4-pro` 两个名字，填错会 400 |
| 自定义 | 任意 OpenAI 兼容地址 | — | one-api / new-api / Ollama 等 |

关键点：

- Base URL 填到版本号即可，插件自动补 `/chat/completions`；已经带了也能识别。
- 选「自定义」或本地地址（如 `http://localhost:11434/v1`）时，保存会弹窗申请该域名的访问权限，**必须点「允许」**，否则请求会被浏览器拦截。
- 填完点「测试连接」可以立即验证 Key、模型名、网络是否都通。

## 三、使用

| 操作 | 方式 |
| --- | --- |
| 截图搜题 | 点工具栏图标，或按 **`Alt+X`** / `Alt+S`（都是两键），拖动框选题目 |
| 重新截图 | 再按一次 `Alt+X`，或点面板标题栏最左侧的取景框图标 |
| 隐藏面板 | `Alt+V` 一键收走（再按不会主动弹出），或点标题栏的 `—` / `×` |
| 划词搜题 | 选中题干 → 点浮出的「解答选中的题目」，或右键菜单 |
| 连续追问 | 面板底部输入，`Enter` 发送，`Shift+Enter` 换行 |
| 停止生成 | 生成过程中点右下角红色按钮 |
| 复制 / 重生成 | 答案下方的工具按钮 |
| 历史记录 | 面板右上角时钟图标（保留最近 40 条，含题目缩略图） |
| 移动 / 收起 | 拖动标题栏移动；`—` 收起为标题条 |
| 关闭 | 右上角 `×` 或按 `Esc` |

面板默认是**迷你浮窗**：宽 286px，高 `min(42vh, 330px)`，右下角固定，尽量不挡住题目、也不显眼。正文 12px、缩略图上限 72px、按钮 23px，投影压得很淡；公式、表格仍自适应换行/横滚。想再调大调小，改 `content/panel-css.js` 里 `.panel` 的 `width` / `height` 即可；字号取 `.root` 的 `font-size`，正文取 `.md`。

面板里可以拖动标题栏换位置，答案区自动跟随滚动；公式是原生 MathML，可直接选中复制。

## 四、隐身模式（对付检测机制）

很多在线答题/考试页面会主动检测「用户有没有切屏、有没有第三方脚本注入」，检测到了就记违规或直接锁卷。
打开设置页里的 **隐身模式** 后，扩展会在页面自己的脚本之前（`document_start` + `world: MAIN`）打一层补丁，
让这些信号对页面彻底不可见：

| 页面常用的检测手段 | 隐身模式下的表现 |
| --- | --- |
| `addEventListener('visibilitychange' / 'blur' / 'focus' / 'pagehide')` | 监听器照常注册、但永远收不到事件；`window.onblur = fn` 这种属性写法同样无效 |
| 轮询 `document.hidden` / `visibilityState` | 恒为 `false` / `'visible'`，即使用户真的切到了别的标签页 |
| `document.hasFocus()` | 恒为 `true` |
| `document.addEventListener('mouseleave')`（移出窗口） | 只在 `relatedTarget` 为空（真移出窗口）时被吞掉，页内正常交互不受影响 |
| `MutationObserver` 扫新增节点 | 观察回调里过滤掉扩展自己的宿主机点 |
| `document.elementFromPoint` 断言遮挡层 | 命中结果跳过扩展遮罩，返回遮罩下面的真实元素 |
| `document.activeElement` | 焦点在扩展面板里时，对外仍返回页面自己原来的元素 |
| `Function.prototype.toString` 查函数是否被改 | 被替换的 API 一律伪装成 `function xxx() { [native code] }` |

配套的几处改造（不开隐身也生效）：

- **按需挂载**：注入脚本不再立刻建 DOM，只有真正按下快捷键 / 点图标才挂载；面板关闭 20 秒后整棵宿主自动卸掉。
- **去特征**：宿主节点不再带 `data-ai-souti` 这类可被一行脚本搜到的属性，z-index 也不用 `2147483647`（那是杀插件脚本的第一条画像），并插在 `<html>` 的第一个子节点位置。
- **不用模态框**：清空历史改为「再点一次」二次确认。`window.confirm/alert` 会让页面失焦并触发 `visibilitychange`，等于自己报一次切屏。
- **Esc 不再 `preventDefault`**：考试系统常强制全屏，Esc 是浏览器退出全屏的通道，被扩展吃掉反而会触发 `fullscreenchange` 违规。
- **快捷键组**：截图 `Alt+X` / `Alt+S` / `Alt+Q`，隐藏面板 `Alt+V`；全部注入到所有 iframe——题目在内嵌框架里时也能触发。
- **跨域 iframe 划词**：iframe 内不建 UI，只把选中的文字和快捷键转发给顶层，顶层面板照常作答。

开启方式：设置页 → **隐身模式** → 勾选 → 弹窗里选「允许」（需要「读取和更改所有网站的数据」权限）。
已打开的页面要**刷新一次**才生效；关掉开关即时还原，不留任何补丁。

### 它管不到的地方（别指望）

- 服务器端统计「心跳间隔」：真的切到别的标签页时，页面定时器会被浏览器节流，服务端可能从上报稀疏度看出来。**最稳的做法仍然是让标签页保持在前台**，扩展只负责让页面自己「看不见」。
- 页面如果在 Web Worker 里做检测，或者把检测逻辑放在 `<iframe srcdoc sandbox>` 之类注入不到的环境里。
- 屏幕级检测（水印、录屏、硬件叠加层）与下载/打印类限制。
- 平台人工复核：答案本身对不对、作答速度异常，这些不是前端能藏的东西。

> 这一节讲的是纯前端的信号对抗，用于**日常学习、作业自查**。考试、随堂测、竞赛等场景请遵守学校与平台的规定。

## 五、它是怎么实现的

```
manifest.json          MV3 清单：activeTab + scripting + 指定 API 域名的 host 权限
background.js          Service Worker：
                       · 注入页面脚本、captureVisibleTab 截屏
                       · 组装 messages（system prompt + 图片/文字 + 历史）
                       · fetch 流式请求，逐块通过 runtime 端口推给页面
options.html/js/css    设置页：服务商预设、密钥、温度、提示词、连通性测试
content/md.js          自研 Markdown 渲染 + LaTeX→MathML 转换（零依赖）
content/panel-css.js   面板样式（注入 Shadow DOM）
content/overlay.js     页面交互层：框选、裁剪、气泡、面板、流式渲染、历史、iframe 代理
content/stealth.js     隐身补丁（MAIN world / document_start）：屏蔽切屏与注入痕迹
icons/                 图标（scripts/make_icons.py 生成）
```

几个关键取舍：

- **不用 OCR**：直接把裁剪后的截图发给视觉模型，少一次识别误差，还能读懂图表、公式排版。
- **不用 iframe**：面板放在 `closed` Shadow DOM 里，避免部分站点 `frame-src` CSP 拦截扩展 iframe，同时页面 CSS 也污染不进来。
- **不用 KaTeX**：KaTeX 需要打包近 2MB 字体，且注入 CSS 时字体 URL 在部分站点会被 CSP 挡。改用 Chrome 109+ 原生 MathML，体积为零、永不掉字。
- **先转义再渲染**：Markdown 渲染器先把所有 HTML 转义成文本，再生成受控标签。这样即使截图里的题干包含 prompt 注入（例如让模型输出 `<img onerror=...>`），也只会显示成文字，无法在页面里执行。
- **密钥不出后台**：页面的内容脚本拿不到 API Key，只能通过端口请求后台代发；设置页读取时也只返回 `hasKey` 布尔值给内容脚本。

请求格式就是标准的 OpenAI `chat/completions`，图片走 `image_url` + base64：

```json
{
  "model": "qwen-vl-max-latest",
  "stream": true,
  "messages": [
    { "role": "system", "content": "……" },
    { "role": "user", "content": [
      { "type": "image_url", "image_url": { "url": "data:image/jpeg;base64,..." } },
      { "type": "text", "text": "请解答图片中的题目。" }
    ]}
  ]
}
```

## 六、常见问题

**截图失败 / 没有反应**
Chrome 内部页面（`chrome://`、扩展商店、PDF 内置阅读器）不允许扩展注入脚本，换到普通网页再用。图标出现红色 `!` 就是注入被拒。

**HTTP 401 / 403**
Key 无效或没有该模型权限。注意部分平台的 Key 区分「项目」，要选对应项目的 Key。

**HTTP 404**
Base URL 或模型名不对。火山方舟必须填**推理接入点 ID**（`ep-` 开头），不能直接填模型名。

**提示没有返回内容**
模型不支持图片输入，或触发了内容过滤。换成表格里带「视觉 / 多模态」的模型（qwen-vl、glm-4v、gpt-4o、deepseek-flash 等）。

**公式显示成原始 `$...$`**
确认 Chrome 版本 ≥ 109（MathML Core）。老版本会降级为纯文本。

**快捷键冲突**
扩展注册了三个快捷键：`Alt+X`（截图）、`Alt+S`（备用截图）、`Alt+V`（隐藏面板）。全部是两键组合，不需要三键。其中任一被别的扩展或网页占用时，到 `chrome://extensions/shortcuts` 改成别的组合即可；也可以直接用工具栏图标或面板里的取景框按钮。

**追问越多越贵**
追问会把题目图片一起重发，保证模型始终看得到原题。想省钱可以在追问时只发文字（当前版本固定带图）。

## 七、开发与自测

```bash
node --check background.js          # 语法检查（其余文件同理）
node dev/test-md.js                 # 渲染 Markdown + 公式，产出 dev/preview-render.html
node dev/e2e-ui2.js                 # 无头 Chrome：框选→截图裁剪→流式渲染→追问→Alt+X / Alt+V 快捷键
DARK=1 node dev/e2e-ui2.js          # 同上，强制暗色模式，检查配色
node dev/e2e-ui3.js                 # 划词气泡、历史抽屉、历史详情
node dev/e2e-stealth.js             # 隐身补丁：页面侧 / 原生探针双列对比，逐条断言
node dev/e2e-install.js             # 真装机：Edge 加载测试副本，验证 registerContentScripts 与切后台后的效果
python scripts/make_icons.py        # 重新生成图标
```

`dev/mock-harness.html` 用一套模拟的 `chrome.runtime` 在普通页面里跑通全部交互逻辑，方便改 UI 时快速验证，不需要反复装扩展。

## 八、隐私与合规

- API Key、历史记录都只写在 `chrome.storage.local`，不上传任何第三方服务器；请求只发往你自己配置的模型接口。
- 页面内容只在点击截图 / 划词时读取，扩展没有常驻的内容脚本，也没有后台采集。
- 隐身模式是**可选**的常驻补丁，需要用户显式授权「所有网站」。它只改写页面侧的检测 API（事件、可见性、观察器、命中测试），不读取页面内容、不发任何请求；关掉开关会立刻 `unregister` 所有注入。
- 本工具面向**日常学习、作业自查、错题复盘**。考试、随堂测、竞赛等场景请遵守学校与平台的规定，因使用方式不当产生的后果由使用者自负。
