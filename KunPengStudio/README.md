# KunPeng Powertrain Studio

**鲲鹏动力总成工作室** —— 为 American Truck Simulator 的电动/柴油动力总成提供可视化调校、声音试听、6x6 底盘生成与安全增量导出的现代化工作台。

它读取你已安装的源 mod（默认自动识别 KunPengEngineSeries），只导出**额外的追加 `.scs`**，原 mod 与存档不被修改。

> 第一次调校先看 **[调校入门](TUNING_GUIDE.md)**：每个引擎/变速箱/车辆参数的作用、公式和推荐起手值都在里面。

![studio](https://img.shields.io/badge/Python-3.10%2B-3776AB) ![web](https://img.shields.io/badge/Web-zero--build-f5b642)

## 功能

| 工作台 | 能做什么 |
|---|---|
| 调校台 | 三栏 IDE 式工作台：引擎、变速箱/倒挡、联动模拟同屏；侧栏可折叠、浅色/深色主题切换 |
| 声音工作室 | 解析 `.sui → .soundref → bank#event`，通道重映射、自定义 `.bank/.guids` 导入、**本机实时试听** |
| 底盘 / 6x6 | 为每台车克隆原厂三轴底盘，生成 6x6 全驱（或 6x4 / 8x6）新配件 |
| 导出中心 | 覆盖 / 新增两种模式、逐行 diff 预览、导出后回读自检、一键复制到 mod 目录 |
| 项目库 | 单文件 `.kpstudio` 存档、自动保存、最近项目、另存为 |

## 快速开始

1. 需要 **Python 3.10+**（Windows）。无需安装任何第三方 Python 包。
2. 右键 **`start.ps1`** → “使用 PowerShell 运行”，或执行：

```bat
powershell -ExecutionPolicy Bypass -File .\start.ps1
```

3. 浏览器自动打开 `http://127.0.0.1:8765/`。
4. 顶部选择 **鲲鹏卡车引擎 KunPengEngineSeries**（会自动选中），点“打开”。
5. 点“一键推荐调校” → 到“联动模拟”看结果 → “导出中心”生成 `.scs`。

关闭黑窗口即退出。

## 声音试听

声音链路在 ATS 里是三段式：

```
engine.sii  →  @include "sound1.sui"
            →  sounds[]: "engine|/def/.../asound/etest/og_motor.soundref"
            →  source="/sound/bluebus/og.bank#motor/og/motor"
```

工作室会解析这整条链，并允许把引擎的 5 个通道（`engine` / `start_bad` / `exhaust` / `turbo` / `remote`）映射到源 mod 里的其它事件，或你导入的自定义 bank。驾驶室/底盘/内饰的通道目前还没有做成可视化编辑。

试听使用游戏自带的 `fmodstudio.dll`（2.3.11）+ 随包附带的 `data/audio/master/master.bank`（13 KB 总线定义），按事件 GUID 加载并设置 `rpm` / `load` 参数。**声音从本机扬声器输出，Web 只负责控制参数**；不重新分发 FMOD SDK。

引擎事件还有一个 `play` 参数（默认 0），工具会自动设为 1，因此引擎声会持续循环，不会播一下就停在 sustain 点。

限制（无法绕过）：

- def 里只有 `source` 和 `position_offset`，**没有音量/音高字段**；
- **变速箱没有独立音效定义**，换挡声在 engine / interior bank 内部；
- 自定义声音需要与 ATS 同版本的 FMOD Studio bank，且事件路径必须存在于 `.guids`；
- 工具内不能“渲染/下载”音频，试听是实时播放。

## 6x6 底盘

ATS 的 `accessory_chassis_data` 用 `powered_axle[]` 标记每根轴是否驱动：

```sii
powered_axle[]: false   # 前转向轴
powered_axle[]: true    # 后一轴
powered_axle[]: true    # 后二轴
```

`6x6` 生成器克隆该车原厂 6x4 三轴底盘，把三根轴全部设为 `true`，并改名/改 `info[]`，保留模型、碰撞、阴影、`defaults[]` 与 `@include "sound.sui"`。因此：

- 外观与 6x4 相同（本来就是三轴六轮），但六轮全驱；
- 不需要改 PMD/PMG 模型；
- 生成时会移除原厂模板的 `conflict_with[]` 驾驶室冲突，避免当前驾驶室是 standard/exclusive 时商店里看不到 6x6；
- 前轴驱动在官方 def 中没有先例，**需要进游戏实测一次**；若表现异常，把模式切回“6x4 双后驱”。

底盘模板来自 `data/chassis_catalog.json`，是从本机游戏 DLC 里提取的 19 台车的 6x4/8x6 原始 def 文本。重建方式见下文。

## 倒挡与全参数调校

- 倒挡不再是逗号分隔的文本框，而是独立表格：每个倒挡的速比、1000 rpm 车速、断油车速都可编辑/增删。
- “按目标倒车极速生成”会用 `|速比| = 断油转速 × 轮周长 × 60 ÷ (1000 × 目标车速 × 主减速比)` 反算，默认目标 **12 km/h**；4000 hp 下建议控制在 8–15 km/h，超过 20 km/h 会显示红色警告。
- 引擎高级字段里可改 `type`、`engine_aspiration`、`price`、`unlock`、`icon`、`part_type`、`volume`、`resistance_torque`、`consumption_coef`、`adblue_consumption`、`engine_brake`、`engine_brake_positions`、`engine_brake_downshift`、`info[]`（可关闭自动重算）和任意额外属性。
- 变速箱高级字段里可改 `name`、`price`、`unlock`、`icon`、`part_type`、`stall_torque_ratio`、`retarder` 和任意额外属性。
- 顶栏右侧按钮切换浅色/深色主题，选择会保存在浏览器里。

## 删除 / 恢复引擎与变速箱

- 引擎、变速箱面板标题右侧各有一个“删除”按钮：删除后该配件不再出现在导出包里。
- 删除变速箱时如果还有引擎默认使用它，会列出这些引擎并一并删除，避免导出后引用断裂。
- 工具栏的“已删除 N”打开回收站，可以逐项恢复。
- 导出通过写入空的 `SiiNunit { }` 覆盖原 def；因此和覆盖模式一样，需要本 mod 在 Mod 管理器里**优先级高于源 mod**。

## 项目文件

`.kpstudio` 是一个 zip：

```
my-project.kpstudio
├─ project.json     # 源 mod 指纹、引擎/变速箱改动、声音映射、6x6、导出设置、UI 状态
└─ assets/
   └─ bank/*.bank   # 导入的自定义声音资产
```

- 保存到 `projects/`，界面里的“项目”按钮可以载入/删除/另存为；
- 修改后 3.5 秒自动保存到 `projects/_autosave.kpstudio`；
- 打开时校验源 mod 指纹；源 mod 更新/移动会给出警告。

## 导出

两种模式：

- **覆盖参数（override）**：沿用原配件名，只替换数值。需要本 mod 在游戏 Mod 管理器里**优先级高于**源 mod。
- **新增配件（additive）**：新路径的 `...tune` 引擎/变速箱，不覆盖任何文件，与加载顺序无关。
- 新增模式会为调校的引擎**自动补上配对变速箱**（原厂值），并把引擎 `defaults[]` 指向该 Tuned 变速箱；所以只调引擎也会导出变速箱。若该变速箱被删除，则不补。

导出后自动回读 `.scs` 做自检：数值、`defaults[]` 引用、`transmission_names` 链接、6x6 驱动轴数量、模型路径、括号平衡等。

## 目录结构

```
KunPengStudio/
├─ run.py                     # 入口（界面 / sources / selftest）
├─ start.ps1
├─ TUNING_GUIDE.md            # 调校入门：参数作用、公式、流程
├─ kpstudio/
│  ├─ server.py               # 本地 HTTP API + 静态文件
│  ├─ source.py               # mod 发现 / 文件夹 / .scs / .zip / 指纹
│  ├─ sii.py                  # 字节保真 SII 解析与原地修改
│  ├─ powertrain.py           # 引擎 / 变速箱 / 车辆模型
│  ├─ model.py                # 物理与联动模拟
│  ├─ presets.py              # EV 曲线与推荐调校
│  ├─ sound.py                # .sui / .soundref / guids 解析
│  ├─ fmod_ext.py             # 游戏 FMOD 运行时的 ctypes 桥
│  ├─ catalog.py              # 内置底盘目录与 6x6 生成
│  ├─ export.py               # 追加 mod 生成 + 自检
│  ├─ project.py              # .kpstudio 存档
│  └─ selftest.py
├─ data/
│  ├─ audio/master/           # 随包 master.bank（13 KB）
│  └─ chassis_catalog.json    # 19 台车的底盘模板
├─ web/                       # 零构建前端（ES 模块 + 手写 SVG 图表）
├─ projects/                  # 项目存档（运行时生成）
├─ output/                    # 导出的 .scs
└─ tests/
```

## 自检与测试

```bat
python -m kpstudio.selftest     # 端到端：解析、模拟、项目、6x6、声音、两种导出
python -m unittest discover tests -v
```

当前自检覆盖：341 个 SII 文件逐字节往返、推荐调校极速/加速、项目保存载入、19 台车 6x6 生成、5 个声音通道解析、覆盖 80/80 + 新增 80/80 导出校验。

## 重建底盘目录

`data/chassis_catalog.json` 已经内置；游戏大版本更新后如需重建：

1. 用 SCS 官方 `scs_packer.exe` 或社区 Extractor 解出各 DLC 的 `def/vehicle/truck`；
2. 执行：

```bat
python -m kpstudio.catalog build --raw <解包根目录>
```

目录只保存每台车 6x4 / 8x6 的原始 def 文本（约 50 KB）。

## 已知限制

- 只支持 Windows（`fmodstudio.dll` / `ctypes.WinDLL`）；
- 试听需要本机安装 ATS；没有安装时声音页会提示不可用，其余功能不受影响；
- 6x6 前轴驱动需要游戏内实测；
- 覆盖模式必须遵守游戏 Mod 管理器优先级，否则不会生效；
- 不支持 HashFS v2 的 `.scs` 作为**源**（会标记为不可读）；源 mod 请用解包文件夹或 zip。

## 致谢

- 原 `KunPengEVTune` 的 SII 解析、物理与导出思路；
- [SCS Modding Wiki: Game Archive Packer](https://modding.scssoft.com/wiki/Documentation/Tools/Game_Archive_Packer)（HashFS v2）；
- [sk-zk/Extractor](https://github.com/sk-zk/Extractor)（仅开发期用于提取底盘定义，不随工具分发）。
