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
## 九、自动答题引擎（content/auto.js）

把「截屏 → 读答案 → 自己点」的循环整段自动化。**考试过程中零交互**：不弹窗、不打断、不需要人提供任何信息。

### 快捷键（只有四个，全部两键）

| 键 | 作用 |
| --- | --- |
| `Alt+X` | 框选题目并解答（截图搜题） |
| `Alt+V` | 隐藏 / 显示面板 |
| `Alt+Y` | 开始自动答题（运行后自动收起面板） |
| `Alt+U` | 停止自动答题 |

全部注册在 `manifest.json` 的 `commands` 里，可在 `chrome://extensions/shortcuts` 直接改键。
页面内不再抢任何按键，也没有第二套兜底键——同一功能只有一条路径。

自动答题只保留「开始 / 停止」两个动作；预览识别结果仍在 API 里（`__aisAuto.preview()`），但不占快捷键。

### 识别：五条规则同时跑，不是一个选择器赌命

| 规则 | 覆盖的页面形态 |
| --- | --- |
| `inputs` | 标准 `input[type=radio/checkbox]`，按 `name` 分组 |
| `cards` | **整卷所有选项共用一个 `name`** 时，按 DOM 层级切题（向上找"这层已有≥2 个选项、再上一层就混进别的题"的容器） |
| `container` | `div/li` 型选项（`class` 含 option/choice/answer-item…） |
| `aria` | 框架组件：`role=radio` / `role=radiogroup` + `aria-checked` |
| `textRows` | 零 DOM 特征：兄弟节点文本以 `A.` `B、` `C)` 开头 |
| `rows` | `table` 布局，一行一个选项 |

> `cards` 是给「96 题一次渲染、所有 `input` 都叫 `name="answer"`」这类考试页准备的。没有它，`inputs` 会把整卷当成一道题 —— 表现就是日志里「识别到 1 道题」。

每条规则产出候选题目后打分（选项数、选项文本完整度、题干长度、题干里是否混进了选项文字），然后**按容器去重合并**——同一道题只留分数最高的那个版本，父容器和子容器不会重复作答。所以任何一个站点只要能被其中任意两条规则命中，就能拼出完整试卷。

### 清洗：页面上的无用部分直接删掉，不进 prompt

考试页的题干容器里通常混着一堆和题目无关的东西，进了 prompt 就会把模型带偏。识别之后先过一遍清洗层：

- **行级删噪声**：`第 3 题 / 共 50 题`、`（2 分）`、`剩余时间 58:12`、`上一题 / 下一题 / 答题卡 / 交卷 / 标记`、`姓名 / 学号 / 座位号` 水印、`已保存 / 自动保存`、`加载中`。
- **题干**：去掉行首题号（`1.` `(1)` `第1题`）、行内统计与分值，压缩空白，超长截断到 1200 字。
- **选项**：去掉页面自带的 `A.` 前缀、尾部 `（2分）`、空括号、纯符号、空选项、重复项、超长项；删完按位置重排成 A/B/C，原字母记在 `srcLetter`，模型回原字母也能对上。
- **整题丢弃**：选项不足两个、题干与选项完全相同、宿主文字太短这类识别残渣直接跳过，绝不瞎点。

### 作答：一次问一屏，只回答案 JSON

原来每题一问、还带解析，既慢又容易解析不出选项字母。现在：

1. 把这一屏的题干 + 选项打包成 JSON 数组（`i` 是题号），一次请求问 `autoBatch` 道题（默认 6，设置页可调）。
2. 后台用**自动答题专用系统提示词**：只准回 `{"answers":[{"i":1,"answer":["B"],"answerText":"","confidence":0.9}]}`，不要解析、不要 Markdown；温度压到 0.3 以内。
3. 答案落点：字母优先（同时认 `letter` 和 `srcLetter`）→ 选项文字模糊对齐 → 判断题的「正确/错误」→ 填空写 `answerText`。
4. 批量里漏掉的题单独补问一次，再失败就跳过记日志，不阻塞整卷。
5. 日志只留题号、成功与否、答案字母/文本，不存解析全文。

### 切屏：全程一次都不许丢焦点

这条是硬约束，不是"尽量"。自动答题开跑前和运行中各有三道闸：

| 闸 | 做什么 | 不过会怎样 |
| --- | --- | --- |
| 前台检查 | 用隔离世界的真实 `document.hidden` 判断标签页在不在前台 | 直接不开跑，报"先切回考试页" |
| 补丁体检 | 后台逐个 frame 在 MAIN world 探 `Symbol.for('aq.stealth.v1')`，没打的就地补一针 | 补丁没到位就拒绝开跑；晚补的记录在日志里 |
| 真实焦点监听 | 隔离世界的 `blur` / `visibilitychange` 不被 MAIN world 补丁影响，收到就是真事件 | 任何一次失焦 / 隐藏**立刻停手**，绝不在后台继续答 |

再加两条执行层的约束：

- **坐标夹紧**（只用于视觉兜底/截图通道）：任何物理坐标都夹进浏览器内容区。点到窗口外会让浏览器失焦，页面当场记一次切屏 —— 宁可点偏，也不许出界。
- **零弹窗**：答题全程不调用 `confirm/alert/prompt`、不开新标签、不开设置页、不抢焦点；面板用 `hidden` 收起（不 `blur()`、不切窗口），20 秒后整棵宿主从 DOM 卸掉。

答完在控制台打印一行硬指标：`切屏统计（扩展侧真实监听）：失焦 0 次 / 隐藏 0 次`，同时写进 `autoLog.focus`，随时可回查。

**焦点在 DevTools 上时不要指望能答**：点一下 Console 就是一次真实失焦，页面自己的监听器已经记了一笔，我们只能如实计数并立刻停手。正确姿势是关掉 F12（或在另一个窗口看日志）、鼠标点回考试页、再按 `Alt+Y`。

> 仍然管不到的两件事：用户自己 Alt+Tab 走开（前端只能如实计数并停手），以及服务端按心跳间隔推算（见第四节）。

### 执行：只在 DOM 里落答案，完全不碰鼠标

自动答题不走系统级输入：不移动光标、不点击桌面、不抢焦点、不聚焦输入框。

| 题型 | 做法 | 页面收到的事件 |
| --- | --- | --- |
| 单选 `radio` | `input.click()` 一次（幂等，再点还是选中自己） | 1 个 click + 原生 input/change |
| 多选 `checkbox` | 先用原型 setter 写 `checked` + `input`/`change`；被受控组件回滚时补一次 click 并校正 | 通常 0 个 click，只有 input/change |
| `div` / `li` 型选项 | `el.click()` 一次；组件不响应才补 pointerdown 序列 | 1 个 click |
| 填空 | 直接写 value + `input`/`change`，不调 `focus()` | input/change |

- 不派发 `pointerover / mouseover / pointerdown / mousedown / pointerup / mouseup` —— 这套合成指针序列是最容易被抓的指纹。
- 不移动真实光标，所以也不会产生 `mouseenter / mouseleave`，更不会把鼠标从用户手里抢走。
- 每题写完都回读状态（`checked` / `aria-checked` / class 里出现 selected·checked / 计算样式背景变化），没变才算成功。

失败只记日志，不中断后面的题。整卷结果写进 `chrome.storage.local` 的 `autoLog`，考完可查哪几题没答上。

### 为什么不再用真实鼠标

旧版默认走 SendInput（`isTrusted=true`），代价是要注册原生宿主、起一个后台进程、答题时在屏幕上拖光标，还得处理 DPI 缩放校准。现在 DOM 写入已经覆盖 radio / checkbox / aria 组件 / 纯文本选项，真实鼠标只在"题面画在 canvas 里、DOM 拿不到文字"的视觉兜底（`runVisual`）里才用得到，日常自动答题不需要。

`scripts\install-uictl.ps1` 仍然保留：只有要跑视觉兜底（canvas 题）时才需要注册。

### 自动化的痕迹面（与隐身模式配套）

| 检测手段 | 现在 |
| --- | --- |
| 事件 isTrusted | 只剩 click / input / change 三种合成事件；radio 与 div 选项各 1 个 click，checkbox 静默写入 |
| 指针序列 | 一个都不派发 |
| 鼠标轨迹 / 位置 | 完全不动真实光标，页面与系统都看不到位移 |
| 进程 / 控制台闪窗 | 自动答题不再调用原生宿主，没有额外进程 |
| DOM 痕迹 | 不插入任何节点；预览默认只改光标且不启用 |
| 答题节奏 | 仍按题干长度给对数正态思考时长，避免整卷瞬答 |

### 自测

```bash
python dev/auto-selftest.py     # basic 5/5、hostile 4/4、noise 4/4（题号/分值/水印/空选项四种噪声）
python dev/e2e-many.py          # 整卷 30 题共用 name="answer"：必须识别成 30 题、题干干净
python dev/e2e-trace.py         # 事件面：全程没有 pointer/mouse/key 序列，只剩 click + input/change
python dev/e2e-focus.py         # 切屏保险：真实事件能数到、补丁装上后页面侧 0 次
node   dev/test-background.mjs  # 自动答题 prompt 分流 / 联网搜索参数映射 / 默认值
node   dev/e2e-ensure.js        # 真装机(Edge)：页面先加载、隐身后开 → ensure 就地补丁，并暴露 late patch 的边界
```

**现场排查**：日志说「识别到 1 道题」但页面明明有一整卷，就在 Console 跑 `__aisAuto.dump()` ——
它会打印 6 条规则各自的得分与题数，`cards` 的分数应接近题数 ×10；哪条规则赢了、识别出几个容器，一眼能看出来。

`dev/auto-selftest2.html` 是刻意做的对抗页：没有 `input`、选项是纯文本 div、一道题在 `table` 里、填空题没有 class，用来验证规则合并是否真的扛住了。`dev/noise-exam.html` 是真实考试页的噪声版：题干里混着「第 3 题 / 共 50 题（2 分）」、剩余时间、姓名学号水印、上一题/下一题/交卷按钮，还有一个空选项，用来验证清洗层。
`dev/ensure-test.html` + `dev/e2e-ensure.js` 用测试副本（临时补 `*://*/*` 权限和一个 postMessage 桥）在 Edge 里跑真扩展，验证 `AI_SOUTI_STEALTH_ENSURE` 的晚补分支。
`dev/trace-exam.html` + `dev/e2e-trace.py` 统计页面实际收到的每一个事件：断言全程没有 `pointerdown` / `mousedown` / `pointerup` / `mouseup` / `mouseover` / `keydown`，只剩 click 与 input/change。