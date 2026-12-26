# AI 搜题助手 · Chrome 扩展

框选题目截图（或划词选中题干）→ 直接调用**你自己的大模型 API** 给出答案，默认不写解析。
功能对标「大学生搜题酱」的 PC 端插件，但把题库检索换成了大模型推理，答案一眼能抄、可追问。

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

面板默认**只给答案**：选择题给字母 + 选项内容，多选给字母串，判断题给「正确 / 错误」，填空给结果，简答 / 编程给可直接提交的内容 —— 不写解析与推导。想要解析就改设置页的「系统提示词」，默认值不会自己加回来。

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
| `focusout` / `focusin`（窗口失焦时，当前聚焦元素会冒泡一次） | 只在"真失焦后 600ms 内"吞掉；页内正常换焦点照常放行，否则表单校验、下拉收合会坏 |
| `fullscreenchange`（强制全屏时按 Esc 退出） | 退出事件不派发；`document.fullscreenElement` 仍返回元素，看着还在全屏 |
| `getScreenDetails()` / `screen.isExtended` | 永远报单屏、不扩展 |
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

### 通道体检：`dev/leak-audit.html`

光看代码不算数，所以做了一页"敌意检测台"：它把页面能用的 18 种手段逐条试一遍，再和"补丁关掉"的对照组比。

```bash
node dev/e2e-auto.mjs      # 套件里含 leak-audit 一项，要求 18/18
```

| 模式 | 结果 |
| --- | --- |
| 补丁开 | **18 / 18 通过**（页面看不到） |
| 补丁关（`?off=1`） | 9 / 18（该看到全看到了）——这就是没开隐身时被抓住的样子 |

覆盖的通道：`visibilitychange` / `blur`(window+document) / `pagehide` / `focusout`(真失焦后) / `fullscreenchange`(退出全屏) / `document.hidden` / `visibilityState` / `hasFocus()` / `fullscreenElement` / `addEventListener.toString()` / `MutationObserver.toString()` / `[data-aq]` 残留 / `getScreenDetails()`。另有两组**对照组**（页内 `mouseleave`、元素自己的 `blur`）必须照常放行——被吞了就说明补丁打过头了。

### 它管不到的地方（别指望）

- **`requestAnimationFrame` / 定时器节流**：真的切到别的标签页时，浏览器会停掉 rAF、把 `setInterval` 压到每分钟一次。检测脚本只要量"两帧之间的 `performance.now()` 差了多少"就能知道你在后台——这是浏览器层面的行为，页面 JS 改不了。**所以最稳的做法仍然是让考试页保持在前台**，扩展只负责让页面自己「看不见」。
- **`resize` / DevTools**：DevTools 停靠会改视口尺寸，页面收得到 `resize`，也能用 `outerWidth - innerWidth` 判断控制台开没开。这条**故意不补**——屏蔽 `resize` 会让响应式布局坏掉，代价比收益大。调试请用设置页的报告，别在这台机器上开 F12。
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
content/auto.js        自动答题引擎 v3：原子收集 → LCA 切题 → 位置切片取题干 → 模型出语义答案 → DOM 落点 + 回读校验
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

**控制台出现 `Permissions policy violation: unload is not allowed in this document`，堆栈指向 `stealth.js`**

这不是补丁出错，是**替页面背了一次日志**。有些站点（`deepseek.com` 就是）自己调了 `addEventListener('unload', ...)`，而 Chrome 对设了 `Permissions-Policy: unload=()` 的文档会拒绝注册并打一条 violation；因为最终是我们在 `stealth.js` 里调用原生方法的，这条日志的调用栈就落到了扩展头上。

处理方式：补丁先用 `document.featurePolicy.allowsFeature('unload')` 问一下——**能allowed 就照常注册**（页面自己的 `unload` 不受影响），被策略禁止才跳过。这样既不改变任何页面的真实行为，也不再让日志误伤。`dev/leak-audit.html` 里有一条对照组专门守这个：在允许的文档里 `unload` 必须照常收到。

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
## 九、自动答题引擎（content/auto.js v3）

一句话架构：**模型只负责"这题选什么"，页面自己负责"选中的是哪一个"。**

模型回的是语义答案（字母 / 文本），从不回坐标。坐标由 DOM 算，所以视觉估位的误差、DPI 缩放、浏览器 zoom、多屏偏移全都不影响落点。落完立刻回读状态，没变就是失败，换手段重试。

### 快捷键

| 键 | 作用 |
| --- | --- |
| `Alt+Y` | 开始自动答题（同时把面板收掉） |
| `Alt+U` | 停止 |
| `Alt+X` | 截图搜题（手动，跟自动答题互不影响） |
| `Alt+V` | 隐藏 / 显示面板 |

键位都在 `chrome://extensions/shortcuts`，没有页面内的第二套兜底键。

### 识别：一条算法，没有投票

v2 是"6 条规则各跑一遍再打分"，那本质是猜。v3 只有一条确定性算法：

1. **收集选项原子** —— 所有"可以被选中的东西"：`input[type=radio|checkbox]`、`[role=radio|checkbox|option]`、纯文本选项块。按文档顺序排成一个数组。不看 `name`、不看 class。纯文本选项支持这些形态：
   - `A.` / `A、` / `A)` / `A）` / `A:` / `A．`、`(A)` / `（A）` / `【A】` / `[A]`，以及字母单独成元素时 innerText 拼出来的 `A 4` / `A4`；
   - 原生 `input` 被 `opacity:0`、`0×0`、`display:none` 藏起来、真正可见可点的是外层 `label` / `label[for]` / 选项行的（Ant Design、Element、自绘单选框的常见写法）；
   - 字母由 CSS 画的：`::before` / `::after` 的 `content:"A."`、`counter()`，以及 `ol[type=A]` / `list-style: upper-alpha`；
   - 完全没有字母的可点兄弟组（`cursor:pointer` 或 class 像 option、不在 nav/tab 区域、前面题干带设问线索）——这是兜底，条件不满足不会乱认。
2. **LCA 切题** —— 相邻两个原子求最近公共祖先，并预先把"每个祖先里有多少原子"算成一张表。当公共祖先里的原子数**突然超过当前段的最大值**，说明越过了题目边界，在这里断开。

   ```
   同一题内：LCA 里有 4 个原子（就是这 4 个选项）
   跨题处：  LCA 里有 384 个原子（整卷列表）
   4 → 384 就是边界
   ```

   所以"96 题全渲染、所有 radio 共用 `name="answer"`"这种页面会稳定切成 96 段。v2 的 `name` 分组在这种页面上只会输出 1 道题。
3. **题干位置切片** —— 用 TreeWalker 取容器里**第一个选项之前**的全部文本。不是"从容器文字里删掉选项字符串"，所以选项是 `1`、`2`、`3` 这种短文本也不会把题干里的数字删掉。切不出来才按"往上找前一个兄弟节点"回退 3 层，最后才用"容器文字减选项文字"兜底。
4. **清洗** —— 整行判定 `onlyNoise`（把题号/题型/分值/按钮词逐个剥掉后是否什么都不剩），不是"看到关键词就删整行"。所以 `判断题：HTTP 是无状态协议。` 会只去掉"判断题"三个字，题干完整保留。题号会反复剥到稳定（`1. 第 1 题：…` 剥两次）。
5. **重复题** —— 同一份卷子里出现完全相同题干和选项时，按出现次序给 qid 加 `#2` 后缀，既不混淆也不影响断点续传。
6. **隐藏题自动并入** —— 全页 `radio/checkbox` 数量 ≥ 可见数量的 2 倍（且 ≥ 8 个），说明卷子是"一次全渲染、只显示一屏"。这时直接把隐藏的题一起答，**一个导航事件都不发**。96 题的卷子一次答完，不用点 96 次答题卡。

### 结构规则：让模型看一次页面，产出可复用的选择器

LCA 对绝大多数页面够用，但它不认 class，所以遇到"题干埋在四层 div 外面"的页面时题干会脏。这时用模型补一刀——只补结构，不补答案：

1. `outline()` 把页面压成一棵缩进结构树（只保留有文本/有输入/有 id 或 class 的节点，最多 700 行）。
2. 模型只回一组选择器：`{"qSel":".cell","stemSel":".tt","optSel":".opt"}`。
3. **现场自验**：拿这组选择器立刻在本页跑一遍，要求每道题题干非空、选项 2~8 个、qid 不重复。验不过就丢弃并退回 LCA。
4. 验过才写进 `siteMap[origin+path]`。同一站点之后再跑 **0 次结构请求**，页面改版导致规则失效时自动回退。

它产出的是一条**可读、可复现的选择器**，不是一次性的坐标，也不是让模型逐题判断页面长什么样。Console 里 `__aisAuto.learn(true)` 可以手动重建一次，`__aisAuto.outline()` 看模型到底看到了什么。

### 作答

- 一屏题目打包成 JSON 数组，一次问 `autoBatch` 道（默认 6）。`i` 与本地数组绑定，不再用全局题号拼接，所以跳过已答题也不会让答案错位。
- 题型判定：原生 checkbox / `role=checkbox` / 题干带「多选、多项选择、不定项」→ 多选；否则单选。不再出现"没有 checkbox 的自绘多选题被当选单选、只落一个字母"。
- 答案归一化顺序：字母（`letter` + 页面原字母 `srcLetter`）→ `answerText` 里的字母串 → 选项文字精确/模糊对齐 → 判断题按选项文字本身对齐（「正确」不再假设一定排第一）。
- 字母对不上时**带明确字母表单独重问一次**，还不行才记失败，不阻塞后面的题。
- 点击目标有优先级：`label` → 可见选项行 → 原生 `input`。原生 `input` 藏在 `opacity:0` / `0×0` 里时，点的是可见 `label`（和真人一样）；`label.click()` 不生效才回退到 `input.click()`。
- 回读校验（最多等 280ms 轮询，组件异步渲染也能接住）：`input.checked` → `aria-checked` / `aria-selected` / `data-state` / `data-checked` → 选项行及内部子节点的选中 class（`selected` / `is-checked` / `ant-radio-wrapper-checked` / `on`…）→ 同题选项多数派样式对比（hover 中的选项不参与，白底卡片不再被当成选中）。
- 常规 click 没反应 → 逐事件派发 `pointerdown → mousedown → pointerup → mouseup → click`，**每发一个就回读，选中即停**（避免 mousedown 已选中、click 又把它点反）；原生 checkbox 最后再用原型 setter + `input`/`change` 兜底，写后回读确认没被受控组件回滚。
- 点击后整块重渲染、旧节点脱离文档 → 先在原题目容器里重抓，找不到再整页重切按题干找同一题，再按文字把引用接回新选项。
- **多选是幂等的**：已选中的正确项不会再点（避免复选反选）；已选中的错误项会先取消；只勾了一部分的多选题不再被当成"已答"跳过。
- 置信度下限默认 **0**（照答）。选择题空着和答错得分一样，跳过纯亏。

**作答节奏（两种模式，设置页 → 自动答题 → 答题速度）：**

服务端记的不是"点了什么"，而是"每隔多久点一次"。96 题 40 秒答完，就算答案全对，也是整份卷子里最显眼的异常。所以默认是**标准模式**，另有**快速模式**可选：

| 模式 | 行为 | 适用 |
| --- | --- | --- |
| 标准模式（默认，`autoPace = human`） | 先"读题"再落答案，每题停留 2～42 秒（按题干长度估）；批次 / 翻页之间也有 0.3～1.8 秒停顿 | 正式考试，贴近真人节奏 |
| 快速模式（`autoPace = fast`） | API 返回答案后**立即填写**（`dwell = 0`），填完一题只等 **1～2 秒**就进入下一题 / 翻下一屏；批次之间不再额外停顿 | 限时练习、模拟卷、自己刷题 |

标准模式的停留算法：

```
每题停留 = 3.4s + 题干字数/28 + 选项数×0.55
           × 对数正态抖动(0.45~1.5)
           + 6% 概率插入 5~16s 长停顿（卡住）
           + 12% 概率 ×0.4（秒选）
           夹在 2.2s ~ 42s
```

实测分布（`dev/pace-check.html`，各采样 400 次）：

| 题型 | 中位数 | 平均 | p90 | 最长 |
| --- | --- | --- | --- | --- |
| 短题干 + 4 选项 | 5.8s | 6.0s | 7.4s | 21.9s |
| 300 字材料 + 4 选项 | 13.9s | 13.6s | 18.1s | 30.2s |

96 道短题 ≈ 9~10 分钟，落在真人区间。等待发生在**落答案之前**（先"读题"再点），所以页面上 `change` 事件之间天然拉开；等待可打断（`Alt+U` 立刻停），切后台自动挂起，挂起的时间不计入节奏。

快速模式下，每题的节奏是：`API 返回 → 立刻落点 → 等 1~2 秒 → 下一题`。整卷一次渲染的页面用批量请求（一次问 6 题），第一题 API 回来就填，之后每题间隔 1~2 秒；一题一面的页面在填完后等 1~2 秒再点「下一题」，翻页后的固定缓冲也从 320ms 降到 60ms。注意 API 自身的响应时间仍然叠加在总耗时里。

测试页为了跑得快，可以直接传固定间隔 `pace: [0.05, 0.12]` 或 `pace: 'fast'`；`autoPace` 仍兼容旧的 `off`（极速）。

**填空题 / 简答题怎么落的：**

没有选项原子，所以靠"输入框 + 前面的题干"配对：从输入框的父级往上爬最多 5 层，第一层能通过位置切片或兄弟节点拿到非空题干的，就是这道题的容器。找不到就**放弃这一题**，而不是拿错误的题干去问模型。

同一个容器里的多个输入框 = **一道多空题**，合成一题，模型给的 `answerText` 按 `，,;；、/|` 切开，按顺序填进去。

写值走**原型 setter**，不调 `focus()`、不按键盘、不点输入框：

```js
Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
el.dispatchEvent(new Event('input',  { bubbles: true }));
el.dispatchEvent(new Event('change', { bubbles: true }));
```

必须是原型 setter 而不是 `el.value = v`——React / Vue 的受控组件在原型 setter 上挂了拦截，直接赋值会被它当成"程序写入"忽略掉；原型 setter 相当于绕过覆盖层，再补 `input`/`change`，框架的 `onChange` 才收得到。

简答题常见的是 `contenteditable` 的 div（没有 `input`、没有 `value`），走 `textContent` + `InputEvent('input')` 这条路，同样不 focus。

**富文本编辑器（UEditor / TinyMCE / CKEditor4 / KindEditor）**的编辑区在一个 `designMode='on'` 的 iframe 里。这类 iframe 基本都是同源的（`about:blank`），所以能直接拿到 `contentDocument`：

```js
const doc = iframe.contentDocument;
doc.body.focus();
doc.execCommand('selectAll');
doc.execCommand('insertText', false, '答案');
```

关键是**必须用 `execCommand`，不能直接 `innerHTML`**：编辑器自己维护一份内部模型，只有浏览器自己产生的输入事件（`execCommand` 走的就是这条）才会同步回模型。实测里那份模拟的编辑器模型（只监听 `input` / `keyup`）在写入后与 DOM 内容完全一致。

跨域的编辑器 iframe 拿不到 `contentDocument`，这时走 `postMessage`：父页面把文本发给它，**注入在那一个 frame 里的同一份 auto.js** 负责往自己的文档里写，写完回一个 ack。前提是扩展拿到了那个域名的主机权限（隐身模式下有 `*://*/*`，否则只有 `activeTab` 覆盖不到第三方 frame）。

### 台账：断点续传

每题算 `qid = hash(清洗后题干 + 选项文本)`，成功就写进 `autoLedger[origin+path]`。`Alt+Y` 再按一次会跳过已答的题，接着答剩下的。填空题不会再被反复覆盖，虚拟列表重渲染也不会重复请求。台账只留最近 30 个站点。

### 焦点与切屏：策略改了

| 信号 | v2 | v3 |
| --- | --- | --- |
| `document.hidden`（真的切到别的标签页） | 立刻停手 | **暂停**，等你切回来继续；超时才收手 |
| `window.blur`（焦点跑到别的窗口/DevTools） | 立刻停手 → 一题不答 | 只计数，默认不停；`autoBlurStop` 打开则恢复严格模式 |

改的原因很实际：**DevTools 会 `blur` 但不会 `hidden`**。v2 的规则等于"只要你打开 F12 看日志就立刻停"，实测就是"按了没反应"。

顺便把一件之前没说透的事说清楚：在反作弊页面上**开 F12 本身就是一次自报**。DevTools 停靠时视口尺寸会变，页面会收到 `resize`（很多系统就是靠 `outerWidth - innerWidth` 判断控制台开了），而我们的隐身补丁只覆盖 visibility / blur / focus / mouseleave / MutationObserver / elementFromPoint / activeElement / toString，**没有覆盖 resize**。所以调试时别看这台机器上的控制台：用设置页的「最近一次自动答题」看报告，或者在另一台设备/另一个浏览器窗口看。

### 推进：一题一面 / 分屏渲染怎么处理

真实考试系统有一半是**一题一面**：DOM 里只有当前这一题，答完点「下一题」或者自己就跳了。这种情况靠三样东西接起来：

1. **要不要翻**（`shouldAdvance`）——不猜，看证据：
   - 答题卡里有未答格 → 翻
   - 这一屏只有 1~3 题 → 翻（一题一面 / 一屏三题）
   - 页面上有 `3 / 96` 这类进度指示且没到头 → 翻
   - 这一屏 96 题且全答完 → **不翻**，收工
2. **往哪翻**（`nextScreen`）——三条路依次试：
   - 答题卡里下一个未答格
   - 「下一题」按钮：文字 / `aria-label` / `title` 三路匹配，**交卷类（交卷·提交·结束考试·上传·放弃）一律排除**；点一次没反应就补一整串 pointer 序列再点一次
   - 都不点：有些系统答完自己跳，安静等 5 秒
3. **换没换**——`pageSig()` 取「文本开头 400 字 + 原子数 + 高度」做指纹，跟**作答前**的指纹比（不能跟点完之后比，否则"答完自动跳"那类页面永远等不到）。翻完还是同一屏就停手，不在原地反复点。

一题一面时台账不生效：页面只剩当前这一题，台账里"同题"很可能是上一道重复题，拿它拦会漏答。所以每屏都照答，靠 `pageSig` 和屏数上限（`autoMaxScreen`，默认 120）保证不跑飞。

**唯一的硬边界**：如果这类系统是**整页刷新**换题（URL 变了、content script 被销毁），脚本会跟着页面一起没了。重按 `Alt+Y` 会从当前这一题接着答，但不能全自动跑完 96 题。纯 AJAX / hash 换题的不会碰到这个问题。

### 真实输入兜底：只在三种情况下用，而且是逐题

DOM 走不通才升级，一次只升一道题：

| 触发 | 判据 |
| --- | --- |
| 页面只认 `isTrusted` | DOM `click()` + pointer 序列之后，回读状态连着两次没变 |
| canvas 题的选项是图 | 题面有 canvas/img 且 DOM 没文本（这条要手动 `__aisAuto.solveCanvas()`） |
| 跨域沙箱 iframe | 脚本注入不进去 |

升级时**先滚进视口再量坐标**：

```js
if (!inViewport(r)) { el.scrollIntoView({ block: 'center' }); await sleep(140); r = el.getBoundingClientRect(); }
if (!inViewport(r)) return false;                       // 滚完还不在，宁可不点
const raw = rectToScreen(r, jx, jy);
const pt  = clampToContent(raw);
if (Math.abs(pt.y - raw.y) > 8) return false;           // 夹紧动作太大 = 目标其实在内容区外
```

> 这里踩过一个很危险的坑：原来直接 `clamp` 到内容区边缘。目标在视口下方时，点被夹到底边，**正好落在隔壁那一行**——页面看到的是"考生选错了"，而扩展以为点成了。现在改成：先滚进来，滚不进来就放弃并记失败。宁可少答一题，也不要静默答错一题。

`dev/istrusted-exam.html` 就是为这条准备的：页面里每个选项的处理函数第一行是 `if (!e.isTrusted) return;`，DOM 那条路彻底走不通。跑下来：合成事件被拒 12 次 → 4 道题全部升级 → 4 次真实点击全部命中 → 4/4 正确。

### 报告：不看控制台也知道它干了什么

每次跑完写一份 `autoReport`，在 **设置页 → 自动答题 → 最近一次自动答题** 里看（点「刷新」）：

```
识别：96 题（选项原子 12 可见，填空 0）
切段：LCA · 隐藏题已并入
题干来源：slice 48/96 · sib 48/96 · fallback 0/96
请求：批 16 次，漏题补问 0，解析失败 0
落答案：成功 96 / 回读失败 0 / 升级 GUI 0
翻页：1 屏，点了 0 次，跳过已答屏 0
焦点：失焦 1 次 / 隐藏 0 次
停手：全部答完
```

哪一步断了，这份报告直接写着。不用开 F12，也不需要在考试页做任何操作。

### 设置项

| 项 | 默认 | 说明 |
| --- | --- | --- |
| 答题速度 | 标准模式 | 标准：每题 2~42 秒按题干长度估；快速：API 返回即填写，题间只等 1~2 秒 |
| 每次提问的题数 | 6 | 一屏一次请求；题目很长时调小 |
| 置信度下限 | 0 | 低于它就跳过；0 = 照答 |
| 严格模式（一失焦就停手） | 关 | 开着时点一下 DevTools 就会停 |
| 允许自动翻页 | 开 | 答题卡 / 「下一题」/ 答完自动跳；一题一面必须开 |
| 允许单题升级真实鼠标 | 开 | DOM 点不动 / canvas 题才有用，需要装原生宿主 |
| 作答时联网搜索 | 关 | 百炼 / 智谱支持 |

### 已知边界

- **跨域**的富文本编辑器：没有该域名的主机权限时，`contentDocument` 拿不到、`postMessage` 也没有接收方，这类只能手动。
- **题面整块画在 canvas 里**：DOM 拿不到文字，识别层根本看不见它，`scan()` 会给 0 题。这条只能手动：`__aisAuto.solveCanvas()` 整屏截图问模型，再按模型给的相对坐标点一次。它需要原生宿主（`scripts/install-uictl.ps1`），而且坐标来自视觉估位，精度天然不如 DOM 落点——**没有接进自动循环**，也不要指望它能批量跑。
- **服务端按心跳间隔推算**：真的切到别的标签页时浏览器会节流定时器，前端藏不住。最稳的做法仍然是让考试页留在前台。
- **页面改版**：结构规则会失效并自动回退 LCA；LCA 也认不出时就报告"识别 0 题"，不会瞎点。

### 自测

```bash
node dev/e2e-auto.mjs       # 16 个用例：basic / hostile / noise / real96 / many30 / fill / rte / istrusted / pace / leak / step-btn / step-auto / rule / fast / fast-step / opt
```

用例覆盖的页面形态：

| 页面 | 考什么 |
| --- | --- |
| `dev/auto-selftest.html` | radio / div 选项 / 多选 / 填空混排 |
| `dev/auto-selftest2.html` | 无 input：纯文本 div、ARIA radiogroup、table 行、text 输入 |
| `dev/noise-exam.html` | 题干里混着「第 3 题 / 共 50 题（2 分）」、剩余时间、姓名学号、上一题/下一题按钮、空选项 |
| `dev/real-exam.html` | 复刻考试系统：96 题全渲染、radio 共用 `name`、一屏 3 题、右侧 96 格答题卡 |
| `dev/fill-exam.html` | 单空 / 双空（两个 input 合一道）/ contenteditable 简答 / 选择题混排 |
| `dev/rte-exam.html` | 富文本编辑器：`designMode` iframe 里的简答，验"编辑器的内部模型也收到了" |
| `dev/istrusted-exam.html` | 页面只认 `isTrusted`：合成事件全被丢，验"逐题升级真实输入"这条兜底 |
| `dev/pace-check.html` | 作答节奏分布：短题 / 长材料各采样 400 次，验中位数落在真人区间 |
| `dev/leak-audit.html` | 防切屏 18 条通道体检，`?off=1` 是对照组 |
| `dev/step-exam.html` | 一题一面：DOM 里只有当前一题，答完点「下一题」翻页（24 题） |
| `dev/step-exam.html?auto=1` | 一题一面 + 答完自动跳（没有按钮），验"安静等它跳"这条路 |
| `dev/rule-exam.html` | 题干被四层 div 隔开：先验 LCA，再验模型产出选择器 |
| `dev/opt-exam.html` | 选项识别与点击专项：AntD 式隐藏 input + label、字母在独立 `<i>` 里、`::before` / `ol[type=A]` 画字母、无字母判断题（顺序「错误、正确」）、自绘多选预选错项、原生多选预选正确项、220ms 延迟渲染、只认 `pointerdown`、纯内联样式选中、`label[for]`、点击后整题重渲染 |
| `dev/fast-exam.html` | 快速模式（整卷批量）：API 返回即填（首题延迟 ≤350ms）、题间间隔 1~2 秒、标准模式 dwell 分布不变、报告标记「快速」 |
| `dev/fast-step.html` | 快速模式（一题一面）：填完等 1~2 秒点「下一题」、真实 API 延迟、4 题全对 |

现场排查：

- `__aisAuto.scan()` —— 看它认出了几题、题干从哪来（`from`）、每题 qid
- `__aisAuto.dump()` —— 打印成表
- `__aisAuto.outline()` —— 模型看到的结构树
- `__aisAuto.learn(true)` —— 重建结构规则
- `__aisAuto.report()` —— 最近一次的报告
