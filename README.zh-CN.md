<div align="center">

# AnyAudio

**让 Agent 做出真正的声音。**

An agent-driven audio production toolkit for music, sound effects, narration, and mixing.

一套由 Agent 驱动的音频制作工具，涵盖音乐、音效、配音与混音，让 Agent 具备音频制作能力。

[![License: MIT](https://img.shields.io/badge/license-MIT-2ea44f.svg)](https://github.com/cloudoyx/any-audio/blob/main/LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A522.19-339933.svg)](https://nodejs.org)
[![DSH plugin](https://img.shields.io/badge/DeepSeek%20Harness-plugin-4b6bfb.svg)](#安装)
[![WorkBuddy plugin](https://img.shields.io/badge/WorkBuddy-plugin-22c55e.svg)](#安装)
[![Codex plugin](https://img.shields.io/badge/Codex-plugin-8b5cf6.svg)](#安装)
[![Status](https://img.shields.io/badge/status-early%20release-orange.svg)](#已知限制)

[先听为快](#先听为快) · [剪辑台](#剪辑台) · [安装](#安装) · [音源](#音源) · [语音-tts](#语音-tts) · [唱歌](#唱歌) · [English](README.md)

</div>

> ### 这是一个 fork（非官方）
>
> 上游：[cloudoyx/any-audio](https://github.com/cloudoyx/any-audio) · 本仓库：[SeigenAmou/any-audio](https://github.com/SeigenAmou/any-audio)
>
> 本仓库的每一处改动都由 **LLM**（运行在 DeepSeek Harness 里的编码 Agent）在人类用户的指导下完成，并逐条记录在提交历史里。上游项目对这些改动不负任何责任。
>
> **本项目仍在打磨中，插件可能无法正常运行。** 请把它当作半成品，而不是一个版本。
>
> 相对上游，本 fork 增加了：
>
> - **64 位 VST2 插件可以渲染**，通过第二套宿主（dawdreamer）；VST3 仍走 pedalboard。32 位插件只列出，需要桥接。
> - **硬件音源可以当一个声部**——乐谱里写 `"hw": "<你模块的 MIDI 端口>"`（SD-20、SC-88Pro、XV-5080、SD-90 这一类），这一声部的 MIDI 送出去、再从线路输入录回来。
> - **插件预设**——可以导入用户在宿主里存好的 `.vstpreset` / `.fxp`；没有现成预设时，Agent 也能按参数名自己写一个 `.fxp`。
> - **每个音源都能挂说明书**（插件也算）——手写，或从厂商 PDF、一整个网页文件夹导入。
> - **演奏表情**——`score.expression` 给声部写入弯音、颤音、渐强、延音踏板和人性化时值。
> - **`anyaudio_music` 可以直接吃 `.mid` 文件**；鼓组遇到没有采样的键会明确警告，而不是渲染出一段静音。
> - 设置页新增「插件与音源」一页，预设按插件分组。
> - **硬件声部自己对齐**——每次 `hw` 渲染先发一个测量音，按声音真正开始的位置裁切，不再依赖手填延迟；缺键的鼓组会把那一击挪到最近的真键上并说明。
> - **失败说得清楚**——输入一个采样都没给、或插件写了个空文件，会直接指出是哪个声部，而不是一句 `missing or empty data chunk`。
> - **每条片段和母带都能挂效果链**——EQ、压缩、限制器、混响、延迟、闪避、变调、立体声宽度（M/S）、按 ITU-R BS.1770 目标响度的归一和三段压缩。一条链最多 24 条效果，VST3 效果器可以挂在片段或母带上。
> - **基准频率可调**——`score.tuningHz`（380–500 Hz）可以把整个混音按 432 Hz 或任意音高渲染。
> - **乐谱画在时间轴上**——音乐渲染会把所用乐谱冻结在素材旁，所以片段上画的是音符而不是波形；双击可以打开带音高名、小节号和播放头的整段卷帘。时间可以按小节写（`startBar: "3:1"`），`.mid` 自带的 tempo map 也会被读到。
> - **另一个进程可以当一个声部**——乐谱轨道可以写 `provider`，对端按音源协议（`describe` / `render` v1，见 `docs/source-protocol.md`）把音频交回来。
> - **两个界面层级**——「专业模式」打开总线推子和总线效果器编辑；「完全控制」打开渲染峰值、响度归一和每轨的音色卡片。设置 → AnyAudio 里也能改数据目录（`ANYAUDIO_HOME` 可以覆盖）。
> - **从真实 MIDI 学风格卡**——「风格」页可以从 `.mid` 学一张风格卡；配器表也搬到了这一页。
> - **插件窗口与预设交给宿主**——宿主会打开插件自己的窗口、从窗口导出预设，或按参数名写 `.vstpreset`；扫描会区分乐器与效果器，效果器列表只列效果器。

---


---

AnyAudio 是面向 AI Agent 的音频制作工具。它把"声音创意"翻译成可执行的音频工程：写音符并渲染真实乐器、写台词并生成高质量语音、注入音效并编排结构、完成多轨混音，再进剪辑台逐轨试听和精调。视频配乐、场景音效、独立音乐、有声书、播客、游戏音效，全部都可以用它做出来。

Agent 负责创意与编排，AnyAudio 提供将声音创意转化为实际音频作品所需的工具与执行能力。

<div align="center">
  <img src="docs/assets/daw.png" alt="剪辑台里的一个真实工程" width="100%">
  <sub>剪辑台里的一个真实工程：旁白、钟琴、马林巴、拨弦低音、暖垫、轻打击各占一轨，六轨十一段素材，语音与音乐共用同一条时间轴</sub>
</div>

## 它解决什么问题

模型已经能写代码合成声音，但很难让它听起来像乐器、像录音、像成品。AnyAudio 补的是这一段：

- **真实乐器音色**：用本地音源采样渲染，而不是手写振荡器。
- **音符直接落在时间轴上**：精确到毫秒，音乐、旁白、音效共用同一个时钟。
- **混音自动平衡**：按顺序放置多轨，支持每轨增益、声像与淡入淡出；把某轨标为 `narration` 时，插件会在人声出现时自动下压其它总线；母带做峰值归一，整体不会削波。调完可以逐段试听，不满意再改。
- **音效与配音**：音效优先取自已安装的音效库（一包真实录音，按名字检索），库里没有再去线上找 CC0，最后才用音源采样或程序化合成；语音支持 Edge TTS、MiMo-V2.5-TTS（官方免费中）与 DeepSeek TTS（用本机 DSH 登录的账号）。
- **唱歌**：给 Agent 音符和歌词，它在本机合成人声，作为单独一轨进剪辑台；提出歌曲/演唱需求时 Agent 自动调用唱歌工具。

## 先听为快

两组素材内容完全相同，一组不用插件、一组用插件。建议先听，再看数字。

> GitHub 默认静音播放内嵌视频，请点一下播放器右下角的喇叭图标开启声音。

### 《Fly Me to the Moon》bossa nova 版：Agent 自行编曲改编

同一段 57 秒的 bossa nova。A 版不使用 AnyAudio，由模型直接写 NumPy 合成；B 版由 AnyAudio 用本地音源渲染。编曲相同，只换声音来源。

| | A 版 — 不用 AnyAudio | B 版 — 用 AnyAudio |
| --- | --- | --- |
| 峰值 / 平均电平 | -1.5 dBFS / -19.9 dB | -1.5 dBFS / -20.8 dB |
| 波峰因数 | 18.4 dB | 19.3 dB |
| 频谱质心 | 1,356 Hz | 1,890 Hz |
| 4 kHz 以上能量 | 6.8% | 11.6% |

<table><tr><td width="50%" valign="top"><img src="https://raw.githubusercontent.com/cloudoyx/any-audio/main/samples/music-version-a-waveform.png" width="100%"><sub>音乐 A 版 — 波形与频谱图</sub></td><td width="50%" valign="top"><img src="https://raw.githubusercontent.com/cloudoyx/any-audio/main/samples/music-version-b-waveform.png" width="100%"><sub>音乐 B 版 — 波形与频谱图</sub></td></tr><tr><td>https://github.com/user-attachments/assets/9f496f67-0bd7-496e-96d9-4c2ccb4a28eb</td><td>https://github.com/user-attachments/assets/86ac18e0-f530-452b-9711-7f7471855b80</td></tr></table>

B 版使用音源素材，声音更真实，高频细节更多、动态余量更大。

### 五句对白的雨夜场景：语音与音效

同一个 24 秒场景，五句对白，加上雨声、脚步声、开门声，做两遍。台词和时间完全一样。

| | A 版 — 不用 AnyAudio | B 版 — 用 AnyAudio |
| --- | --- | --- |
| 峰值 / 平均电平 | -1.5 dBFS / -27.5 dB | -1.5 dBFS / -26.1 dB |
| 波峰因数 | 26.0 dB | 24.6 dB |
| 频谱质心 | 5,629 Hz | 4,401 Hz |
| 4 kHz 以上能量 | 55.3% | 44.0% |

<table><tr><td width="50%" valign="top"><img src="https://raw.githubusercontent.com/cloudoyx/any-audio/main/samples/tts-sfx-version-a-waveform.png" width="100%"><sub>语音与音效 A 版 — 波形与频谱图</sub></td><td width="50%" valign="top"><img src="https://raw.githubusercontent.com/cloudoyx/any-audio/main/samples/tts-sfx-version-b-waveform.png" width="100%"><sub>语音与音效 B 版 — 波形与频谱图</sub></td></tr><tr><td>https://github.com/user-attachments/assets/c4ae1a17-d7bc-4db1-b96a-be244fd75358</td><td>https://github.com/user-attachments/assets/4fca1c9e-b373-4ab7-b18b-afe3e81ad102</td></tr></table>

B 版人声情绪和节奏更贴合场景，音效更真实，细节更多。

## 剪辑台

一个可视化工作台。Agent 生成的音乐、配音、音效落进来之后，你能看到每一轨的波形，拖动位置、调音量、加淡入淡出、逐段试听。

传统 DAW 是给人用的，AI 只是辅助。这个剪辑台反过来：**Agent 负责生成和批量调整，人负责给 Agent 下指令，也可以亲自试听并精调。** 某句台词晚了半秒、某个音效盖住了人声，亲手改比重新生成一遍快得多。

人和 Agent 在同一条时间轴上协作：选中一段点「添加到对话」，那段就变成一句引用，在它后面写你要怎么改，Agent 就知道你说的是哪儿；反过来也可以先自己调一个片段当样板，试听满意了，再让 Agent 照这个批量改其他片段。

每条音源轨道都可以导出成 MIDI 文件，一轨一个，拿到 Cubase、Reaper 这类工作站里打开，换音源或者接着精修都行。整个工程也可以一键导出成 REAPER 工程文件（`.rpp`）：轨道、片段位置、音量、声像、淡入淡出都在，音源和效果器不跟过去，进了 REAPER 自己挂。

## 安装

AnyAudio 同时提供 DSH、WorkBuddy 与 Codex 三个宿主版本，按你在用的那个装。

### DSH

需要 Node.js 22.19+（22.x）或 24+（DSH 运行时自带）；ffmpeg 只在生成语音和封装视频时需要。

```bash
dsh plugin --profile desktop add dsh-any-audio
```

如果 DSH 启动的不是 `desktop` profile，把 `desktop` 换成实际使用的 profile 名。装完重启一次 DSH，它才会加载这个插件。

第一次装好插件后，打开一个新对话会看到六步引导：欢迎、装音源、装音效包、选配音引擎、装唱歌引擎、认识剪辑台。每一步都能跳过，也可以稍后在「设置 → AnyAudio → 高级」里点「重新播放引导」再看一遍。

安装包不带任何声音资源，第一次使用时按需下载安装。默认推荐：

- 音源用 GeneralUser GS（通用乐器，约 32 MB）
- 音效包用 BaseSFX（237 条真实录音，约 161 MB）
- TTS 引擎用 Edge（也可选 MiMo-TTS，现阶段免费）
- 唱歌声库用绮萱（甜美女声，约 401 MB）

### WorkBuddy

1. 打开 WorkBuddy：专家·技能·连接器 → 技能 → 套件
2. 点「+」，填 `cloudoyx/any-audio-workbuddy`，提交
3. 找到 anyaudio，点右边的「+」安装

更新：点装着 anyaudio 的那个名字旁边的「...」→ 刷新

### Codex

1. 打开 ChatGPT 桌面端 → **自定义 → 插件**
2. 右上角 **添加 → 添加插件市场**
3. 来源填 `cloudoyx/any-audio-codex`，其余留空，点 **添加市场**
4. 找到 AnyAudio，点安装
5. 重启 ChatGPT

Codex 自带 Node 运行时，不需要另外安装。

更新：重走第 2–3 步，再点一次安装，然后重启。

## 快速开始

生成视频时像平时一样提需求，Agent 会自己调用插件进行音频渲染：

> 做一个 30 秒的水墨动画：石缝里的一粒种子长成树苗。配一点中国风音乐和风声，不要旁白。

可以随着调整音乐细节和混音逻辑：

> 古筝主旋律，弦乐铺底，大提琴走低音；人声出现时把音乐压下去。

想写歌时说清楚需求，直接调用：

> 帮我写一首日式 RPG 的战斗曲目，可无限循环，30 秒到 60 秒。乐器用鼓组 + 电吉他 + 弦乐。

也可以让它把词唱出来：

> 用绮萱把《青花瓷》副歌"天青色等烟雨"几句唱出来。

你甚至可以从零开始制作有声小说：

> 帮我把《三国演义》第一章做成有声小说，旁白低沉浑厚，角色音色要有所区分，配一些简单的配乐和音效即可。

做完之后打开顶部的**剪辑台**，声音已经按轨摆好了：

> 把第三句台词往后挪半秒，再把整条旁白轨降 2 dB。

## 音源

插件支持两类音源：**SoundFont**（`.sf2`、`.sf3`、`.dls`）和 **VST3 乐器插件**。SoundFont 体积小、安装简单；VST3 音色更真实、可调性更好。两类可以同时使用。

| 音源 | 体积 | 许可证 | 获取方式 | 说明 |
| --- | --- | --- | --- | --- |
| GeneralUser GS | 32 MB | GeneralUser GS License v2.0 | 一键 | **SoundFont — 建议安装，默认基础音源与兜底**；唯一保证带鼓组的音源 |
| MuseScore General | 40 MB | MIT | 手动 | **SoundFont — 额外的通用管弦乐音源**；309 个预设，弦乐与合奏更完整 |
| Electric Guitar Clean | 446 MB（解压后） | CC0 1.0 | 手动 | SoundFont — 单乐器电吉他库 |
| Dexed | 8.9 MB | GPL-3.0 | 手动 | VST3 — FM 合成器，32 个音色 |
| Grand Piano (Audiolatry) | 6 MB | CC BY 3.0 | 手动 | VST3 — 单音色钢琴 |

仓库不打包任何音源。第一次用，先装默认的 GeneralUser GS 作为基础音源，然后根据自己的需要添加其他音源（也支持自定义音源，例如 Ample Sound 等）。

## 配器表

「某个乐器在这首曲子里用了什么音源、什么音色」是值得留下来的知识：自己的工程、别人的编曲研究、一间录音棚的库存清单。AnyAudio 直接读这类表格，而不是让模型凭型号猜。

- `anyaudio_sources {action:"orchestration_import", name:"studio", path:"C:\\…\\sources.xlsx"}` 可导入 `.xlsx`（每个工作表都读）、`.csv`/`.tsv`，或 Google Sheets 链接（`url:"…"`，需要时加 `proxy:"http://127.0.0.1:7881"`）。
- `{action:"orchestrations"}` 列出已导入的表；`{action:"orchestration", name:"studio", instrument:"Acoustic Piano"}` 给出某个乐器在这张表里最常出现的音源与音色。
- 表格按 CSV 形状读：`Instrument | Source | Path/Bank | Preset | Notes`，允许有段落标题行，以及标题上方的 `BPM` / `Time` 行。音色单元格可以是 `001 000 St.Piano 1`、`001 St.Concert`，或只有名字。
- 空格子表示「表里没记」。这种情况要如实说，不要替它编一个音色号。

## 硬件音源

声部可以不在这台机器上渲染，而是送出去。写 `"hw": "<你模块的 MIDI 端口>"`（`SD-20`、`SC-88Pro`、`XV-5080`、`SD-90` 这类），音符就以 MIDI 送出，同时把模块的线路输出录回来。

- **是实时。** 一次一个声部，MIDI 得先送到，声音才回得来。
- **录音自己对齐。** 每次 `hw` 渲染先发一个很短的测量音，再按那个音真正的起点裁切采集，而不是相信一个手填的延迟；`"align": false` 可关闭。
- **写输入设备的名字，别写序号。** Windows 在 USB 重插后会重排采集设备，昨天的序号今天可能指向别处。失败会说清楚：`the input "…" delivered no frames`。
- **复音数是模块自己的属性。** 写 `"voices": 128` 后，超过它会给警告；不写时只在同时超过 64 个音时提醒一次。不对任何具体型号做假设。
- **登记过的音源可以一行写完。** 在设置里存好端口、输入、延迟与复音数，乐谱里只写 `"hw": "my rack"`。

## 音效

音效取自已安装的音效库，库里没有时 Agent 会找线上 CC0，再没有才用音源采样或程序化合成。

| 音效包 | 条数 | 体积 | 获取方式 |
| --- | --- | --- | --- |
| BaseSFX | 237 | 161 MB | 手动下载、本地安装 |

在「设置 → AnyAudio → 音效」标签页或首次引导里下载压缩包，解压后把解压出来的 `BaseSFX` 目录完整路径填进「安装」即可。

## 语音 TTS

三个引擎，一个接口：

| 引擎 | Key | 说明 |
| --- | --- | --- |
| **Edge TTS**（默认） | 不需要 | 免费，走 Microsoft 公共接口；需要 ffmpeg 把 MP3 转成 WAV；可能被限流，插件会重试并给出明确错误。支持调语速、音高、音量。 |
| **MiMo-V2.5-TTS**（可选） | 普通 Open Platform API Key | 音色与风格更多；Key 存在 DSH 凭据里，只在宿主侧读取。官方免费中，可自行注册 API Key。语气用 `style` 描述。 |
| **DeepSeek TTS**（可选） | 不需要额外配置 | 用本机 DSH 登录的 DeepSeek 账号。只有两个音色（`stella` 女声、`tide` 男声），**不能调语速/音高/音量**；按字数计费，需账号有余额。 |

MiMo 与 DeepSeek 都是手动选项：保存 Key 或登录账号都不会自动切换默认引擎，要显式选择。MiMo 的默认音色 `mimo_default` 由服务端集群决定，不同区域可能不同，本版本只支持普通 Open Platform Key。DeepSeek 的 Key 就是 DSH 自己登录用的那一把，插件不会写入或删除它——删了会连带影响 DSH 的模型访问。

## 演奏表情

一串音符不是一次演奏。`score.expression` 把演奏者的动作写成 MIDI，SoundFont、VST2 与硬件声部都真的会演奏出来：

| 类型 | 写什么 |
| --- | --- |
| `pitchbend_line` / `pitchbend_curve` | 滑音，或一段揉弦 |
| `velocity_line` | 渐强、渐弱 |
| `sustain` | 踏板踩下与抬起 |
| `cc_line` / `cc_curve` | 任意控制器，线性或振荡 |
| `humanize` | 可复现的时值/力度抖动，同一条乐谱每次给出同一次演奏 |

时间用时间线上的**秒**，不是小节。VST3 声部是从音频缓冲渲染的，听不到这些——那一侧要用参数或预设文件。

## 唱歌

唱歌工具按音符和歌词在本机合成真实人声，作为单独一条人声轨进剪辑台——能试听、调音量、逐句重生成。Agent 遇到唱歌需求时自动调用，无需点名工具。

歌词支持中文和英文。英文整词查声库自带的英文词典，一个词唱一个音节；声库没有英文词典时，英文歌词会明确报错，不会静默哑掉。

### 安装唱歌环境

1. **第一步：装运行环境。** 打开「设置 → AnyAudio → 唱歌 → 安装唱歌环境」，装好运行环境和声码器。
2. **第二步：下载声库包。** 从 GitHub 或百度网盘、夸克网盘下载官方声库 zip，三处是同一个原包。
3. **第三步：安装声库。** 回到设置页，填入本地 zip 完整路径并安装。

安装包不带这些东西，首次使用需下载安装。

### 显卡加速（可选增强）

- 选显卡时会先确认，然后额外下载约 216 MB 的 `onnxruntime-gpu`（含 CUDA/cuDNN）。插件实测多个镜像选最快的一个。
- 下载期间仍按 CPU 运行，关掉设置页也不中断。
- 装好后「自动」和「显卡」都走显卡，「CPU」仍走 CPU。若显卡环境不兼容，重装唱歌环境即可恢复。

实测速度：3 分钟的歌，CPU 约 247 秒，显卡约 28.5 秒，快约 8.7 倍。

## 已知限制

- **工程规模上限**：单个工程最长 15 分钟、最多 20 轨，超出会直接报错。
- **这版只剪音频**：视频可以作为参考画面一起放进来，但画面上不做裁剪、拼接或转场。
- **轨道里是成品音频**：放在时间轴上的每一段都是已经渲染好的 wav/mp3，可以单独试听。音乐片段另外保留一份只读乐谱副本用来画卷帘，演唱素材的乐谱可以在卷帘里改，但时间轴播放的仍是渲染好的音频。
- **音源支持 SoundFont 与挂载的插件**：VST3 与 64 位 VST2 可以渲染；不支持 SFZ，Kontakt 等需要专用容器的音源不在本版范围。
- **32 位插件要自己桥接**：它们会被列出（读 PE 头判断，不靠扩展名猜），但 64 位宿主加载不了。用 jBridge 这类工具桥接后会得到一个 64 位转发 `.dll`，把扫描目录指向那里，它就和普通 64 位 VST2 一样。
- **多输出插件只读主输出**：声明了多组立体声输出的插件，渲染的是第一组；把各组输出分别送到不同轨道还没做。
- **没有逐音符包络控制**：发音与释放由预设决定；断奏用短音符加缝隙，强弱用力度与表情控制。
- **中国乐器是 GM 近似**：`guzheng` 映射 Koto、`dizi` 映射 Flute、`erhu` 映射 Fiddle；专用音源会更好。
- **唱歌音质由声库和调教决定**：插件只提供安装渠道、接口和使用方式。
- **唱歌只保证绮萱声库**基本可用；其它声库接口开放但不保证加载与效果，需自行调教排查。
- **英文歌词不支持连音拖腔**：一个英文词占多个音符时，首音会静音、音高会漂；中文同结构正常。英文先按「一个音节一个音符」用。

## 支持项目

AnyAudio 是一个独立开源项目。如果它对你的工作或创作有所帮助，欢迎请我喝杯咖啡，支持后续开发。

无论金额多少，都感谢你的支持。

<div align="center">
  <img src="https://raw.githubusercontent.com/cloudoyx/any-audio/main/docs/assets/wechat-donate.png" alt="微信赞赏码" width="200">
  <p>微信支付</p>
</div>

## 许可证

代码采用 MIT，见 [LICENSE](https://github.com/cloudoyx/any-audio/blob/main/LICENSE)。

音源与第三方组件沿用各自许可证，见 [THIRD_PARTY_NOTICES.md](https://github.com/cloudoyx/any-audio/blob/main/THIRD_PARTY_NOTICES.md)。本仓库不分发任何音源库。