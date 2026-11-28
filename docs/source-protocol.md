# 音源协议 v1

AnyAudio 自己会渲染 SoundFont、VST2/VST3 与硬件音源。除此之外，还有一类音源只存在于别的进程里：唱歌合成器、MIDI 续写模型、用户自己写的采样器。它们在 AnyAudio 的谱面里没有对应的插件路径，硬塞一条轨也做不到——一个 `.vsqx` 里的歌词不是音高加歌词两个字段就能描述的。

这份协议给它们一个统一入口：一个**提供者**（provider）是一个可以按行收发 JSON 的进程，它说清自己有什么（`describe`），然后按请求渲染一段音频（`render`）。AnyAudio 是调用方，负责把结果写进工程。

v1 只定这两件事。不定义实时监听、不定义缓存、不定义并发。

## 传输

提供者是一个可执行文件或脚本，调用方用 `spawn(command, args, { stdio: ['pipe','pipe','pipe'] })` 起它。三条管道：

- **stdin**：调用方写给提供者的请求行，一行一个 JSON。
- **stdout**：提供者写给调用方的响应行，一行一个 JSON。**stdout 只能有协议行**；日志、警告、第三方库的 print 全部写 stderr。
- **stderr**：随便写，调用方会在出错时把它带进错误信息。

UTF-8、`\n` 分隔、每行必须是一个完整的 JSON 对象。行内不能有裸换行。

进程在收到 `{"op":"shutdown"}` 后退出（退出码 0）。调用方也可以直接杀掉它。

## describe

请求：

```json
{"op":"describe","id":1}
```

`id` 由调用方给，响应必须原样带回，调用方靠它配对。

响应：

```json
{"type":"result","id":1,"ok":true,"provider":{"name":"vocaloid","version":"1.0"},"sources":[
  {"id":"vocaloid.qixuan","name":"Qixuan 中文声库","kinds":["singing"],
   "presets":[{"id":"soft","name":"气声"},{"id":"normal","name":"常规"}],
   "notes":"中文音素；一字多音写空歌词"}
]}
```

- `sources` 是数组，一个提供者可以有多条音源（多个声库、多个模型）。
- `kinds` 至少一项，取值 `singing` / `instrument` / `melody`。AnyAudio 用它决定谱面里这条轨能写什么：`singing` 的轨必须有歌词，`instrument` 的轨必须有音高。
- `presets` 可选。`id` 是调用时写的值，`name` 给人看。
- `notes` 可选，一句话说明限制（语言、音域、复音数）。

## render

请求：

```json
{"op":"render","id":2,"source":"vocaloid.qixuan","preset":"soft",
 "durationSec":8.0,"out":"C:\\Temp\\anyaudio-src-2.wav",
 "notes":[{"start":0.0,"dur":1.0,"pitch":60,"lyric":"啊"},{"start":1.0,"dur":0.5,"pitch":null,"lyric":""}]}
```

- `source`：`describe` 里给过的 id。
- `preset`：可选，`describe` 的 `presets[].id`。
- `durationSec`：输出音频必须是这个长度（不足补静音，超出截断）。调用方按它排版。
- `out`：提供者把 WAV 写到这里。**必须是 44.1 kHz 或 48 kHz、16 或 24 bit、PCM**。调用方会自己重采样到工程采样率，但如果提供者能按 `sampleRate` 参数输出更好——v1 的 `sampleRate` 可选，缺省 48000。
- `notes`：音符数组，按时间升序。
  - `start`、`dur`：秒。
  - `pitch`：MIDI 音高；`null` 是休止（只有 singing 需要，用来把句子切开）。
  - `lyric`：歌词音节；空字符串表示延续上一个音（一字多音）。
  - `vel`：可选，0–127，缺省 100。

响应：

```json
{"type":"result","id":2,"ok":true,"audio":"C:\\Temp\\anyaudio-src-2.wav","peak":-3.2,"rms":-18.4,"seconds":8.0}
```

- `audio`：写出来的文件路径（应与 `out` 相同）。
- `peak`、`rms`：dBFS，可选；调用方会自己再测一遍，这里只是让提供者少一次被怀疑。
- 失败时 `{"type":"result","id":2,"ok":false,"kind":"load|render|input","error":"..."}`。`error` 要能直接给人看。

## 一个最小提供者

```python
import json, sys, wave
for line in sys.stdin:
    req = json.loads(line)
    op = req.get("op")
    if op == "shutdown":
        break
    if op == "describe":
        print(json.dumps({"type":"result","id":req["id"],"ok":True,
            "provider":{"name":"tone","version":"0"},
            "sources":[{"id":"tone.sine","name":"正弦","kinds":["instrument"]}]}))
        sys.stdout.flush()
    elif op == "render":
        print(json.dumps({"type":"result","id":req["id"],"ok":True,
            "audio":req["out"],"seconds":req["durationSec"]}))
        sys.stdout.flush()
```

真实实现当然要按 `notes` 合成音频写到 `out`。

## 调用方做什么

AnyAudio 侧只管三件事：

1. 起进程、发 `describe`、把 `sources` 收进音源目录（`source` 字段写 `provider:id`）。
2. 谱面里遇到 `provider` 音源时，把这条轨的音符排好、发 `render`、等 `out` 出现、用 `parseWav` 读进来当一条 audio 轨（和录音文件走同一条路）。
3. 提供者超时、崩溃、写不出文件、写出静音文件时，报一条清楚的错并退回「这条轨没声音」，不要静默。

白名单与黑名单只作用于**已经实现协议的提供者**：没实现协议的插件没法被列进白名单，也不需要。

## 不做

- 不做实时（v1 一次请求一段）。
- 不做并发（一个提供者同一时刻只处理一个请求）。
- 不做流式。
- 不做双向适配以外的方言：VOCALOID-MCP 与 MIDI-RWKV 各自实现这个协议，AnyAudio 不为它们开特例。

## 谱面里怎么写

协议是给进程之间用的；谱面里只是把那个进程的名字写上：

```json
{"name":"vocal","provider":{"command":"python","args":["-m","vsqx_sdk"],"source":"vocaloid.qixuan","preset":"soft"},
 "gainDb":-3, "pan":0,
 "notes":[{"start":0,"dur":0.5,"pitch":60,"lyric":"啊"},{"start":0.5,"dur":0.5,"pitch":62,"lyric":"呀"}]}
```

- `provider` 与 `vst` / `hw` / `midi` / `source` / `audio` **互斥**：一条轨只回答一条路。
- `command` 必填；`args`、`cwd`、`env`、`source`、`preset`、`timeoutMs` 可选。
- 音符的 `lyric` 只对唱歌类提供者有意义；空字符串表示延续上一个字（一字多音），`pitch: null` 是休止。
- 这条轨的 `notes` 会按协议排好发出去，渲染结果和录音文件走同一条求和路：有 `gainDb`、`pan`、`mixGain`，也有 stem。
- 渲染失败只丢这一条轨：回执的 `providerErrors` 里有原因，别的轨照常渲完。

`anyaudio_music {dryRun:true}` 的轨道表里，这样的轨 `kind` 写 `provider`，`target` 写 `provider: <command> (<source>)`。
