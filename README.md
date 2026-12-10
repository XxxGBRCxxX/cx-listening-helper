# 学习通听力助手（Edge / Chrome 扩展）· v1.10.0

嗅探当前考试页的听力音频 → 语音转文字 → 交给 AI 逐题出答案 → 面板里点一下即可应用到页面（或「全部应用」）。
还能**逐条看每段听力的原文、翻成中文、把页面上的播放器直接换成文字**。

针对 `mooc1.chaoxing.com/exam-ans/exam/test/...` 这类听力考试页调试。

---

## 变更记录

### v1.10.0 —— 默认挂悬浮球

原来打开有听力的页面会直接把整个面板铺出来，挡答题区。现在**默认只挂一颗球**（右下角，可拖动），
点一下展开、点标题栏的 `–` 收回。球上的角标是队列里攒的音频数。

面板里已经有结果或正在跑的时候仍然直接展开 —— 那种情况是用户自己点开的，收成球反而要多点一下。

### 1.9.0 —— ### v1.9.0 —— 没听力就不弹面板 / 先出答案再翻译

**一、没有听力材料的页面，面板一个像素都不画**

原来是「页面一打开就弹出来，跑的时候再跳过没听力的题」—— 用户看到的是一个空面板挂着，
还要自己判断这页有没有东西可做。现在改成：

- 判据只有两处：后台抓到的音频地址（`__CXH_SNIFF.collect()`），或某道题自己挂着音频（`q.audios.length`）
- 一条都不满足 → **不显示**，`if (!c.autoShow) return` 之外再加一道 `watchForListening()`
- 音频是点了播放才请求的，所以第一次没抓到不算定论：轮询 30 次 × 3 秒，期间一出现听力就按配置亮出来
- 已经在跑 / 已有结果的页面不拦（那是用户自己开的，不能突然收走）
- 工具栏弹窗的「显示面板」仍然随时能唤出来（`CXH_SHOW_PANEL` 直发页面，不经过后台）

**二、先做题出答案，再去翻译**

原来 `runJob` 是「答完 → 立刻翻译 → 翻译完才回传」，翻译慢的时候（网页版 DeepSeek 要 30~60 秒）
用户盯着进度条等半天，答案其实早就算好了。

现在拆成两次回传：

1. 答完立刻 `patchState({ result: buildResult(false) })` —— 面板马上能看答案，进度文字是「答案已出：N 题，正在翻译…」
2. 翻译跑完再 `patchState({ result: buildResult(true) })` —— 补上译文，文字变「完成：N 题，答出 M 题，已译 K 段」

两个细节：

- `buildResult(false/true)` 共用一个 `const stamp = Date.now()`，所以面板的「拿到新结果就跳答案页」只跳一次，不会把正在看原文的人抢回去
- 翻译失败只 `setPhase` 报错，**不动已经交出去的那一版结果** —— 答案和原文照常可用

**回归**：`t6.mjs` 13 条钉着（首次回传在 `Ai.translate` 之前、最终版在其后、共用 stamp、无听力不弹、晚到会亮、工具栏可唤出）。

### v1.8.0 —— 收成悬浮球 / 只认带听力的题

**最小化改成悬浮球**：面板头部那颗 `–` 不再只是把内容折叠，而是整个面板收成一颗蓝色圆球
（默认停右下角，可拖到任意位置），点一下原样展开。拖动超过 2px 算移动、不触发展开 ——
免得想挪位置却把面板弹回来。

**只处理带听力文件的题**：一页里常混着阅读题、题型说明，原来会一起送去识别、白花 token。
现在只有抓到音频的题才参与转写与作答，其余跳过，结束时 toast 提示「已跳过 N 道没有听力文件的题」。

### v1.7.3 —— 音频顺序按页面 DOM 走，不再把短文顶到最后

你截图里「原文排在第 5 个、像是顶替了最后一题」是**排序**问题，不是配对问题：

```
抓包列表:  Q27 → Q28 → Q29 → Q30 → passage3     ← 按请求先后
页面顺序:  passage3 → Q27 → Q28 → Q29 → Q30     ← 按 DOM
```

`main.js` 的 `collectAudios()` 返回的是抓包结果，`background.js` 的 `uniq` 又按「先逐题、后整页」拼，
于是短文永远排在末尾。现在两处都改了：

- `collectAudios()` 以 `__CXH_EXTRACT.audioAnchors()` 为主（它用 `comesBefore` 排过序），抓包列表只补
  「DOM 里读不到地址」的那些，补在后面
- `background.js` 拿到 `audioUrls` 后按它的下标给 `uniq` 排序

实测（真实 HTML fixture）：`audioAnchors()` = `["passage3.mp3","Q27.mp3","Q28.mp3","Q29.mp3","Q30.mp3"]`
⇒ 面板「原文」第一条就是`（公共材料，所有题共用）`，后面四题依次排开。

**选项读不到时说明白**：某题 `options` 为空时，答案卡里原来什么都不显示（看着像「这题没选项」），
现在给一条黄底提示「选项没读到（页面结构不认识），这题只能自己对着原文判断」。

### v1.7.2 —— 照真实 HTML 校准：passage 被错当成第 1 题的音频

你贴的考试页 HTML 里，结构是这样的：

```html
<div class="questionLi singleQuesId ans-cc mainhet" data="887761668">
  <div class="splitS-left">
    <h3 class="mark_name colorDeep">5. <span class="colorShallow">(听力题, 16.0 分)</span>
      <div><p><iframe class="ans-insertaudio-module" filename="passage3.mp3" data="80e91f32…"></iframe></p></div>
    </h3>
  </div>
  <div class="splitS-right"><form>
    <div class="reading_answer">                         ← 子题 (1)
      <div class="reader_answer_tit">(1)<span class="read_type">(单选题)</span>
        <p><iframe … filename="Q27.mp3" data="236dbbf6…"></iframe></p>
      </div>
      <div class="stem_answer">                          ← 4 个选项
        <div class="clearfix hoverDiv" onclick="addChoice(this);">
          <span data="D" class="addChoice … num_option fl">A</span>
          <div class="fl answer_p"><p>To do our work well</p></div>
        </div> …
      </div>
    </div>
    … (2)(3)(4) 同构
  </form></div>
</div>
```

**关键发现：passage3.mp3 挂在大题头部 `.mark_name` 里，不在任何 `.stem_answer` 内。**
而配对规则是「上一题锚点 → 本题锚点之间的所有音频」，于是这个 passage 落进了第 1 题的窗口：

```
修前  题1: [passage3.mp3, Q27.mp3]   题2: [Q28] 题3: [Q29] 题4: [Q30]
修后  题1: [Q27.mp3]                 题2: [Q28] 题3: [Q29] 题4: [Q30]
      孤儿: passage3.mp3  →  进 commonTranscript  →  【所有题共用的听力材料】
```

**v1.7.0 那个「公共材料」补丁因此从来没生效过** —— passage 一直被当成某道题的音频，孤儿集为空。
现在 `questions()` 在存在 `.reading_answer` 时只认这个容器内的音频，大题头部的播放器一律排除。

**顺带确认了三件事**（用这份 HTML 做的 fixture 实跑）：

| 项 | 结果 |
|---|---|
| 选项文字 | `To do our work well` —— 没有把 `span.num_option` 里的 `A` 粘进去 |
| 真实选项键 | `realIds = ["D","C","A","B"]` —— 与 `data` 属性一致（页面是乱序选项，选 A 实际提交 D） |
| 题号/题干 | `title=""`、`missing=true` —— 页面上只有 `(1)(单选题)` 和音频，确实没有印刷题干 |

另外核对：左栏写「题量 6」，当前页只加载了第 5 题（`start=4`），这一大题内含 4 个小题，
所以面板显示「题目 4」是对的，不是漏题。

### v1.7.1 —— 原文没问题、作答却为 0：三处「静默失败」全堵上

你那张面板截图里黄条写的是「AI 回了内容但没认出答案格式，它说的是：**「--- 补答（严格格式） ---」**」——
引文里只有一个我自己拼上去的分隔符，这本身就说明**首轮 raw 是空的**，而代码截的是拼接后的尾部。

**① 空回包不再静默返回空串**

`chatCompletions` 原来 `if (typeof c !== 'string') throw`，但 `content: ''` 是字符串，直接通过，
于是 `raw = ''` → `parseAnswers('')` → `{}` → 0 题，全程不报错。现在：

- `content` 为空时**兜到 `reasoning_content`**（思考型模型常把话全写在那边）
- 两者都空才抛错，并且错误里带 `finish_reason`；`length` 会明说「被 max_tokens 截断」

**② max_tokens 1024 → 2048（答题）**

8 题一轮，思考型模型 1024 很容易在「想」的阶段就用完额度，回来 text 是空的。

**③ 黄条引文取首轮 raw，不是拼接后的尾部**

新增 `rawFirst`，`peek` 从它取前 200 字。现在黄条里会直接显示模型第一次到底说了什么
（比如「抱歉，我无法确定」或一段分析），而不是那个分隔符。

**④ 顺手：题号从 0 开始也能对**

`alignAnswers` 原来 `filter((k) => k > 0)` 直接丢掉 `0:A`。若整轮是 `0:A … 7:H`，
每题都会错位一格。现在检测到「有 0 且没有 n」就整体 +1 再对齐。

**验证**：`t10.mjs` 3 条 —— `reasoning_content` 兜底能出答案、全空时抛带 `finish_reason` 的错、
正常 `content` 不受影响；`alignAnswers` 的 0 起编号已实测 `{1:A,2:B,3:C,4:D}`。

### v1.7.0 —— 把「共用短文」带给模型（这才是答 0 题的真因）+ 答案解析放宽

看你的「原文」截图就明白了：

```
Questions 27 to 30 are based on the passage you have just...
【音频 2：audio.mp3（第 1 题）】Twenty-seven, according to the speaker, why should we maintain good health?
【音频 3：audio.mp3（第 2 题）】Twenty-eight. What is the problem with modern medicine?
【音频 4：audio.mp3（第 3 题）】Twenty nine. What does the speaker think about all the books…
【音频 5：audio.mp3（第 4 题）】Thirty. What is the speaker's attitude toward health?
```

**音频 1 没有「（第 N 题）」标签** —— 它就是那段 passage。四个问句本身没有任何上下文，
答案全在 passage 里，而这段 passage 一直没被塞进 prompt。模型手里只有四个问句 + 选项，只能瞎猜。

修法：`runJob` 里算出「不属于任何题的音频」（`pairedUrlSet` 之外的），把它们的转写合成
`commonTranscript`，随 `Ai.answer` 下发；`buildPrompt` 把它放在**所有题目之前**：

```
【所有题共用的听力材料】
Questions 27 to 30 are based on the passage you have just heard. Good health is the most valuable thing…
以上是这几道题共用的短文，下面的每题都要结合它来答。
```

补答那一轮（`strict` 重试）也一起带上，否则重试时又回到没有材料的状态。
面板「原文」里这类音频现在标成 `（公共材料，所有题共用）`，不再是空白标签。

**答案解析放宽**（`parseAnswers`）：原来只有 11 种写法能认，实测这两种真实输出会丢答案 ——

| 模型输出 | 修前 | 修后 |
|---|---|---|
| `1-B 2-B 3-C 4-D` | 只认到 `{1:B}` | 四题全中 |
| `B\nB\nC\nD`（一行一个裸字母） | 只认到 `{1:B}` | `{1:B,2:B,3:C,4:D}` |

具体：全文扫描的编号分隔符加上 `-` `—`；新增「一行一个裸字母」兜底（只在编号类全都没命中时才用）。

`t9.mjs` 14 条把常用形态全钉住：`1:B` / `1. B` / `第1题：B` / `1) B` / `1-B` / `**1:B**` / 全角冒号 /
带前后分析文字 / 带括号解释 / 裸字母 / 顿号 / 多选 `AB` / `?` / 空串。

### v1.6.1 —— 把「问题」真正带进 prompt，并修掉 v1.6.0 自己引入的 TDZ 崩溃

**① v1.6.0 的 TDZ（会直接抛异常，比原 bug 更糟）**

把翻译挪到答题之后时，`const zhByUrl = new Map();` 一起搬到了后面，但组装阶段还留着
`const globalZh = zhByUrl.size ? …`。同一个函数体里，**先引用后声明的 const 会踩暂时性死区**：

```
ReferenceError: Cannot access 'zhByUrl' before initialization
```

整个 `runJob` 在组装阶段就抛了，答案自然一条都出不来。现在 `zhByUrl` 声明提到 `5.3 组装` 开头，
`globalZh` 与每块的 `zh` 改成翻译之后回填（组装阶段填的本来就是空串）。

**② 题干只以语音存在时，模型不知道要先去原文里找问句**

这些题的音频念的就是题干本身（`Q9.mp3` → "Nine, where has Sally been to?"），页面上没有印刷题干。
原来的 prompt 只写「（本题没有印刷题干，问题在录音里）」，模型往往直接盯着选项瞎猜。现在：

- 顶部加一句总则：题干常常只以语音出现在【听力原文】里，**不要只看选项猜，先把它找出来**
- 每块的【题目】改成：「问题以语音形式出现在上面的【听力原文】里。请先在原文中找到那句问句，再据此作答」
- blocks 多带一个 `audioNames`，prompt 里显示 `【音频】Q9.mp3`

实际下发的 prompt（桩掉 fetch 抓下来的真实请求体）：

```
======== 第 1 题 ========
【音频】Q9.mp3
【听力原文】
Nine, where has Sally been to?
（注意：这段原文只有一句问句，材料可能没转全。若信息不足，答案写 ? 并说明缺什么，不要硬猜）
【题目】（本题没有印刷题干：问题以语音形式出现在上面的【听力原文】里。请先在原文中找到那句问句，再据此作答）
【选项】
A. A block of small flats from a river
B. A large house near the sea
```

**③ 只转出一句问句时不再装作有材料**

原文短于 40 字又带问号，就在那块后面加一行「材料可能没转全，信息不足请写 ? 并说明缺什么，不要硬猜」。
这是按「失败路径必须说失败」来的 —— 强行给个 A/B/C/D 比给 ? 更害人。

**④ 面板「原文」标出这段属于第几题**

`【音频 1：Q9.mp3（第 1 题）】`，一眼能看出配对对不对。

### v1.6.0 —— 修掉「答出 0 题」的两个真根因，答题提到翻译之前

现象：面板「完成：4 题，答出 0 题」，音频 6 段、题目 4 道。

**根因一（致命）：音频地址传成了对象**

`content/main.js` 发给后台的是 `pairs[].audios`，元素是 `{url, name, objectid}` 对象；
而 `background.js` 的 `runJob` 按 URL 字符串用：`(p.audios || []).forEach((u) => items.push({ qIndex: p.index, url: u }))`。
于是 `fetchAudio` 里 `/^https?:/i.test(url)` 判的是一个对象，**每一段都抛「这个地址不能直接取」**，
转写全空 —— 后面自然一题都答不出来。现在 payload 里显式摊成 URL 字符串数组并过滤。

**根因二：有 blocks 就永远不看整段原文**

`lib/ai.js` 的 `buildPrompt` 开头是 `const hasBlocks = blocks && blocks.length > 0;`，
只要有 blocks 就走逐题路径。可配对失败时每条 block 的 `transcript` 都是空串，
模型收到的只有空的【题目】+【选项】，**手里一个字听力材料都没有**。现在改成：

```js
const hasBlocks = !!blocks && blocks.some((b) => (b.transcript || '').trim().length > 0);
```

一条有效转写都没有时回退到【整段听力原文】路径。

**根因三：一题多段音频只留最后一段**

`content/extract.js` 的 `questions()` 里 `audios: chosen ? [{…}] : []`，`chosen` 只是窗口里**最后一个** anchor。
真实页面一题挂两段（`Q1-1.mp3` + `Q1-2.mp3`），6 段音频对 4 道题必然对不齐 ⇒ `pairOk=false` ⇒ 又踩回根因二。
现在返回该题窗口内**全部** anchor（按 url / objectid 去重），实测 6 段音频能对成 `2/1/2/1`。

**答题提到翻译之前**

`background.js` 原来的顺序是 转写 → **翻译** → 组装 → 答题。按你的要求改成
转写 → 组装 → **答题** → 翻译：翻译接口挂了、模型抽风，都不再挡着出答案，只是页面上没有中文。

**切到「原文」后又被弹回「答案」**

`content/ui.js` 的 `renderResult()` 末尾无条件 `selectTab('ans')`，而 `renderResult` 在**每一次**
`CXH_STATE` 广播里都会跑 ⇒ 你点开「原文」，后台随便推一条状态就把你拽回答案页，看起来像「只能看一次」。
现在只在 `result.finishedAt` 变化（真的拿到新一次结果）时才跳页。

**验证**

- `t6.mjs` 2 条：桩掉 `fetch` 抓真实请求体 —— 全空转写时 prompt 必须含整段原文；
  有转写时用逐题块、不得重复塞整段。
- `t7.html`（headless Edge）：初始=ans → 点原文=tx → 重复广播仍=tx → 点答案=ans → 重复广播仍=ans → 新结果=ans。
- 真实结构 fixture（2 题，题 1 挂 2 个 iframe、题 2 挂 1 个，并注入 `.cxh-tx-btn` / `.cxh-tx-box`）：
  `audios` 从 `1/1` 变成 `2/1`，题干仍为空、未被注入的文字污染。

### v1.5.0 —— 说话人可以用名字标注 + 翻译选项

**名字标注**：对话里出现人名时，标注不再一律是「男/女」。

```
乔斯：我真高兴你能来和我喝咖啡，乔斯。
玛丽：谢谢，你最近怎么样？
```

三层识别，从可靠到宽松：

1. **行首「名字：」** —— AI 输出的主流形态，按行切。只有一行带标签时不动手（那多半是「答案：」这种标题）
2. **行内名字标记** —— 一行里冒出两个以上「名字：」时按行内切
3. **男女类标记** —— `W:/M:/Woman:/Man:/女：/男：/甲：/乙：`

名字与男女可以混排：`乔斯：… / 男：… / 玛丽：…` 会切出 `['乔斯','M','玛丽']`，同一段里各标各的。

**什么不算名字**（否则「解析：」「注意：」也会被当说话人）：带数字的（`Part 2`）、长度超过 10 的、
以及一张 30 多个词的停用表（`答案/解析/原文/译文/对话/旁白/注意/例如/提示/说明/参考/听力原文/参考答案/answer/note/section…`）。
还要至少 2 行带标签才认，一行标签不动手。

**英文原稿不认名字**：`normalize()` 那一路（ASR 出来的英文原文）不开名字识别，免得把 `Chapter 3：` 之类切开 ——
但 AI 译回的中文里名字是认的。

**翻译选项**（控制台 → AI 答题 → 翻译）：

| 选项 | 说明 |
|---|---|
| 目标语言 | 默认 `简体中文`，可以直接写「繁体中文」「日语」 |
| 说话人标注 | `自动`（有名字用名字，没有就男/女）/ `只用男/女` / `不标注` |
| 翻译通道 | Base / 模型 / Key 三格，**留空就跟随答题通道**；填了就单独走 |

选「不标注」时 prompt 会明确要求别加标签，返回后还会用 `stripLabels()` 把模型擅自加的标签剥掉。
选「只用男/女」时 prompt 不提名字，重试提示也只提男女。

**单测**：`t5.mjs` 27 条 —— 名字切分、混排、停用表、行内名字、渲染、`stripLabels`、
`plausible` 之外的通道选择（`trBase` 配了就用自己的、没配跟随答题通道、目标语言进了 prompt、三种 style 的 prompt 差异）。

**顺手修的两处**：
- popup 底部版本号原来写死 `v1.3.1`，现在读 `manifest.version`
- 控制台「概览」的「最近一次」多一行：翻译开关 · 目标语言 · 标注方式

### v1.4.0 —— 对话按说话人分段，标出 Woman / Man

以前一段两人对话译出来是一大坨，看不出谁在说话：

> 对话二。我真高兴你能来和我喝咖啡，乔斯。我真不知道该怎么办了。你还没决定做哪份工作吗？…

现在：

> 女：我真高兴你能来和我喝咖啡，乔斯。
> 男：我真的不知道该怎么办。
> 女：你还没决定做哪份工作吗？

#### 新增 `lib/dialogue.js`（纯逻辑，零依赖）

| 函数 | 作用 |
|---|---|
| `hasMarks(text)` | 有没有说话人标记 |
| `splitTurns(text)` | 切成 `[{who, text}]`，`who` ∈ `W / M / S1 / S2 / ''` |
| `looksDialogue(text)` | 像不像对话（决定要不要让 AI 分段） |
| `render(turns, lang)` | 英文 `Woman:` / `Man:`，中文 `女：` / `男：` |
| `normalize(text)` | 英文原文整形：有标记就统一成一行一段 |
| `tidyZh(text)` | 中文译文补齐换行 |

认这些写法：`W:` `M:` `Woman:` `Man:` `Female:` `Male:` `Speaker 1:` `S1:` `女：` `男：` `女士：` `男士：` `甲：` `乙：`。

**两个实现细节**（都是单测逼出来的）：

- 标记前的**前缀字符不算标记的一部分**。否则 `女：甲。男：乙。` 里的句号会被下一段吃掉，
  切成 `["甲", "乙"]` 而不是 `["甲。", "乙。"]`。
- `Mr. Smith` / `Ms. Lee` 不能被当成说话人 —— 标记前面必须是**非字母**，且紧跟冒号。

#### 判定策略：宁可漏判，不硬安

- 有标记 → 认定对话
- 没标记 → 只在「疑问句 ≥2 且 你我他 ≥6 且长度 80~6000」时才当对话
- 独白短文（`The tank test is done in a huge tank of water.`）判为否，**不加男女**

理由：给一段独白硬安上「女：」「男：」比不加标注糟糕得多。

#### 翻译链路

`Ai.translate` 现在把条目分成两拨：

- **短文** → 整批一次请求（省 token），按编号回
- **对话** → 逐条请求，prompt 要求「每段单独一行，男的话以「男：」开头，女的话以「女：」开头；
  判断不了的接到上一段，不要凭空编造说话人」

**漏标注会重试一次**：如果模型这次没标，再点明「上一版没有标注说话人，这一版必须每段都以「男：」或「女：」开头」要一次；
还不行就用上一版（有译文总比没有好）。

#### 原文侧也整形

`background.js` 拿到 ASR 文本后过一次 `Dialogue.normalize(text)`：
带标记的对话稿统一成 `Woman: …` / `Man: …` 一行一段；**没有标记就原样不动**。

页面上的文字框（`white-space: pre-wrap`）与面板的原文页会自动按行显示，不用改渲染。

#### 单测（27 条，全绿）

- `_work/cxh-test/t3.mjs` 21 条：标记识别、切分、渲染、normalize/tidyZh、对话判定
- `_work/cxh-test/t4.mjs` 6 条：**stub 掉 `fetch`** 跑真实的 `Ai.translate` 链路 ——
  验证「漏标注会重试一次并补上」「短文只调 1 次且不带男女标注」

其中 t4 抓到一个真错误：`ai.js` 引的是 `Dialogue` 命名空间，而 `dialogue.js` 起初只导出了散函数，
运行时会直接 `SyntaxError: does not provide an export named 'Dialogue'`，已补命名空间出口。

### v1.3.2 —— 修掉「答出 0 题」与「每段译文都一样」

两个现场问题，两个独立根因。

#### 问题一：四个「显示文字」框里的中文一模一样

截图里第 (1) 块和第 (3) 块展示的是同一大段「二十三…二十六 + 短文二」。

**根因**（`lib/ai.js` 的 `Ai.translate`）：按编号回译失败时，兜底写成了"把全部原文合成一段让模型译，再把结果**扇出给每一个 id**"：

```js
if (Object.keys(out).length === 0) {
  const plain = await callChat('把下面的英文直接翻译成简体中文…');
  if (looksChinese(plain)) {
    list.forEach((it) => { out[it.id] = plain.trim(); });   // ← 四个块拿到同一个字符串
  }
}
```

**修法**：删掉扇出。兜底改成**逐段单独请求**，缺哪段补哪段；单段失败就留空，
界面显示「暂无译文」，**绝不拿别段顶替**。另外加了长度合理性挡板：

```js
function plausible(en, zh) {
  // 中文通常比英文短；比英文长出两倍以上，多半是把别的段一起塞进来了
  return String(zh).length <= Math.max(80, String(en).length * 2.2);
}
```

命名编号解析也放宽了：`1.` `1、` `[1]` `**1**` `（1）` 都认。

#### 问题二：面板显示「完成：4 题，答出 0 题」

**根因有两层，叠在一起：**

1. `background.js` 的补答条件写成了 `if (need.length && need.length < blocks.length)` ——
   **一题都没解出来时（need 等于全部）反而一次都不重试**，直接把 0 题的结果发出去。
2. `Ai.answer` 拿 `parseAnswers(raw)` 的结果直接取 `answers[b.index + 1]`。
   模型若按**页面真实题号**回答（这页是 23～26），解析出来的键是 23/24/25/26，
   取 `answers[1..4]` 全是 undefined —— 看起来就是"AI 一句话都不会"。

**修法：**

- 新增 `alignAnswers(parsed, count)`：1..n 全齐就原样；条目数正好等于题数就**按出现顺序对位**；
  条目数偏少且全部大于 n 就整体平移（`23,25 → 1,3`）。
- `parseAnswers` 重写：先**全文扫**再逐行（反过来的话第一行命中就 return，后面几题全丢，
  这条是单测抓出来的），并先做全角转半角 + 去掉 markdown 记号（`1. **A**` 靠这步救回来）。
- 补答逻辑改成 `if (need.length)` 全量覆盖：**一题都没有时用 `strict` 模式整轮重试**
  （只输出 `1:A` 一行一题），部分缺失时只带缺的那几道；补答结果按 `subset` 位置**映射回原题号**。
- 答不出答案时的提示改成带现场证据，不再只说「格式没认出」：
  有回话就显示模型原话前 140 字，没回话就直说「额度用完 / 网页版没登录 / 模型名不对」。
- 面板顶部黄色条现在**只要 0 题就出现**（不再要求 `aiError` 非空），并带「复制模型原始回复」按钮。
- `.body` 加 `min-height:120px`：内容为空时面板不会再塌成只剩一条 tab。
- `renderResult` 包 try/catch：渲染炸了也把错误显示出来，不留空面板。

#### 单测（19 条，全绿）

`_work/cxh-test/t.mjs` + `t2.mjs`：

| 用例 | 期望 |
|---|---|
| `1:A\n2:B\n3:C` | `{1:A,2:B,3:C}` |
| `1. **A**`（markdown） | `{1:A}` |
| `１：Ａ`（全角） | `{1:A}` |
| `第1题：A` | `{1:A}` |
| `1:A 2:B 3:C 4:D`（一行多题） | 四题全中 |
| `23:A\n24:B\n25:C\n26:D` + 题数 4 | 对位成 `1:A 2:B 3:C 4:D` |
| `23:A, 25:C` + 题数 4 | 平移成 `{1:A, 3:C}` |
| 扇出的整段译文 vs 正确的单段译文 | 前者 `plausible=false`（触发逐段重译），后者 `true` |

最后一行用的就是截图里那段真实文本（54 字符英文 vs 600 字中文合并稿），不是构造的假数据。

### v1.3.1 —— 修掉「注入的译文框被当成题干」

v1.3.0 加「显示文字」按钮之后，面板里题干会变成这样：

```
显示文字 EN Twenty three. What is the purpose of the tank test?
```

前半截是我自己注入的东西，只有后半截才是真题干。

**根因**：`fragmentsBetween()` 用 `document.createTreeWalker(document.body, SHOW_TEXT)` 逐文本节点收集题干，
而 TreeWalker **不会跳过 `display:none` 的节点** —— 收起状态的译文框、按钮标签、语言角标
`[EN]` 全在文本流里，于是一起进了题干。

**修法**（`content/extract.js`）：

- 新增 `OWN_UI_SEL = '[data-cxh],.cxh-tx-box,.cxh-tx-btn,#__cxh_host'` 与 `inOwnUi(node)`
  （文本节点取 `parentNode` 再 `closest(OWN_UI_SEL)`）
- `fragmentsBetween()` 的文本循环里 `if (inOwnUi(n)) continue;`
- `cleanText()` 与 `optionText()` 的 `cloneNode` 副本里同样先 `querySelectorAll(OWN_UI_SEL).remove()`

**另外**：AI 一句话都没答出来时，面板顶部现在会显示黄色一条说明真实原因
（`result.aiError`），不再只留一片「需人工判断」让用户猜是题目难还是调用挂了。

**验证**：3 问结构 fixture，挂 2 个「显示文字」按钮 + 2 个展开的双语译文框后跑 `questions()`：

| | 题干 | questionMissing | 泄漏 |
|---|---|---|---|
| 未修复（对照） | `收起文字 EN Twenty three. What is the purpose...` | false | 是 |
| 修复后 | `''`（空） | true | 否 |

### v1.3.0 —— 原文可见化 / 翻译 / 页面内替换文本

**① 每段听力的原文都能看到**

- 「答案」页：每道题卡片底部直接跟一段原文（带 `EN` 角标）
- 「音频」页：每条音频下面跟它自己那段原文
- 「原文」页：整页原文，顶部有 `原文 / 译文 / 双语 / 翻译` 四个按钮

**② 翻译模式**

控制台「面板行为」里勾「翻译模式」，转写完就自动翻成中文（跟答题共用同一个 AI 通道，多一次请求）。
没开也没关系 —— 「原文」页右上角有「翻译」按钮，跑完随时补翻。

**③ 页面上直接看文字**

每段听力播放器旁边多了一个 **「显示文字」** 按钮：

- 点它：**隐藏播放器，原地显示这段听力的原文**（就是把听力换成文本）
- 点文字：**英文 ↔ 中文 切换**
- 再点「收起文字」：播放器回来

面板「导出 ▾」菜单里也有「▤ 页面上显示文字」，一键全部展开。

**④ 算法补强**

- **转写清洗**（`lib/text.js`）：去掉「字幕由…提供」「感谢观看」「[音乐]」「♪」这类幻觉尾巴；相邻重复行去重；同一行出现 3 次以上判为复读幻觉；整段是同一句循环 3 遍以上的直接折叠成一句
- **答案解析加固**：兼容 `1:A`、`1.A`、`第1题：A`、`**1:A**`、`1、A` 等写法，不再被 Markdown 加粗干扰；多选去重；不误吃 "1:The answer is A" 这种句子
- **补答**：AI 漏答几题会自动再问一次，只带缺的那几道
- **转写缓存**：清洗后的结果才进缓存，命中不再重新请求

### v1.2.3 —— 拿到真实页面 HTML 后按实际结构重写

有了保存下来的考试页（`考试.html` + `考试_files/`）就能对着真 DOM 改了。三个关键事实：

**① 选项容器是 `.stem_answer`**，每个选项行是 `.clearfix.hoverDiv`，字母是 `span.num_option`：

```html
<div class="stem_answer">
  <div class="clearfix hoverDiv" onclick="addChoice(this)">
    <span data="C" class="num_option fl check_answer">A</span>
    <div class="fl answer_p"><p>The percentage of workers …</p></div>
  </div>
  …
</div>
```

**`span` 上的 `data` 才是真实选项编号**，显示字母被 `addChoice()` 打乱过（实测三组分别是 `CDBA`、`BDAC`、`BADC`）。所以点选只能按**显示顺序**点，不能按字母找。

**② 音频是 iframe，不是 `<audio>`**：

```html
<iframe class="ans-insertaudio-module" filename="Q1-1.mp3"
        data="7c664d92d0c8b8bc6fa1f91889f28259"
        src="https://mooc1.chaoxing.com/module/audioplay.html?objectid=7c664d92…">
```

真正的 mp3 在 iframe 内部：`https://s2.cldisk.com/sv-w7/audio/20/fe/8d/<objectid>/audio.mp3?at_=…&ak_=…&ad_=…`。
**mp3 路径里就带着那个 objectid**，这是把音频和题目对上号的关键。

三层解析，先到先用：iframe 同源直读 `contentDocument` → 拿 objectid 匹配已抓到的 URL → 请求 `/ananas/status/<objectid>`。

**③ `input#answer…` 存的是学生的作答，不是标准答案**（实测第 3 题 `value=""` 且无 `check_answer`）。所以还是得 ASR + AI。

### v1.2.2

**症状**：面板「题目 0 / 已答 18」，显示「没有题目」。

**根因**：选项列表 `class` 不是 `ul.Zy_ulTop`；而且 **A/B/C/D 是独立徽标元素，正文里没有字母前缀**，所以「class 匹配 + 字母前缀」两条路全落空。

**改法**：加第三条更硬的锚点 —— **字母徽标**（找出「整个元素只剩一个字母 A–F」的叶子节点，父元素是选项行、祖父是选项组，字母必须 A、B、C… 连号）。三条路按 `class → 徽标 → 字母前缀` 顺序试。

**顺手堵的洞**：题目 0 个时仍然调了 AI，模型对着空列表编出 18 条答案。现在直接报错。

### v1.2.1

**症状**：一个大题挂着 (1)(2)… 小问，整页被判成 1 道题。

**改法**：改成**以选项组为锚点**，一组 A/B/C/D 就是一道题；每题取前面最近的音频，没有就继承上一题。

**顺带修的计数 bug**：`patchState()` 里 `Object.assign(s, patch)` 会先用局部 `counts` 覆盖整个 `counts`，之后再合并已经晚了，面板显示 0。

---

## 诊断命令（页面 F12）

```js
__CXH_DEBUG.diagnose()
// { strategy: "class", optionGroups: 8, audioAnchors: 8,
//   audioResolved: 8, audioPending: 0,
//   anchors: ["Passage1.mp3", "Q1-1.mp3", …],
//   items: [{ n:1, type:'单选题', title:'(无题干)', options:4,
//             first:'The percentage of workers…', audio:'Q1-1.mp3' }, …] }
```

---

## 三个界面

| 界面 | 从哪进 | 干什么 |
|---|---|---|
| **工具栏弹窗** | 点扩展图标 | 看进度、开始/取消、看答案、全部应用、导出原文、下载音频 |
| **页内面板** | 弹窗里点「显示面板」 | Shadow DOM 悬浮窗：步骤条 / 进度条 / 答案卡片（点一下应用）/ 原文 / 音频回放 / 导出菜单 / 自动应用倒计时 |
| **控制台** | 弹窗里点「控制台」，或右键扩展 → 选项 | 配 key、连通性自测、自动应用与下载目录、历史记录、帮助 |

---

## 一、装

1. Edge 地址栏进 `edge://extensions/`
2. 右下角打开「开发人员模式」
3. 点「加载解压缩的扩展」→ **进到 `cx-listening-helper` 这一层**（能直接看到 `manifest.json` 的文件夹）
4. 首次安装会自动打开控制台；没弹就点扩展图标 → 右键 → 「扩展选项」
5. 去「语音识别」和「AI 答题」各配一个通道，各点一次「测试连通」
6. **刷新学习通页面**（内容脚本只在页面加载时注入）

> 需要 Edge 111+ / Chrome 111+。

---

## 二、配

### 语音识别（三选一）

| 通道 | 说明 |
|---|---|
| **硅基流动 SenseVoice**（推荐先试） | 免费额度，中英文都行，OpenAI 兼容。Base `https://api.siliconflow.cn/v1`，模型 `FunAudioLLM/SenseVoiceSmall` |
| **OpenAI Whisper** | 英语听力最稳。Base `https://api.openai.com/v1`，模型 `whisper-1`，语言 `en` |
| **Groq Whisper** | 很快。Base `https://api.groq.com/openai/v1`，模型 `whisper-large-v3`，语言 `en` |
| **阿里云百炼** | `qwen3-asr-flash`，中文听力最好 |
| **关闭** | 不识别，走「自己贴原文」 |

「测试连通」会发一段 **1 秒静音 WAV**：返回 200 就说明 key / 模型 / 网络这条链通了（返回空字符串是正常的）。

### AI 答题（三选一）

| 通道 | 说明 |
|---|---|
| **DeepSeek API** | `https://api.deepseek.com`，模型 `deepseek-chat`。一页 8 题大约 1~2 分钱 |
| **DeepSeek 网页版** | **完全免 key**。后台开一个 `chat.deepseek.com` 标签页，把 prompt 填进去、读回复、关掉。慢（30~60 秒），需要你先手动登录过一次 |
| **任意 OpenAI 兼容** | 硅基流动、Kimi、通义、自建 Ollama 都行 |

### 完全免费跑通

1. 语音识别选「关闭识别」
2. AI 答题选「DeepSeek 网页版」，先去 chat.deepseek.com 登录一次
3. 考试页打开面板 → 「原文」标签 → 粘原文 → 点「用这段原文作答」

---

## 三、用

1. 打开听力考试页面
2. 点扩展图标 → 「开始识别」
3. 面板依次显示：
   - 步骤条 `1 采集 → 2 转写 → 3 作答` 逐段点亮，进度条跟着走
   - `发现音频：Q1-1.mp3` → `转写 1/2 …` → `完成（128 字）`
   - 「答案」页出现题目卡片，**AI 选的项标红**
   - 「原文」页是整页转写，可编辑（改错字后能重新作答）
   - 「音频」页列出抓到的音频，带播放器可回放、每个带 ⤓ 下载键
4. 应用：点卡片里某个选项 → 页面选中并变绿打勾；或「全部应用」逐题自动选
5. 中途想停：主按钮会变成红色的「取消」

---

## 四、导出 / 下载 / 自动应用（v1.2.0 新增）

### 导出原文与答案

面板底部 **「导出 ▾」** 菜单五项：

| 项 | 产物 |
|---|---|
| 复制原文 | 整页原文进剪贴板 |
| 导出原文 .txt | 逐题「题干 + 选项 + 答案 + 对应原文」＋ 末尾整页原文 |
| 复制答案 | `1:A 2:B …` 进剪贴板 |
| 导出答案 .txt | 开头「答案速查」表 + 逐题题干选项与答案（不含原文，体积小） |
| 下载全部音频 | 见下 |

导出的 txt 带 UTF-8 BOM，Windows 记事本直接打开不会乱码；换行是 CRLF。文件落在浏览器下载目录下的 `学习通听力/`，名字形如 `Test2(news+long_conversation+passage)_原文_20261110-204834.txt`。

弹窗里也有「导出原文」按钮，不必先开面板。

### 下载听力音频

- 面板「音频」页每个文件右侧的 ⤓：下这一个
- 导出菜单「下载全部音频」：按顺序下整页所有音频（间隔 280ms，避免一次并发打爆）
- 落盘位置：`下载目录/学习通听力/<页面标题>_<时间戳>/Q1-1.mp3`

下载走 Chrome 的 `downloads` API，复用浏览器已登录的 cookie，所以带鉴权的 CDN 也能取下来；文件名会自动去非法字符，重名自动 `(1)(2)` 后缀。

> `blob:` 地址的音频没法直接下载（它只活在页面进程里），会单独报出来，不会静默跳过。

### 自动选择

面板底部的 **「自动:N」** 按钮开关，或在控制台「面板行为」里勾选。

开启后，结果一出来就显示一条黄色倒计时条 `3 秒后自动应用答案，点「取消」可中止`，倒计时结束自动逐题点选（每步间隔 240~700ms 随机）。

倒计时秒数在控制台改，填 `0` 就是结果一出立刻点、没有反悔时间。

**默认关闭**。超星考试页有焦点/时序埋点，正式考试建议只把面板当参考、自己手动点；作业和平时练习用自动没问题。

---

## 五、这个页面的具体适配

截图里的结构：

```
div.questionLi
  ├ (1)(单选题)          ← 只有题号头，没有印刷题干
  ├ [播放器 Q1-1.mp3]     ← <audio> 的 src 就是音频地址
  ├ A Having dinner with his wife.
  ├ B ...
  └ ...
```

- **音频识别**：三层兜底
  1. 页面主世界挂 `HTMLMediaElement.src` setter / `setAttribute` / `fetch` / `XHR.open`（`content/inject.js`，`world: "MAIN"`）
  2. DOM 扫 `audio/video/source/[data-src]`
  3. 后台 `webRequest` 观察所有 `type=media` 和 `.mp3/.m4a/...` 请求
- **题目提取（v1.2.3）**：以**选项组**为锚点，一组 A/B/C/D = 一道题。三条探测路径按顺序试：
  1. `class` 命中（`.stem_answer` / `ul.Zy_ulTop` / `.answerList` …）
  2. **字母徽标**：找出「整个元素只剩一个字母 A–H」的叶子节点，父元素是选项行、祖父元素是选项组，字母必须 A、B、C… 连号
  3. 字母前缀：选项文字自己以 `A.` `B、` 开头的老式页面
- **音频归属（v1.2.3）**：超星的音频是 `<iframe filename="Q1-1.mp3" data="<objectid>">`，三层解析真实地址：
  1. iframe 与考试页同源 → 直接读 `iframe.contentDocument` 里的 `<audio><source src>`
  2. 拿 `objectid` 去已抓到的 URL 里匹配（mp3 路径里带着它）
  3. 请求 `GET /ananas/status/<objectid>`，回包 `http` 就是直链
- **水印过滤**：页面铺满「王晗宁 261070100612」，取文字时跳过 `[class*=watermark]` 一类节点，并按正则丢掉「2~4 个汉字 + 10~14 位数字」的行
- **无题干处理**：`(1)(单选题)` 只是题号头，剥掉后没剩内容就标 `questionMissing`，prompt 里告诉 AI「问题在录音里，自己从原文推断」
- **字母与正文分离**：先删掉整个元素只剩一个字母的徽标节点，再兜底剥 `A.` 这种带分隔符的写法，保证「A great number of…」这种正文不被切

---

## 六、省钱的机制

- **转写缓存**：同一音频 URL 转写一次后写进 `chrome.storage.local`（上限 300 条，单条截 5000 字），再跑直接复用
- 控制台「语音识别」里有「清空转写缓存」
- 429 / 限流自动退避重试 3 次（0.8s → 1.6s → 3.2s）

---

## 七、出问题怎么办

考试页按 F12，控制台可用 `__CXH_DEBUG`：

```js
__CXH_DEBUG.diagnose()         // 识别到几组选项 / 每题挂哪个音频 / 题干对不对
__CXH_DEBUG.questions()        // 看提取到的题目
__CXH_DEBUG.audios()           // 看抓到的音频地址
__CXH_DEBUG.run()              // 直接跑
__CXH_DEBUG.applyAll()         // 全部应用
__CXH_DEBUG.exportTranscript() // 导出原文
__CXH_DEBUG.exportAnswers()    // 导出答案
__CXH_DEBUG.downloadAudios()   // 下载全部音频
```

| 症状 | 原因 / 处理 |
|---|---|
| 面板显示「没有题目 / 题目 0」 | 跑 `__CXH_DEBUG.diagnose()` 看 `strategy`。是 `none` 说明三条路都没命中，把 `optionGroups` 为 0 时页面上**随便一组选项**的 `outerHTML` 发我 |
| 多道题被判成一题 | v1.2.1 已修。`diagnose()` 里 `optionGroups` 应该等于题目数 |
| 题目数比实际少 | 同上，先看 `optionGroups` |
| 面板「题目 / 已答」显示 0 | v1.2.1 已修（`patchState` 的 counts 覆盖 bug） |
| 加载扩展报 `Filenames starting with "_"` | 选成了上层目录。要选**直接含 `manifest.json`** 的那个文件夹 |
| `__CXH_DEBUG.questions()` 返回 `[]` | 页面改版了。改 `content/extract.js` 顶部的 `OPT_GROUP_SELS` |
| 面板不出现 | 页面不是 `*.chaoxing.com`；或没刷新 |
| 抓不到音频 | 手动点一次播放；「音频」页能看到已捕获列表，空了就是真没抓到 |
| 点了下载没反应 | 检查浏览器是否弹了「允许下载多个文件」的权限提示；或在 `edge://downloads` 看有没有被拦 |
| 下载出来是 0 字节 | 音频需要 cookie，但请求被 CDN 拒了。先在页面里播一遍再下 |
| 自动应用没触发 | 面板「自动」按钮显示的是「开」吗；控制台倒计时是不是设成了很大的数 |
| ASR 报 401/403 | key 错，注意别和别的平台混 |
| ASR 报 400 | 模型名不对，`FunAudioLLM/SenseVoiceSmall` 大小写要完全一致 |
| AI 答案空 | 选「网页版」但没登录 chat.deepseek.com；或 API 余额不足 |
| 点选项点不动 | 页面用了自定义 radio 且有 `isTrusted` 校验，只能手动点 |
| 面板挡住答题区 | 拖标题栏移动；点 `–` 收起；点 `×` 隐藏（再从弹窗点「显示面板」） |

---

## 八、权限说明

| 权限 | 为什么 |
|---|---|
| `storage` | 存 key、配置、转写缓存、历史（全在本机） |
| `webRequest` + `<all_urls>` | 观察音频请求。学习通 CDN 域名会变，写死域名会漏 |
| `tabs` | 弹窗读取当前标签页、网页版答题开/关标签页 |
| `scripting` | 扩展页面与内容脚本通信 |
| `downloads` | 导出 txt、下载音频 |

key 只存在 `chrome.storage.local`，不上传任何地方。

---

## 九、文件结构

```
manifest.json          MV3 清单（v1.9.0）
background.js          嗅探汇总 / 抓字节 / ASR / 清洗 / 翻译 / AI / 状态机 / 缓存 / 历史 / 自测 / 导出 / 下载
lib/asr.js             语音识别：OpenAI 兼容 / 百炼 / 关闭
lib/dialogue.js        说话人识别与分段（Woman/Man、女/男）
lib/ai.js              prompt 构造 + 三个答题后端 + 答案解析 + 批量翻译
lib/text.js            转写清洗（去幻觉尾巴、折叠复读、判中文）—— 纯逻辑，可单测
lib/report.js          导出文本生成（纯逻辑，可单测）
popup.html /.js        工具栏弹窗
app.html   /.js        完整控制台（配置 / 自测 / 历史 / 帮助）
content/inject.js      页面主世界的网络钩子（world: MAIN）
content/sniffer.js     DOM 音频扫描 + 消息汇总
content/extract.js     题目提取（三策略）+ 音频解析（三层）+ 选项点击
content/inline.js      页面内「显示文字」按钮：把播放器换成文本，点文字切中英
content/ui.js          Shadow DOM 页内面板
content/main.js        编排
deepseek-web.js        注入 chat.deepseek.com 供免 key 模式驱动
```
