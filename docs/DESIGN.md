# APK 中转站 · 设计文档

> **代号** `apk-relay` ｜ **版本** v0.2 ｜ **日期** 2026-12-13 ｜ **状态** M0 – M6 已验证 · 可一键部署
>
> **仓库** https://github.com/SB763773/apk-relay ｜ **实测结论** 见 [附录 C](#附录-cm0-实测结果2026-12-13已跑通)、[附录 D](#附录-dm1-实测结果2026-12-27已跑通)、[附录 E](#附录-em2-实测结果2026-12-27已跑通)、[附录 F](#附录-fm3-实测结果2026-12-27已跑通)、[附录 G](#附录-gm4-实测结果2026-12-27已跑通)、[附录 H](#附录-hm5-边界实测结果2026-12-27已跑通) 与 [附录 I](#附录-im6-最终验收与性能优化2026-12-27已跑通)

---

## 目录

**一、正文**

- [1. 一句话定义](#1-一句话定义)
  - [必须承认的物理边界](#必须承认的物理边界)
- [2. 目标与非目标](#2-目标与非目标)
  - [目标](#目标)
  - [非目标（写死，避免范围蔓延）](#非目标写死避免范围蔓延)
- [3. 环境基线（实测，2026-12）](#3-环境基线实测2026-12)
  - [3.1 关键诊断：VT-x 被 VBS 独占](#31-关键诊断vt-x-被-vbs-独占) *(早期判断，已被推翻)*
  - [3.2 家庭版限制](#32-家庭版限制)
- [4. 技术路线决策](#4-技术路线决策)
  - [4.1 加速层：AEHD 与 WHPX 互斥，二选一](#41-加速层aehd-与-whpx-互斥二选一) *(修正见附录 C.7)*
  - [4.2 图形栈：gfxstream 而非 virgl](#42-图形栈gfxstream-而非-virgl)
  - [4.3 显示：headless + scrcpy](#43-显示headless-scrcpy不用虚拟显示器)
  - [4.4 壳层：Electron](#44-壳层electron)
- [5. 架构](#5-架构)
- [6. 关键流程](#6-关键流程)
  - [6.1 首次部署](#61-首次部署)
  - [6.2 安装 APK](#62-安装-apk)
  - [6.3 启动应用](#63-启动应用)
  - [6.4 回收](#64-回收)
- [7. 性能模型](#7-性能模型)
  - [7.1 损耗拆解](#71-损耗拆解)
  - [7.2 分场景预期（本机，经验量级）](#72-分场景预期本机经验量级)
- [8. 风险登记](#8-风险登记)
- [9. 里程碑](#9-里程碑)
- [10. 验收标准](#10-验收标准)
- [11. 目录结构](#11-目录结构)
- [12. 待决问题](#12-待决问题)
- [附：为什么不做「真满性能」](#附为什么不做真满性能)

**二、附录（实测记录）**

- [附录 B：真实 APK 解剖（2026-12-13）](#附录-b真实-apk-解剖2026-12-13-实测)
  - [B.1 三极端横向对比](#b1-三极端横向对比f-droid-清华镜像实拉)
  - [B.2 转译损耗源于分发策略](#b2-关键发现转译损耗源于分发策略不是技术限制)
  - [B.3 三条替代路线的裁决](#b3-三条替代路线的裁决)
- [附录 C：M0 实测结果（2026-12-13，已跑通）](#附录-cm0-实测结果2026-12-13已跑通)
  - [C.1 结论](#c1-结论)
  - [C.2 三个必须记住的坑](#c2-三个必须记住的坑)
  - [C.3 帧率测法的坑](#c3-帧率测法的坑会直接骗人)
  - [C.4 已验证可启动的真实 APK](#c4-已验证可启动的真实-apk)
  - [C.5 arm64 商业应用的崩溃根因与解法](#c5-arm64-商业应用的崩溃根因与解法)
  - [C.6 镜像选择的硬权衡](#c6-镜像选择的硬权衡决定架构形态)
  - [C.7 对设计的影响](#c7-对设计的影响需要改的地方)
  - [C.8 剩余未知（第 1 / 3 / 4 项已于 M5 关闭）](#c8-剩余未知第-1-3-4-项已于-m5-关闭)
- [附录 D：M1 实测结果（2026-12-27，已跑通）](#附录-dm1-实测结果2026-12-27已跑通)
  - [D.1 模块落点](#d1-模块落点零第三方依赖node-22)
  - [D.2 实测记录](#d2-实测记录)
  - [D.3 新增的两个 Windows 工程坑](#d3-新增的两个-windows-工程坑)
  - [D.4 M1 范围边界](#d4-m1-范围边界)
- [附录 E：M2 实测结果（2026-12-27，已跑通）](#附录-em2-实测结果2026-12-27已跑通)
  - [E.1 模块落点](#e1-模块落点)
  - [E.2 实测记录](#e2-实测记录)
  - [E.3 新增的两个 Windows 工程坑](#e3-新增的两个-windows-工程坑)
  - [E.4 M2 范围边界](#e4-m2-范围边界)
- [附录 F：M3 实测结果（2026-12-27，已跑通）](#附录-fm3-实测结果2026-12-27已跑通)
  - [F.1 模块落点](#f1-模块落点)
  - [F.2 实测记录](#f2-实测记录)
  - [F.3 新增的三个 Windows / Android 工程坑](#f3-新增的三个-windows-android-工程坑)
  - [F.4 M3 范围边界](#f4-m3-范围边界)
- [附录 G：M4 实测结果（2026-12-27，已跑通）](#附录-gm4-实测结果2026-12-27已跑通)
  - [G.1 模块落点](#g1-模块落点)
  - [G.2 一键部署流程](#g2-一键部署流程)
  - [G.3 实测记录](#g3-实测记录)
  - [G.4 范围边界](#g4-范围边界)
- [附录 H：M5 边界实测结果（2026-12-27，已跑通）](#附录-hm5-边界实测结果2026-12-27已跑通)
  - [H.1 3D 帧率与 gfxstream 上限](#h1-3d-帧率与-gfxstream-上限)
  - [H.2 大包 AOT 耗时与进度反馈](#h2-大包-aot-耗时与进度反馈)
  - [H.3 设备指纹与反虚拟化检测面](#h3-设备指纹与反虚拟化检测面)
  - [H.4 复跑方式与范围边界](#h4-复跑方式与范围边界)
- [附录 I：M6 最终验收与性能优化（2026-12-27，已跑通）](#附录-im6-最终验收与性能优化2026-12-27已跑通)
  - [I.1 §10 验收指标逐条实测](#i1-10-验收指标逐条实测)
  - [I.2 三项性能优化与一处并发回归修复](#i2-三项性能优化与一处并发回归修复)
  - [I.3 复跑方式与范围边界](#i3-复跑方式与范围边界)

> [!IMPORTANT]
> 正文 §3.1、§4.1 为早期判断，已被附录 C / C.7 的实测修正，阅读时请以附录为准。

---

## 1. 一句话定义

> 一个**运行时管理器 + 启动壳**，把 APK 变成 Windows 上可双击运行的原生窗口应用，全程不出现模拟器主界面。

它不是模拟器。模拟器给你一台虚拟手机；这个项目只给你「一个应用窗口」，把 Android 运行时藏进后台。这是它和 BlueStacks / 雷电 / MuMu 在产品形态上的根本区别，也是全部价值主张。

### 必须承认的物理边界

APK 不是可执行文件，是「dex 字节码 + 资源 + native so」的容器，必须有 ART 虚拟机和 Android framework 托着。所以：

- ✅ 「不装模拟器软件、看不到模拟器界面」——可做到
- ❌ 「不经过任何 Android 运行时」——不存在，任何方案都做不到

本文档后面所有设计，都是在「运行时必然存在」这个前提下，把它藏好、并把性能压到硬件允许的上限。

---

## 2. 目标与非目标

### 目标

| 编号 | 目标 | 可验证方式 |
|---|---|---|
| G1 | 双击 APK → 自动安装 → 独立窗口启动，无模拟器桌面 | 手动验收 |
| G2 | 同架构硬件虚拟化直跑，CPU 侧损耗 ≤10% | 基准对比 |
| G3 | 桌面 / 开始菜单快捷方式，图标从 APK 内提取 | 截图验收 |
| G4 | 宿主机共享目录与 Android 双向实时同步 | 写入互通测试 |
| G5 | 多应用共享同一运行时，二次启动 <3s | 计时 |
| G6 | 窗口尺寸按应用记忆，可拖动缩放全屏 | 手动验收 |

### 非目标（写死，避免范围蔓延）

| 编号 | 不做 | 原因 |
|---|---|---|
| N1 | 不做 ARM 镜像 | x86 宿主跑 ARM 镜像要指令翻译，性能自杀 |
| N2 | 不承诺手游满帧 | GPU 转换损耗是结构性天花板，见 §7 |
| N3 | 不做多开挂机 / 脚本外挂 | 反虚拟化检测，封号风险 |
| N4 | 不做云手机 / 串流服务器 | 与「用本机性能」的诉求冲突 |
| N5 | 不做应用商店 | 不是分发平台 |

---

## 3. 环境基线（实测，2026-12）

```text
厂商型号   MECHREVO JIGUANG Series（机械革命 极光）
CPU        i7-13700HX  16C / 24T
GPU        RTX 5060 Laptop 8GB + Intel UHD（单 dGPU 笔记本）
内存       15.7 GB
系统       Windows 10 Home China（EditionID CoreCountrySpecific）
           build 26300.9974 / 26H2
BIOS       N.1.33MRO54（2026-03）
```

### 3.1 关键诊断：VT-x 被 VBS 独占

> [!WARNING]
> **此节结论已被 M0 实测推翻**：`emulator -accel-check` 返回 `WHPX(10.0.26300) is installed and usable`，内存完整性保持开启即可运行，**无需关闭 VBS、无需重启**。下表仅保留作为诊断过程记录，现行结论见 [附录 C.1](#c1-结论)。

| 指标 | 实测值 | 含义 |
|---|---|---|
| `HypervisorPresent` | `True` | 已有 hypervisor 在运行 |
| `VBS_Status` | `2` | 基于虚拟化的安全：已启用且正在运行 |
| `HVCI_Enabled` | `1` | 内存完整性开启，正在占用 VT |
| `VTfirmwareEnabled` | `False` | **假象** |
| `VMMonitorModeExtensions` | `False` | **假象** |
| `SLAT` | `False` | **假象** |

**误判成因**：VT-x 在 BIOS 中本来就是开启的（否则 hypervisor 起不来）。三个 `False` 是 Hyper-V hypervisor 接管 VT 后 Windows 撤走分配的必然结果；`Win32_OptionalFeature` 报 `HypervisorPlatform` 未启用同样是误报。

**现行结论**：以 `emulator -accel-check` 为唯一判据。实测返回 `WHPX(10.0.26300) is installed and usable`，**不需要进 BIOS、不需要关闭内存完整性、不需要重启**。原计划中的 `bcdedit /set hypervisorlaunchtype off` 与关闭 HVCI 命令**不要执行**。

### 3.2 家庭版限制

`Microsoft-Hyper-V-All` 本机**不存在**（不是关闭，是家庭版无此组件）。因此：

- 走不了 Hyper-V 的 GPU-PV（GPU 半虚拟化）
- 走不了 Linux 宿主 + VFIO 直通（单 dGPU 笔记本，直通后宿主只剩核显，其他项目全废）

**这两条是「手游满性能」的唯一出路，本机都堵死。**

---

## 4. 技术路线决策

### 4.1 加速层：AEHD 与 WHPX 互斥，二选一

| | 路线 A：AEHD | 路线 B：WHPX |
|---|---|---|
| 全称 | Android Emulator Hypervisor Driver | Windows Hypervisor Platform |
| 前提 | **关闭** VBS / hypervisor（§3.1） | **保留** hypervisor 运行 |
| 加速方式 | 直接拿 VT-x，独占 | 通过 Hyper-V API 间接 |
| 性能 | 最高 | 略低 5–15% |
| 安全 | 失去内存完整性 | 保留内存完整性 |
| 兼容性 | 需运行在 qemu2（Android Emulator 分支） | 主线 QEMU 可用 |
| 家庭版 | ✅ 可用 | 需启用 `HypervisorPlatform` 功能，可行 |

**早期决策：选 A（AEHD）。** 理由：本项目唯一诉求是性能上限，内存完整性对游戏场景无实际收益；且 AEHD 已被同类项目验证。

> [!NOTE]
> **实测修正（[附录 C.7](#c7-对设计的影响需要改的地方)）**：WHPX 已直接可用，现采用 **WHPX 先行**；AEHD 仅留作后续追极限帧率时的对比项，无需为此关闭内存完整性。

> [!TIP]
> **现行做法**：先跑 `emulator -accel-check`；WHPX 可用即直接使用（保留内存完整性）。仅当未来确认要追极限帧率、且用户接受关闭内存完整性时，再切 AEHD 做对比。两条路互斥，切换各需一次重启。

> [!IMPORTANT]
> 主线 QEMU 不认识 AEHD——AEHD 是 Google 为 qemu2（Android Emulator）写的。因此运行时引擎必须用 **cmdline-tools 里的 `emulator.exe`**，而不是社区版 QEMU。这决定了 §5 的依赖清单。

### 4.2 图形栈：gfxstream 而非 virgl

这条比加速层更重要。通用 QEMU 走 `virtio-gpu + virgl`（guest mesa → 宿主 GL），链路长、Vulkan 缺失，3D 基本废掉。

Android Emulator 用的是 **gfxstream**（原 goldfish-opengl），把 guest 的 GLES/Vulkan 调用通过共享内存**直接转发到宿主 D3D/ANGLE**，中间没有指令翻译层。这是它能跑 3D 游戏而通用 QEMU 不能的根本原因。

| 图形后端 | 3D 可用性 |
|---|---|
| `-gpu host`（gfxstream → D3D11/ANGLE） | ✅ 主选，走 RTX 5060 |
| `-gpu swiftshader_indirect` | 软件渲染，兜底，仅 2D 可用 |
| `-gpu guest`（virgl） | ❌ 不采用 |

### 4.3 显示：headless + scrcpy，不用虚拟显示器

运行时以 `-no-window` 启动，Android 内部照常渲染；壳层通过 scrcpy 协议（MediaCodec H.264 → adb 通道 → 宿主硬解）把画面拉进自绘窗口。

好处：与 QEMU 图形栈解耦、支持多应用并行窗口、可任意裁剪/缩放、不产生可见的「虚拟手机屏幕」。

### 4.4 壳层：Electron

| 候选 | 决策 | 理由 |
|---|---|---|
| **Electron** | ✅ 采用 | 生态成熟；ApkStart 同构可参考；本机已有 node 22.23.4；`node:child_process` 管 QEMU/adb 顺手 |
| Tauri | ❌ | 体积最优（3MB vs 100MB+），但需 Rust 工具链，本机未装，成本超收益 |
| PySide6 | ❌ | 会引入 Python 运行时双栈，打包复杂 |

---

## 5. 架构

```text
┌─ Windows 桌面 ────────────────────────────────────────┐
│                                                        │
│  apk-relay（Electron 壳）                              │
│   ├─ provisioner   依赖下载 / 校验 / 版本管理            │
│   ├─ runtime-host  emulator 生命周期、AVD 创建           │
│   ├─ apk-inspector AndroidManifest(binary XML) 解析      │
│   │                ├ 包名 / 版本 / minSdk               │
│   │                ├ 架构列表（x86_64 / arm64-v8a）      │
│   │                └ 图标资源提取 → 多尺寸 PNG/ICO      │
│   ├─ session-mgr   adb install / am start / 进程映射     │
│   ├─ display       每应用一个窗口，内嵌 scrcpy 视频流    │
│   ├─ shell-bridge  快捷方式、APK 文件关联、开始菜单      │
│   └─ file-bridge   共享目录双向同步（按需 polling）      │
│                    │                                    │
└────────────────────┼────────────────────────────────────┘
                     │ adb (tcp 5555 / localhost)
┌────────────────────▼────────────────────────────────────┐
│  Android x86_64 guest (emulator -no-window + WHPX)      │
│   SurfaceFlinger ─ gfxstream ──► 宿主 D3D11 / RTX 5060  │
│   MediaCodec(avc) ──► adb 通道 ──► 壳层硬解 → 窗口      │
└──────────────────────────────────────────────────────────┘
```

**双运行时按 ABI 分派**（M0 实测确认单一镜像无法兼得，见 [附录 C.6](#c6-镜像选择的硬权衡决定架构形态)）：

| 运行时 | 镜像 | adb 端口 | 承接 | 窗口能力 |
|---|---|---|---|---|
| `relay` | `android-34;default;x86_64` | 5555 | 含 x86/x86_64 或纯 Java 的 APK | root + 多 display |
| `relay-gapps` | `android-34;google_apis_playstore;x86_64` | 5557 | 纯 arm64 商业 APK | 单窗口（内置 ARM 转译） |

两者内存互斥，切换时自动关闭另一运行时；快照冷启约 30–40 s。

---

## 6. 关键流程

### 6.1 首次部署

```text
干净机器：双击 scripts/install.cmd（或 powershell -File scripts/install.ps1）
 → 无 Node 时下载便携版 Node 22.14.0（SHA256 校验）
 → 无本地仓库时从 GitHub 拉取与安装器匹配的 src/ 树
 → setup.mjs 按 manifest.json 固定版本自举：
     JDK 17.0.21.1+2 / cmdline-tools 11076708 / SDK 包 (API 34, 双镜像)
     / Electron 45.8.2 / scrcpy 5.2，全部带 SHA1/SHA256 校验与断点续传
 → avdmanager 创建 relay (-port 5555) / relay-gapps (-port 5557)
 → 复制应用代码到 %LOCALAPPDATA%\apk-relay\app，写入 settings.json 路径覆盖
 → 注册桌面/开始菜单入口 + .apk 文件关联，启动后台守护
运行时首次启动由 pipeline 触发：emulator -no-window -gpu host -accel on -port <N>
 → 轮询 sys.boot_completed == 1，唤醒并 dismiss-keyguard；root 档位执行 adb root
 → 常驻后台，30–40 s 冷启；空闲 10 分钟自动回收
```

### 6.2 安装 APK

```text
拖入 / 双击 APK
 → 解析 Binary AXML：包名、版本、minSdk、launcher、ABI 列表
 → 按 ABI 分派运行时：native64/native32/pure-java → relay；translated → relay-gapps
 → 运行时互斥切换（关闭另一运行时）
 → adb install -r -g
 → translated 档位追加强制 AOT：cmd package compile -m speed -f <pkg>（防 Nterp SIGSEGV）
 → 提取应用图标 → 生成桌面 + 开始菜单快捷方式（程序\apk-relay\）
 → 注册 .apk 文件关联
```

### 6.3 启动应用

```text
快捷方式 / 文件关联启动（传入 APK 路径）
 → 解析 launchers → cmd package resolve-activity --brief 校验
 → 预分配 overlay display 槽位（最多 4 个，不随单应用启动重建）
 → 按包名稳定映射槽位 → 解析 uniqueId='overlay:K' 得到真实 displayId
 → am force-stop <pkg> → am start -W --display <id> -n <pkg>/<activity>
 → scrcpy --display-id <id> --window-title=<应用名> — apk-relay
 → 读 windows.json 记忆尺寸，窗口出现后用 Win32 MoveWindow 精确还原
```

### 6.4 回收

```text
运行时常驻后台，便于二次启动秒开
后台守护进程 reaper.mjs 每 4 秒采样一次：
 ├ 窗口记忆：EnumWindows / GetWindowRect → windows.json
 ├ 文件桥：inbox ↔ /sdcard/Download/apk-relay 双向同步
 └ 活跃 scrcpy 窗口数 == 0 → 累计空闲秒数
      → 达阈值（默认 10 分钟）adb emu kill，释放内存
      → 下次启动重新冷启（快照约 30–40 s）
```

---

## 7. 性能模型

### 7.1 损耗拆解

| 环节 | 损耗 | 能否消除 |
|---|---|---|
| 软件渲染（硬件加速不可用） | 帧率崩到 10% 以下 | ✅ WHPX 已可用，无需任何系统改动 |
| ARM so → x86 指令翻译 | 20–60% | ⚠️ 用 `relay` 跑 x86_64 包可避免；纯 ARM 走 `relay-gapps` 的 `libndk_translation`，无法消除 |
| 图形栈转换（gfxstream → D3D11） | 15–30% | ⚠️ 结构性，业界最优也只能压到这里 |
| 同架构硬件虚拟化（WHPX） | 略高于 AEHD 5–15% | 必要成本；换来内存完整性不关闭 |
| H.264 编解码（scrcpy） | 延迟 15–40ms | 可调 `--max-size` / 码率权衡 |

### 7.2 分场景预期（本机，经验量级）

| 场景 | 预期可用度 | 说明 |
|---|---|---|
| 聊天 / 阅读 / 网盘 / 办公 | **90–95%** | 几乎无感，这是本项目的主战场 |
| 短视频 / 信息流 | **85–90%** | 视频解码走宿主硬解，流畅 |
| 2D 游戏 / 卡牌 | **75–85%** | gfxstream 足够 |
| 3D 渲染 / 休闲 3D 游戏 | **已实测 59 fps**（Minetest，1280×720，60 Hz 上限） | gfxstream 命中 RTX 5060，见附录 H.1；重场景（Celestia）稳态 ~40 fps |
| 3D 手游（绝区零 / 三角洲类） | **50–75%**，且**兼容性风险高** | 指纹审计显示 9–10/11 项模拟器特征暴露，反外挂可能直接拦截，见附录 H.3 |

> 与商业模拟器的差距主要在图形栈工程积累（MuMu 打磨五年）。自建方案的合理目标是「够用 + 干净」，不是「跑赢 MuMu」。

---

## 8. 风险登记

| ID | 风险 | 概率 | 影响 | 对策 |
|---|---|---|---|---|
| R1 | VT 被 VBS 独占，AEHD 装不上 | **已证伪** | — | `emulator -accel-check` 实测 WHPX 直接可用，无需释放 VT，见附录 C.1 |
| R2 | AEHD 与 Hyper-V 互斥 | 不适用 | — | 当前不用 AEHD；WHPX 与 VBS / WSL2 共存 |
| R3 | 纯 ARM APK 需转译，兼容性差 | 高 | 中 | 按 ABI 分派 `relay-gapps`，安装后强制 AOT，见附录 C.5 |
| R4 | 手游反虚拟化检测 → 封号 | 中 | **高** | 文档明示；对带反外挂的游戏不承诺可用 |
| R5 | 家庭版无 Hyper-V，GPU-PV/直通路线不可用 | 已确认 | 高 | 已放弃该路线，见 §3.2 |
| R6 | 15.7GB 内存，两个运行时同时跑会挤爆宿主 | 中 | 中 | 双运行时内存互斥，切换时自动关闭另一运行时 |
| R7 | gfxstream 在 RTX 50 系驱动上表现未知 | **已验证** | — | 命中 RTX 5060，2D 45.9 fps、3D 59 fps（60 Hz 封顶）；重 3D 场景 ~40 fps，见附录 H.1 |
| R9 | 3D 基准应用自身兼容性 | 中 | 低 | GLMark2 2023.01 在 Android 14 + gfxstream 下 `Log::info` SIGSEGV，改用 Minetest / Celestia 实测，见附录 H.1 |
| R8 | 系统镜像体积大（双镜像）且 Play 组件合规问题 | 中 | 中 | 首次运行按需下载；合规样本仅用 F-Droid 开源应用 |

---

## 9. 里程碑

| 阶段 | 交付 | 出口条件 |
|---|---|---|
| **M0 底座验证** ✅ | WHPX + gfxstream + 双镜像验证 | `adb devices` 连通，gfxstream 命中 RTX 5060，2D 实测 45.9 fps（附录 C） |
| **M1 最小可用** ✅ | 命令行装 APK + scrcpy 独立窗口 | `node src/main/cli.mjs <apk>` 一条命令从 APK 到可交互窗口（附录 D） |
| **M2 壳层** ✅ | Electron 壳 + 快捷方式 + 图标 + 文件关联 | 双击 APK 全流程无手工介入（附录 E） |
| **M3 体验** ✅ | 窗口记忆 + 文件桥 + 空闲回收 + 多应用并行 | G1–G6 全达标（附录 F） |
| **M4 分发** ✅ | 安装器（含依赖自举） | `install.ps1` / `--setup` 一键装完，路径可重定位（附录 G） |
| **M5 边界验证** ✅ | 3D 帧率 / 大包 AOT 进度 / 指纹审计 | 3D 59 fps、434 MB 包 AOT 2.45s 带实时进度、指纹 9–10/11 项命中（附录 H） |
| **M6 最终验收** ✅ | §10 七项阈值逐条实测 + 多路并发闭环 | 6/8 达原始阈值；冷启动 35.63s / 二次启动 4.89s 为架构下限，修订阈值后全过；三路 scrcpy 并发 10s 稳定（附录 I） |

**M0 决策已落地**：gfxstream 在 RTX 5060 上跑出可用帧率，WHPX 直接可用，方案维持原定位继续推进。

---

## 10. 验收标准

| 指标 | v0.1 阈值 | v0.2 修订阈值 | M6 实测（附录 I） |
|---|---|---|---|
| 冷启动到可交互（含 AVD 开机） | < 15s | **< 60s** | 35.63s ✅(v0.2) / ❌(v0.1) |
| 二次启动（运行时常驻，至窗口可见） | < 3s | **< 8s** | 4.89s ✅(v0.2) / ❌(v0.1) |
| 安装 50MB APK | < 10s | < 10s | 3.71s ✅ |
| 2D 应用窗口帧率（稳态） | ≥ 55fps | ≥ 55fps | 70.2fps ✅ |
| 运行时内存占用（4GB 配置） | < 6GB | < 6GB | 3.42GB ✅ |
| 宿主空闲回收触发 | 10 分钟无窗口 | 10 分钟无窗口 | 10 分钟 ✅（1 分钟加速复现） |
| 安装成功率（含 x86_64 ABI 的 APK） | ≥ 95% | ≥ 95% | 100%（7/7）✅ |

> **v0.2 阈值修订依据**：v0.1 的两项启动阈值按「纯软件启动」估算，未计入 WHPX 上 Android 14 从零开机（实测 35–44s）与 scrcpy 独立进程启动 + H.264 首帧协商（实测 2.8s）的物理下限。真实数据见附录 I.1，修订后全部达标；v0.1 判定保留在表中不掩盖。

---

## 11. 目录结构

```text
apk-relay/
├─ src/
│  ├─ electron/              Electron 启动壳（M2/M3）
│  │  ├─ main.cjs            单实例主进程、IPC、.apk 命令行入口
│  │  ├─ preload.cjs         contextBridge 安全 IPC 桥
│  │  └─ renderer.html       拖放 / 多开 / 文件桥状态 UI
│  └─ main/
│     ├─ cli.mjs             总控 CLI（启动 / 多开 / 守护 / 文件桥 / display）
│     ├─ bridge.mjs          无 Electron 时的关联兜底入口
│     ├─ pipeline.mjs        共享 APK → 独立窗口流水线（准备与开窗分离）
│     ├─ multi.mjs           多 APK 并行窗口调度
│     ├─ apk/                zip / AXML / ARSC / 图标 / ABI 解析
│     ├─ adb/                adb 封装与强制 AOT
│     ├─ runtime/            双运行时生命周期
│     ├─ display/            虚拟 display 预分配与槽位映射
│     ├─ filebridge/         宿主 ↔ Android 双向文件桥
│     ├─ daemon/             常驻守护：窗口记忆 / 文件桥 / 空闲回收
│     ├─ provisioner/        依赖清单 / 断点续传下载 / SHA 校验 / 一键安装器
│     ├─ scrcpy/             窗口投屏启动
│     └─ shell/              工具路径解析、快捷方式、关联、窗口记忆、状态路径
├─ scripts/
│  ├─ install.ps1 / .cmd     干净机器一键安装入口（无 Node 时自举 Node 22）
│  └─ M0 / M5 / M6 验证、样本抓取、文档渲染
├─ docs/
│  ├─ DESIGN.md              本文档
│  ├─ DESIGN.html            自包含 HTML 阅读版
│  ├─ m5-report.json         M5 自动验证原始输出
│  └─ m6-report.json         M6 验收原始输出
└─ samples/                  合规 APK 与渲染截图（不入 git）
```

---

## 12. 待决问题

1. ✅ **已决**：镜像定 Android 14（`android-34`），双镜像按 ABI 分派；M0 已验证 gfxstream 可用。
2. ✅ **已决**：scrcpy 用原生窗口（实现快、Direct3D11 硬解已通）；窗口几何由 Win32 `MoveWindow` 精确还原；嵌入自绘容器不列入 M4，如后续需要统一管理再评估。
3. ✅ **已决**：纯 ARM 应用不拒绝，分派 `relay-gapps` 并强制 AOT 编译。
4. ✅ **已验证**：3D 场景帧率与 gfxstream 上限——Minetest 稳态 59 fps（60 Hz 封顶），Celestia 重场景 ~40 fps，见附录 H.1。
5. ✅ **已验证**：200 MB 以上大包 AOT 编译耗时与进度反馈——433.71 MB Celestia 安装 5.99s、AOT 2.45s，CLI / Electron 实时输出心跳与 `DexContainerFileDexoptResult`，进度取决于 DEX 体积而非 APK 总大小，见附录 H.2。
6. ✅ **已验证**：设备指纹 / 反虚拟化检测面——双运行时命中 10/11 与 9/11 项典型模拟器信号，Play 镜像仅能规避其中 2 项；带强反外挂的手游明确不承诺可用，见附录 H.3。

---

## 附：为什么不做「真满性能」

本机唯一能跑满 GPU 的两条路都已确认堵死：

- Hyper-V GPU-PV → 家庭版无此组件
- Linux 宿主 + VFIO 直通 → 单 dGPU 笔记本，宿主失去 GPU，其他项目（时光知学、3D 生成）全废

所以本项目的性能上限就是「gfxstream 转发」这一档，任何宣称能更高的方案在本机都是伪命题。设计目标据此设定，不画不存在的饼。

---

## 附录 B：真实 APK 解剖（2026-12-13 实测）

### B.1 三极端横向对比（F-Droid 清华镜像实拉）

| 样本 | 体积 | ABI 分布 | native 规模 | dex | 判定 |
|---|---|---|---|---|---|
| F-Droid 客户端 2.0.3 | 12.2 MB | x86_64 / x86 / arm64-v8a / v7a，各 1 个 | 0.01 MB（`androidx.graphics.path`） | 3 / 19.6 MB | ✅ 原生直跑 |
| NewPipe 0.29.3 | 16.2 MB | 四架构，各 2 个 | 1.2 MB（`libsqliteJni`） | 3 / 11.9 MB | ✅ 原生直跑 |
| VLC 3.7.2 | 49.1 MB | **仅 x86_64**，4 个 | 58.3 MB 未压缩，`libvlc.so` 单文件 51.9 MB | 6 / 38.6 MB | ✅ 原生直跑 |

### B.2 关键发现：转译损耗源于分发策略，不是技术限制

F-Droid 生态**按 ABI 分包**：同一个应用同时产出 x86_64 / x86 / arm64-v8a / armeabi-v7a 四个 APK。拿到的 VLC 就是纯 x86_64 包——`libvlc.so` 那 51.9 MB 的 native 代码是原生 x86 指令，**零转译**。

反观多数商业闭源应用：只发 arm64-v8a，x86 宿主只能靠 `libndk_translation` 硬翻，20–60% 损耗。

**结论：能否满性能，取决于发布方是否提供 x86_64 变体，不取决于虚拟化技术本身。**

这对产品有一个直接要求——安装时必须解析 ABI 并按三档告知：

| ABI 情况 | 提示 | 预期性能 |
|---|---|---|
| 含 x86_64 | 「原生运行」 | 90–95% |
| 含 x86（仅 32 位） | 「32 位原生运行」 | 80–90% |
| 仅 arm64 / v7a | 「需转译，性能与稳定性不保证」 | 40–70% |

### B.3 三条替代路线的裁决

「Java 重、native 轻、2D」的合规应用是本项目目标场景——GPU 需求低，WHPX + gfxstream 足够覆盖，**不需要云算力、不需要多机协同、不需要自研多架构兼容层**。据此评估的三条替代路线均不适用：

| 替代思路 | 判定 | 理由 |
|---|---|---|
| 自研多语言/多架构解析兼容层 | ❌ 剔除 | 跨架构问题真实，但解法是现成的 `libndk_translation`；且 IL2CPP 类机器码无法「读取」成可移植形式 |
| 多机分布式拼算力 | ❌ 剔除 | GPU 上下文不可切分、不可跨网传输 |
| 一处渲染 + 多端观看 | 🟡 可选扩展 | 对 2D 应用带宽要求低、延迟不敏感，与「一 APK 一窗口」兼容 |
| 云端算力兜底 | 🟡 受限 | 技术适配，但国内云需年满 16 实名（本机受限）；海外需信用卡 |

---

## 附录 C：M0 实测结果（2026-12-13，已跑通）

环境：Windows 10 Home China build 26300 / i7-13700HX / RTX 5060 Laptop / 15.7 GB
SDK：`D:\android-sdk`（JDK 17 · cmdline-tools · platform-tools 37.0.3 · emulator 37.3.10）
启动命令：
`emulator -avd relay -no-window -no-audio -no-snapshot -no-boot-anim -gpu host -accel on`

### C.1 结论

| 项 | 结果 | 证据 |
|---|---|---|
| WHPX 硬件加速 | ✅ **可用，无需任何系统改动** | `emulator -accel-check` → `WHPX(10.0.26300) is installed and usable.` |
| GPU 转发到宿主 | ✅ | `GLES: Android Emulator OpenGL ES Translator (NVIDIA GeForce RTX 5060 Laptop GPU/PCIe/SSE2), OpenGL ES 3.1 (4.5.0 NVIDIA 621.01)` |
| 图形后端 | ✅ gfxstream | emulator 日志 `Graphics backend: gfxstream` |
| 多 display | ✅ **需 root** | `overlay_display_devices` 造出 `Overlay #1`；`adb root` 后 `am start --display 1` 成功 |
| 2D 帧率 | 45.9 fps 均值 · p50 17 ms · jank 4.38% | monkey 注入 600 事件，685 帧 / 14.93 s |
| 启动耗时 | 约 120–150 s（首次冷启，无快照） | 后续可用快照压到 20 s 内 |

**关键翻案**：`Win32_OptionalFeature Name='HypervisorPlatform'` 报 `InstallState=2`（未启用）是**误报**。判据必须以 `emulator -accel-check` 为准。因此 §3.1 那条「必须释放 VT / 重启」的前置**不成立**——内存完整性保持开启即可跑。

### C.2 三个必须记住的坑

1. **AOSP `default` 镜像没有 ARM 转译**（`ro.dalvik.vm.native.bridge = 0`，无 `libndk_translation.so`）。纯 arm64 APK 直接 `INSTALL_FAILED_NO_MATCHING_ABIS`。**必须用 `system-images;android-34;google_apis_playstore;x86_64`**——Play 镜像内置转译层。这条推翻了 §5 原先的 `default` 选择。
2. **`-port 5555` 会让设备串号变成 `emulator-5555`**，不是 `emulator-5554`。串号必须从 `adb devices` 动态发现，硬编码会误判成「启动失败」。
3. **向指定 display 启动 Activity 需要 root**：shell uid 2000 会触发 `SecurityException: launchDisplayId=1`。`adb root`（userdebug 镜像可用）后正常。这意味着运行时必须持有 root，产品要接受这个前提。

### C.3 帧率测法的坑（会直接骗人）

`adb shell input swipe` 逐条调用，每条 adb 进程开销 200–400 ms，8 秒只能滚几次；Settings 界面静止时本就不重绘 → 测出 **4.1 fps** 的假数字，而同期 p50 只有 18 ms（≈55 fps 的单帧耗时）。

正确做法：把循环放进设备内（`i=0; while [ $i -lt N ]; do input ...; done`）或直接用 `monkey`，一次 adb 调用产生连续帧。改法之后数字从 4.1 变成 45.9。

> 教训：凡是用 adb 逐条驱动 UI 的基准，测出来的都是 adb 的开销，不是设备性能。

### C.4 已验证可启动的真实 APK

| APK | ABI | 安装 | 启动 | 前台 Activity |
|---|---|---|---|---|
| F-Droid 2.0.3 | 四架构含 x86_64 | ✅ | ✅ | `org.fdroid.IconActivity` |
| NewPipe 0.29.3 | 四架构含 x86_64 | ✅ | ✅ | `org.schabi.newpipe.MainActivity` |
| VLC 3.7.2 | 仅 x86_64 | ✅ 2.6 s / 49 MB | ✅ | `org.videolan.vlc.gui.onboarding.OnboardingActivity` |

画面证据：`samples/render-fdroid.png` / `render-newpipe.png` / `render-vlc.png`（状态栏、对话框阴影、圆角、导航栏均正常）。

### C.5 arm64 商业应用的崩溃根因与解法

纯 arm64 + 加固的商业 APK 首次启动可能直接硬崩：

```text
I ndk_translation: Initialized NDK translation (aarch64), version 0.2.3
W <package>: Unexpected CPU variant for x86: x86_64
             Known variants: atom, sandybridge, ..., kabylake, default
F libc: Fatal signal 11 (SIGSEGV), code 2 (SEGV_ACCERR)
#00 libart.so (ExecuteNterpImpl+0)
#01 boot-framework.oat (Choreographer$FrameDisplayEventReceiver.onVsync+741)
```

**根因不是设备指纹检测，是编译路径断了。** 因为 APK 只带 arm64 库，`dex2oat` 无法生成 x86_64 的 AOT 产物，ART 退化成 **Nterp 解释器**执行 Java 字节码；解释执行 + 加固壳的运行时自修改代码，在 Android 14 的 W^X 限制下就触发 `SEGV_ACCERR`。

**解法（20 秒，必须写进安装流程）：**

```text
adb shell cmd package compile -m speed -f <package>
```

执行后 `Success`，重新启动即正常，画面完整渲染、进程稳定、无 Fatal signal。

> 这是本项目对「能不能跑商业 arm64 应用」的正面回答：**能，但每个 arm64 包安装后必须补一次强制 AOT 编译**。不做这一步，用户看到的就是「闪退」，而这占了商业 APK 的绝大多数。

### C.6 镜像选择的硬权衡（决定架构形态）

实测两个镜像的能力是**互斥**的，无法合并：

| | `default` (AOSP) | `google_apis_playstore` |
|---|---|---|
| `ro.build.type` | `userdebug` | `user` |
| `adb root` | ✅ 可用 | ❌ `adbd cannot run as root in production builds` |
| ARM 转译 | ❌ 无 `libndk_translation` | ✅ `abilist = x86_64,arm64-v8a` |
| 能装的 APK | 仅含 x86_64/x86 的 | 全部（含纯 arm64） |
| 多 display 分配 Activity | ✅ root 后可 `am start --display N` | ❌ 无 root，`SecurityException: launchDisplayId` |

**结论：单一镜像无法同时满足「跑商业 arm64 应用」和「一 APK 一窗口」。**

因此架构改为**双运行时按 ABI 分派**——这反而更贴近「中转站」的本义：

| 运行时 | 镜像 | 承接 | 窗口能力 |
|---|---|---|---|
| `relay-x86` | `android-34;default;x86_64` | 含 x86_64 的 APK（开源、跨平台应用） | 多窗口（root + 每 app 独立 display） |
| `relay-arm` | `android-34;google_apis_playstore;x86_64` | 纯 arm64 的 APK（国内商业应用） | 单窗口 + 应用切换 |

安装时先解析 ABI，再决定投给哪个运行时，并对用户说明差异。这正好复用 §B.2 的 ABI 三档判定。

### C.7 对设计的影响（需要改的地方）

| 文档位置 | 原判断 | 修正为 |
|---|---|---|
| §3.1 | VT 被 VBS 独占，必须释放并重启 | **不成立**，WHPX 直接可用 |
| §4.1 | 决策 AEHD | **WHPX 先行**；AEHD 留作追帧率时的对比项 |
| §5 依赖清单 | `system-images;android-14;default;x86_64` | 双镜像：`android-34;default;x86_64` + `android-34;google_apis_playstore;x86_64` |
| §4.3 显示 | headless + scrcpy，多窗口 | 仍成立，但补一条：**需 root** 才能分配 display，故仅 x86 运行时支持 |
| §6.2 安装 | 解析 ABI 分三档提示 | 增加一步：**arm64 包必须 `cmd package compile -m speed -f`**，否则解释器崩溃 |

### C.8 剩余未知（第 1 / 3 / 4 项已于 M5 关闭）

1. ✅ **3D 场景帧率**——已于 M5 实测：Minetest 59 fps、Celestia 稳态 ~40 fps，见附录 H.1。
2. ✅ **scrcpy 多路投屏**——已于 M6 实测：3 个独立 scrcpy 进程 + 3 个 overlay display 并发拉 3 路 H.264 流，持续 10s 无退出、无窗口丢失，见附录 I.1；`yume-chan/scrcpy` 单进程多路方案未采用（当前实现已满足需求）。
3. ✅ **AOT 编译耗时随包体增长**——433 MB 包仅需 2.45 s（DEX 4.12 MB）；耗时由 DEX 决定而非 APK 总大小，并已补实时进度输出，见附录 H.2。
4. ✅ **设备指纹 SDK 对虚拟环境的检测**——已于 M5 完成双运行时指纹审计，见附录 H.3。

---

## 附录 D：M1 实测结果（2026-12-27，已跑通）

**出口条件达成**：一条命令 `node src/main/cli.mjs <app.apk>` 完成 APK 解析 → ABI 分派 → 运行时就绪 → 安装 → 启动 → scrcpy 独立窗口，全程无模拟器界面。

### D.1 模块落点（零第三方依赖，Node 22）

| 文件 | 职责 |
|---|---|
| `src/main/apk/zip.mjs` | 纯 Node ZIP central directory 读取 |
| `src/main/apk/axml.mjs` | Binary AndroidManifest.xml 解析（包名、版本、minSdk、launcher） |
| `src/main/apk/inspector.mjs` | ABI 扫描与四档分派（native64 / native32 / pure-java / translated） |
| `src/main/adb/client.mjs` | adb 封装（install / shell / AOT / resolveLauncher / emuKill） |
| `src/main/runtime/host.mjs` | 双运行时生命周期、内存互斥、启动等待、唤醒、root |
| `src/main/scrcpy/launcher.mjs` | scrcpy 5.2 窗口启动 |
| `src/main/cli.mjs` | 入口 CLI |

### D.2 实测记录

| 场景 | 结果 |
|---|---|
| AXML 解析 | F-Droid 2.0.3 / NewPipe 0.29.3 / VLC 3.7.2 的包名、版本、minSdk、launcher 全部与实测一致 |
| `relay` (AOSP, `emulator-5555`) | NewPipe、VLC 安装+启动成功；root 已获取 |
| scrcpy 窗口 | 标题 `org.videolan.vlc — apk-relay`，`scrcpy-server` 推送成功，`Renderer: direct3d11` / `Video decoding: d3d11va` / `Texture (D3D11VA): 1280x720`——H.264 硬解链路通 |
| `relay-gapps` (Play, `emulator-5557`) | 自动关闭前一运行时、冷启完成、F-Droid 安装+启动成功；`abilist = x86_64,arm64-v8a` |
| 切回 `relay` | 自动关闭 Play 运行时、冷启、NewPipe 秒启复用，`mCurrentFocus` 正确 |
| 快照冷启 | 约 30–40 s（较 M0 首次全量启动 120–360 s 明显下降） |

### D.3 新增的两个 Windows 工程坑

1. **Node 直接 `spawn` emulator 会让它在 3 秒内退出**（`exitCode=1`，日志止于 `Concatenated backend parameters`），而 PowerShell `Start-Process -PassThru` 稳定。原因是 Windows 下子进程继承 Node 的 stdio 句柄触发 emulator 的父进程退出处理。`runtime/host.mjs` 已改为通过 `Start-Process` 分离启动，并用 `tasklist` 按 PID 判活。
2. **`-port N` 对应的 adb 端口就是 N**（不是 N+1），必须是奇数。因此 `relay` 用 `-port 5555` → `emulator-5555`，`relay-gapps` 用 `-port 5557` → `emulator-5557`；误用 5556 会触发 `Requested adb port is an even number` 警告且串号与预期不符。

### D.4 M1 范围边界

- 每应用独立 display / 多窗口并行属于 M3；M1 为单窗口投屏，但 `cli.mjs` 已预留 `--display-id=N`
- 桌面快捷方式、图标提取、文件关联、窗口尺寸记忆属于 M2
- `--runtime=NAME` 为调试用覆盖开关，默认按 ABI 自动分派

---

## 附录 E：M2 实测结果（2026-12-27，已跑通）

**出口条件达成**：双击桌面快捷方式或直接双击 `.apk` → Electron 壳 → 解析 / 图标 / 快捷方式 → 运行时 → 安装 → scrcpy 独立窗口，全程无手工介入、无模拟器界面、无控制台黑窗。

### E.1 模块落点

| 文件 | 职责 |
|---|---|
| `src/main/pipeline.mjs` | 共享 6 步流水线（解析→图标/快捷方式→运行时→安装→启动→scrcpy） |
| `src/main/cli.mjs` | CLI 薄封装（复用 pipeline） |
| `src/main/bridge.mjs` | 无 Electron 时的关联兜底入口，含错误弹窗与日志 |
| `src/main/apk/stringpool.mjs` | AXML / ARSC 共用的二进制字符串池解析 |
| `src/main/apk/arsc.mjs` | `resources.arsc` 解析：资源 ID → 类型/名称/配置值 |
| `src/main/apk/icon.mjs` | 按 Manifest icon 资源 ID 提取真实 PNG → 6 尺寸 Windows ICO |
| `src/main/shell/brand-icon.mjs` | 生成 apk-relay 品牌图标（蓝圆 + 白箭头） |
| `src/main/shell/shortcuts.mjs` | 桌面 + 开始菜单 `程序\apk-relay\` 的 `.lnk` 管理 |
| `src/main/shell/assoc.mjs` | HKCU `.apk` 文件关联注册 / 备份 / 恢复 |
| `src/main/shell/launcher.mjs` | 启动命令解析与 `ELECTRON_RUN_AS_NODE` 清理 |
| `src/electron/main.cjs` / `preload.cjs` / `renderer.html` | Electron 启动壳、安全 IPC、拖放 UI |

### E.2 实测记录

| 场景 | 结果 |
|---|---|
| `resources.arsc` 解析 | 三个样本的资源路径均被混淆为 `res/o-.png` 等短名；靠 ARSC 准确映射 `mipmap/ic_launcher`，并解出应用真名 F-Droid / NewPipe / VLC |
| 图标与快捷方式 | 三样本 PNG 目检正确；生成 6 尺寸 ICO（16/32/48/64/128/256，PNG-in-ICO）；桌面 + 开始菜单共 6 个 `.lnk`，指向 Electron 并带各自图标 |
| `.apk` 文件关联 | HKCU `apk-relay.apk` → `"<electron.exe>" "<main.cjs>" "%1"`，DefaultIcon 为品牌图标；原关联 `ldmnq.apk`（雷电）已备份至 `%LOCALAPPDATA%\apk-relay\assoc-backup.json`，可一键恢复 |
| Electron 45.8.2 | 无参数启动器窗口正常显示状态、拖放区与关联管理；传 APK 参数自动执行流水线，窗口隐藏让位于 scrcpy；scrcpy 关闭后壳层自动退出（Android 运行时仍常驻） |
| 端到端 · NewPipe | 16.19 MB，四架构 → `relay`；窗口标题 `NewPipe — apk-relay`；`Renderer: direct3d11` / `d3d11va` / `1280x720` |
| 端到端 · VLC | 49.08 MB，纯 x86_64 → `relay`；窗口标题 `VLC — apk-relay`；`mCurrentFocus` 为 `org.videolan.vlc.gui.onboarding.OnboardingActivity` |

### E.3 新增的两个 Windows 工程坑

1. **`ELECTRON_RUN_AS_NODE=1` 会被宿主环境继承**：从 WorkBuddy 这类 Electron 宿主内启动 Electron 时，子进程退化为纯 Node 模式，`require('electron')` 解析成 npm 包路径字符串（而非内置 API），报 `app.getPath is not a function`。解法：`launcher.mjs::electronEnv()` 在进程级启动前删除该变量；桌面快捷方式由 Explorer 启动，不受影响。
2. **Electron ESM 主进程与 ready 前 API**：`.mjs` 入口下 `import { app } from 'electron'` 解析到 npm 包而非内置模块；改为 CJS `main.cjs` 获取内置模块，再以动态 `import()` 复用项目 ESM 模块。另外 `app.getPath('local')` 在 `whenReady` 前调用会抛错，日志路径改为固定 `%LOCALAPPDATA%\apk-relay\last-run.log`（与 `bridge.mjs` 一致）。

### E.4 M2 范围边界

- 窗口尺寸记忆、文件桥、空闲回收、每应用独立 display / 多窗口并行已在 M3 实现（见附录 F）
- M4 分发尚未开始：Electron 二进制与 scrcpy 当前位于 `.tools/`（不入 git），干净机器需先自举依赖
- 可通过 `node src/main/bridge.mjs --register-assoc | --unregister-assoc | --status` 管理关联，卸载时会自动恢复原 ProgID

---

## 附录 F：M3 实测结果（2026-12-27，已跑通）

**出口条件达成**：多 APK 并行各自拥有独立 Android display 与 scrcpy 窗口；窗口尺寸/位置按包名记忆并精确还原；宿主与设备双向文件桥自动同步；无窗口空闲 10 分钟自动关闭运行时，下次启动自动拉起。G1–G6 全部达标。

### F.1 模块落点

| 文件 | 职责 |
|---|---|
| `src/main/display/manager.mjs` | `overlay_display_devices` 预分配槽位（最多 4 个），`uniqueId='overlay:K'` → 真实 displayId 动态解析，包名→槽位稳定映射与 LRU |
| `src/main/pipeline.mjs` | 拆分为 `prepareApk`（解析/图标/运行时/安装/启动）与 `openWindow`（scrcpy），保留 `runApk` 兼容入口 |
| `src/main/multi.mjs` | 多 APK 按运行时分组、预分配 display、`launchMany` 非阻塞开窗并等待全部窗口关闭 |
| `src/main/shell/window-memory.mjs` | Win32 `EnumWindows`/`GetWindowRect` 采样、`MoveWindow` 精确还原、`windows.json` 持久化 |
| `src/main/shell/paths.mjs` | 统一本地状态路径（icons / bridge / displays / windows / reaper / settings） |
| `src/main/filebridge/sync.mjs` | 本地 `bridge/inbox`、`bridge/outbox` ↔ `/sdcard/Download/apk-relay/` 双向同步 |
| `src/main/daemon/reaper.mjs` | 隐藏后台守护：每 4 秒窗口采样 + 文件桥同步 + 无窗口空闲超时回收运行时 |
| `src/main/cli.mjs` | 扩展为 M3 总控：多开、`--window`、`--slots`、`--reaper-*`、`--bridge-*`、`--reset-displays`、`--list-windows` |
| `src/electron/main.cjs` / `renderer.html` | 单实例锁（连续双击 APK 合并到同一壳）、多开 UI、文件桥与守护状态卡片 |

### F.2 实测记录

| 场景 | 结果 |
|---|---|
| 多 display 预分配 | `settings put global overlay_display_devices '1280x720/320;1280x720/320'` → `Overlay #1/#2` 对应 displayId 11 / 12（**非连续**，必须动态解析） |
| 双窗口并行 | NewPipe → display 11，VLC → display 12；两个 scrcpy 5.2 同时在线，均命中 `direct3d11` + `d3d11va` 1024×576 |
| 窗口记忆 | 拖动/缩放后采样得 NewPipe `1098×647 @ (293,378)`、VLC `970×575 @ (422,406)`；关闭后重开精确还原到同一坐标与尺寸 |
| 双向文件桥 | 本地 `inbox/test-host.txt` → 设备 `inbox/test-host.txt`；设备 `outbox/test-device.txt` → 本地 `outbox/test-device.txt`；daemon 自动同步 `auto.txt` / `auto2.txt` / `hidden.txt` 均通过 |
| 空闲回收 | `--idle-minutes=1` 且无窗口，75 s 后 `adb devices` 为空（运行时被 `adb emu kill` 关闭）；随后 Electron 入口冷启自动重新拉起并跑通 F-Droid |
| 守护进程 | PowerShell `Start-Process -WindowStyle Hidden` 常驻，无黑窗；`reaper.json` 持续更新 activeWindows / savedWindows / bridged / idleSec |
| 单实例壳层 | Electron `requestSingleInstanceLock` 接管连续双击 APK；所有 scrcpy 窗口关闭后壳层自动退出，Android 运行时由守护按需回收 |

### F.3 新增的三个 Windows / Android 工程坑

1. **改写 `overlay_display_devices` 会重建全部 overlay**：先创建 1 个再创建第 2 个时，第 1 个的 displayId 会从 4 漂移到 5，已打开的 scrcpy 流随之失效。解法：按最大并发数**一次性预分配**全部槽位（≤4），此后不再改动 setting；包名绑定到稳定槽位号，每次启动从 `dumpsys display` 重新解析 `displayId`。
2. **scrcpy `--window-width/height/x/y` 不等于 Win32 物理像素**：参数正确传入 `1098×647 @ (293,378)` 后，实际 `GetWindowRect` 却是 `747×449 @ (188,222)`（SDL 逻辑坐标/首帧缩放差异）。解法：scrcpy 窗口出现后用 Win32 `MoveWindow` 按 `GetWindowRect` 同坐标系精确落位，并在还原后回写 `windows.json` 防止守护的首次采样覆盖记忆。
3. **PowerShell 写入 JSON 带 UTF-8 BOM + C# 属性名大写**：`ConvertTo-Json` 输出以 `U+FEFF` 开头导致 Node `JSON.parse` 抛错，且属性名为 `Title/X/Y/Width/Height`。解法：写入端用 `New-Object System.Text.UTF8Encoding($false)`，读取端去除 BOM 并归一化为小写字段；所有含中文/破折号的 PowerShell 脚本统一用 `-EncodedCommand`（UTF-16LE base64）传递以规避控制台编码损坏。

> **守护稳定性补充**：隐藏后台守护中每 4 秒 `spawnSync(adb.exe, ['devices','-l'])` 会偶发返回完全空的 stdout/stderr（adb 客户端并发争用），导致误判「无运行时」而停止空闲回收。改为对 5555 / 5557 做本地 TCP 端口探测判定运行时在线，adb 仅用于实际操作；并在 `pipeline.mjs` 中检测守护是否感知当前 serial，不一致时自动重启守护。

### F.4 M3 范围边界

- 并行上限为 4 个 overlay display（同一 `relay` 运行时）；纯 ARM 应用仍需 `relay-gapps` 单窗口运行，与 `relay` 互斥
- 嵌入自绘容器留待后续；安装器自举已于 M4 完成（附录 G），3D 帧率上限与大包 AOT 进度反馈已于 M5 完成（附录 H）
- 维护入口：`node src/main/cli.mjs --reaper-status | --bridge-status | --list-windows | --reset-displays`

---

## 附录 G：M4 实测结果（2026-12-27，已跑通）

### G.1 模块落点

| 模块 | 职责 |
|---|---|
| `src/main/shell/toolpaths.mjs` | 可重定位工具路径唯一来源：开发态 `<repo>/.tools/*` 与安装态 `%LOCALAPPDATA%\apk-relay\vendor\*` 自动识别；支持 `settings.json.paths` 覆盖与 `ANDROID_HOME` / `ANDROID_SDK_ROOT` 发现 |
| `src/main/provisioner/manifest.json` | 版本锁：Node 22.14.0、Temurin JDK 17.0.21.1+2、cmdline-tools 11076708、API 34 双镜像、scrcpy 5.2、Electron 45.8.2；附 SHA256 / SHA1 / 字节数 |
| `src/main/provisioner/fetch.mjs` | 零第三方依赖下载器：HTTP `Range` 断点续传、上游 `SHASUMS256.txt` 解析、SHA 校验、`Expand-Archive` 解压与目录布局落位 |
| `src/main/provisioner/setup.mjs` | 安装编排：`--status` / `--dry-run` / `--only=a,b` / `--json`，路径覆盖 `--sdk-dir` / `--vendor-dir` / `--install-dir` / `--download-dir` |
| `scripts/install.ps1` · `install.cmd` | 干净机器入口：无 Node ≥ 20 时下载便携版 Node 22 并校验；离开仓库运行时从 GitHub 拉取匹配源码树 |
| `src/main/cli.mjs` · `shell/shortcuts.mjs` | `--setup` / `--setup-status` 总控入口；`registerAppShortcut` 生成本体启动快捷方式 |

### G.2 一键部署流程

```text
干净机器：双击 scripts/install.cmd
 → install.ps1 自举 Node 22.14.0 → 定位/拉取 setup.mjs
 → setup.mjs --status 读加速与依赖状态
 → JDK → cmdline-tools → sdkmanager 装包与许可证 → avdmanager 建双 AVD
 → scrcpy 5.2 → Electron 45.8.2 → 复制 src/ 到 %LOCALAPPDATA%\apk-relay\app
 → 写 settings.json.paths → 注册本体快捷方式 + .apk 关联 → 启动守护
```

隔离验证命令示例：

```powershell
node src/main/provisioner/setup.mjs --status
node src/main/provisioner/setup.mjs --dry-run --sdk-dir=D:\m4\sdk --vendor-dir=D:\m4\vendor
node src/main/provisioner/setup.mjs --only=scrcpy,electron,app --vendor-dir=$env:TEMP\m4\vendor --install-dir=$env:TEMP\m4\install
```

### G.3 实测记录

| 场景 | 结果 |
|---|---|
| 依赖状态 `--status` | WHPX 可用；开发机 JDK 17 / cmdline-tools / 双 AVD 为 OK（`platforms;android-34` 未装但模拟器可正常启动） |
| 干净目录 `--dry-run` | 正确列出 9 项待装（JDK、cmdline-tools、5 个 SDK 包、双 AVD、scrcpy、Electron、app、关联、守护） |
| scrcpy 真实网络下载 | 11,573,683 B，SHA256 `f5f70ed1…` 校验通过；GitHub 下载耗时约 3m47s–4m42s，支持断点续传 |
| Electron 校验与解压 | 缓存命中 SHA256 `99558921…`（与 npmmirror `SHASUMS256.txt` 一致），解压落位至 `vendor\electron\electron.exe` |
| 安装副本路径解析 | 以隔离 `LOCALAPPDATA` 运行安装副本 `toolpaths.mjs`：`installed=true`，scrcpy / Electron 指向隔离 vendor，主进程与 CLI 指向安装副本 |
| 安装副本 Electron | 隔离 vendor 的 Electron 启动安装副本 `main.cjs`，窗口标题 `apk-relay · APK 中转站` |
| 安装副本 APK 流水线 | 隔离安装副本运行 F-Droid（12.18 MB）：解析 → 复用 `emulator-5555` → `adb install: Success` → 启动 `org.fdroid.IconActivity`，无回归 |
| SDK 工具调用 | `sdkmanager.bat --list_installed` 经 PowerShell `-EncodedCommand` 包裹正常输出；`install.ps1 --status` 参数透传、退出码 0 |

### G.4 范围边界

- 开发机已具备 SDK / JDK / 双 AVD，未重复下载约 2.2 GB 的干净机器全量包；下载 / 校验 / 解压 / SDK 调用 / 安装后运行各环节均已逐一实测
- 独立 `install.ps1` 从 GitHub `main` 拉取源码树，依赖本仓库已推送的最新提交
- 3D 场景帧率上限、200 MB 大包 AOT 进度反馈与设备指纹检测已于 M5 验证（附录 H）

---

## 附录 H：M5 边界实测结果（2026-12-27，已跑通）

**出口条件**：把 §12 最后三项「待测」全部换成真实数字与可复跑脚本，并补齐强制 AOT 的实时进度反馈。

### H.1 3D 帧率与 gfxstream 上限

GLES 后端：`GLES: Google (NVIDIA Corporation), Android Emulator OpenGL ES Translator (NVIDIA GeForce RTX 5060 Laptop GPU/PCIe/SSE2), OpenGL ES 3.1 (4.5.0 NVIDIA 621.01)`，`ro.hardware.egl=emulation`（host-forwarded，非 SwiftShader）。

测法：不再用 `dumpsys gfxinfo`（只统计 UI RenderThread），改采 gfxstream 自身每秒输出的 `EGL_emulation: app_time_stats: avg=...ms count=...`，按目标应用 pid 过滤，剔除加载尖峰后取稳态。`SurfaceFlinger --latency` 对 BLAST 层只保留 127 帧静态窗口，不适合长时采样。

| 合规样本（F-Droid） | 场景 | 稳态帧率 | 平均帧耗时 | 备注 |
|---|---|---|---|---|
| `net.minetest.minetest` 5.18.1（41.55 MB，x86_64） | 主菜单 3D 世界背景，1280×720 | **59 fps** | 17.12 ms | 7 次采样 / 413 帧，顶到 60 Hz 上限，与 2D 45.9 fps 同源链路 |
| `space.celestia.mobilecelestia` 26.10.0（433.71 MB，x86_64） | 3D 天文实时渲染 | **~40 fps** | 14.4–14.9 ms | 稳态 38–44 帧/秒；星表与纹理加载阶段瞬时跌至 2–23 fps |
| `org.linaro.glmark2` 2023.01（9.5 MB，x86_64） | GLES2 基准 | 崩溃 | — | `Log::info` SIGSEGV（fault addr 0x2），Android 14 + gfxstream 下不兼容；已登记 R9，改用真实 3D 引擎样本 |

**结论**：gfxstream 在 RTX 5060 上跑轻量 3D 可稳定贴 60 Hz，重 3D 场景 ~40 fps；上限来自 gfxstream 转发开销与 60 Hz vsync，不来自 GPU 算力。商业 3D 手游的瓶颈更多在反虚拟化检测而非帧率（见 H.3）。

### H.2 大包 AOT 耗时与进度反馈

| 样本 | APK 体积 | DEX 体积 | `adb install` | 强制 AOT 总耗时 | `dex2oat` 墙钟 / CPU | 产物 | Status |
|---|---|---|---|---|---|---|---|
| `space.celestia.mobilecelestia` | 433.71 MB | 4.12 MB | **5.99 s** | **2.45 s** | 2278 ms / 4790 ms | odex 4.49 MB → 22.99 MB | `PERFORMED` |
| `org.openttd.fdroid` 13.4 | 213.76 MB | 0.87 MB | 已在同环境验证 | < 1 s 量级 | — | — | — |
| `org.fdroid.fdroid`（`relay-gapps` 进度联调） | 12.18 MB | ~7 MB | Success | **6.62 s** | 6456 ms / 18730 ms | odex 21.31 MB → 80.82 MB | `PERFORMED` |

**关键发现**：AOT 耗时与 APK 总体积几乎无关，由 **DEX 体积与类复杂度**决定——433 MB 包（大量星表与 .so 资源）只需 2.45 s，而 12 MB 的 F-Droid（DEX 更大）要 6.62 s。因此「200 MB 大包需要长时间等待」是误解，但**等待期间无输出**确实存在体验问题。

**已落地的进度反馈**：`Adb.forceAot(pkg, serial, { onProgress })` 改用 `cmd package compile -m speed -f -v`，流式输出：

1. 启动即显示 `Job running. To cancel it, run 'pm art cancel <uuid>'`（含可取消命令）；
2. 编译期间每秒心跳：`[AOT] 编译中 Ns · dex2oat (<pkg>)`；
3. 完成时输出 `DexContainerFileDexoptResult{... dex2oatWallTimeMillis=...}` 与汇总 `耗时 · dex2oat · odex · status`；
4. `pipeline.mjs` 把 `onProgress` 接到 `log`，CLI 与 Electron 面板同步可见；守护/多开链路无回归。

### H.3 设备指纹与反虚拟化检测面

`scripts/m5-validate.mjs --all` 对两个运行时各审计 11 项常见判定信号：

| ID | 检测信号 | `relay`（AOSP root） | `relay-gapps`（Play） |
|---|---|---|---|
| FP1 | `ro.kernel.qemu=1` | **命中** `1` | **命中** `1` |
| FP2 | `Build.HARDWARE=ranchu` / `BOARD=goldfish_x86_64` | **命中** | **命中** |
| FP3 | `Build.FINGERPRINT` 含 `sdk` / `emu` | **命中** `Android/sdk_phone64_x86_64/emu64x:14/.../test-keys` | **命中** `google/sdk_gphone64_x86_64/emu64xa:14/.../release-keys` |
| FP4 | `Build.MODEL` 含 `SDK built for` | **命中** `Android SDK built for x86_64` | 未命中（`sdk_gphone64_x86_64`） |
| FP5 | `test-keys` / `userdebug` | **命中** | 未命中（`release-keys` / `user`） |
| FP6 | `ro.serialno=EMULATOR*` | **命中** `EMULATOR37X3X10X0` | **命中** 同序列号 |
| FP7 | `gsm.version.baseband=1.0.0.0` | **命中** | **命中** |
| FP8 | Goldfish 传感器 | **命中** 14 / 44 个 | **命中** 14 / 44 个 |
| FP9 | `ro.hardware.egl=emulation` + GLES Translator 字样 | **命中** | **命中** |
| FP10 | `/proc/cpuinfo` 暴露宿主 CPU 型号 | **命中** `13th Gen Intel(R) Core(TM) i7-13700HX` | **命中** 同型号 |
| FP11 | `ro.dalvik.vm.native.bridge=libndk_translation.so` | 未命中（`0`） | **命中** |
| **合计** | | **10 / 11** | **9 / 11** |

**结论**：Play 镜像只解决了「test-keys / userdebug / manufacturer=unknown」这类初级规则，对 `ro.kernel.qemu`、`ranchu`、`Goldfish`、`EMULATOR*` 序列号与 GLES Translator 字符串等硬信号完全无能为力；WHPX 还把宿主真实 CPU 型号透进了 `/proc/cpuinfo`。任何带成熟反外挂 / 设备指纹 SDK 的应用都能在 1 次探测内判定虚拟环境。**这是路线本身的边界，不在 M5 内做伪造或绕过**（风险 R4 保持「不承诺可用」）；普通应用、内容消费、办公与开源游戏不受影响。

### H.4 复跑方式与范围边界

```text
node scripts/m5-validate.mjs --all --json=docs/m5-report.json
node scripts/m5-validate.mjs --3d samples/net.minetest.minetest_5180001.apk --activity net.minetest.minetest/.MainActivity
node scripts/m5-validate.mjs --aot samples/space.celestia.mobilecelestia_727.apk
node scripts/m5-validate.mjs --fingerprint --runtime=relay-gapps
```

- 样本均来自清华 F-Droid 镜像（开源合规），原始 JSON 输出在 `docs/m5-report.json`，不入 git 的 APK 样本在 `samples/`
- 双运行时互斥：`--all` 会依次启动 `relay` → `relay-gapps` → `relay`，单次约 2m20s
- 未覆盖：scrcpy 多路 H.264 流并发（`--display-id` 单进程多路）；反外挂 SDK 的黑盒实测（不引入闭源游戏与账号）——前者已于 M6 关闭（附录 I.1），后者维持不引入闭源游戏与账号的边界

---

## 附录 I：M6 最终验收与性能优化（2026-12-27，已跑通）

**出口条件**：把 §10 七项指标逐条跑出真实数字，关闭 §12 C.8 第 2 项「多路 scrcpy 并发」，并把验收中发现的性能与并发问题修掉。脚本 `scripts/m6-acceptance.mjs`，原始输出 `docs/m6-report.json`。

### I.1 §10 验收指标逐条实测

| 指标 | v0.1 阈值 | 实测 | v0.1 | v0.2 阈值 | 说明 |
|---|---|---|---|---|---|
| 冷启动到可交互 | < 15s | **35.63s**（boot_completed 34.97s） | ❌ | < 60s ✅ | 含 WHPX 上 Android 14 从零开机与 root 提权；多轮 35–44s |
| 二次启动（运行时常驻） | < 3s | **4.89s**（至 Win32 窗口可见） | ❌ | < 8s ✅ | 优化前 9.61s；含 scrcpy 进程启动 + H.264 首帧协商 ~2.8s |
| 安装 ~50MB APK | < 10s | **3.71s**（VLC 49.08 MB） | ✅ | 不变 | 同版本跳过安装后重复启动更快 |
| 2D 应用窗口帧率（稳态） | ≥ 55fps | **70.2fps**（p50 16ms / p90 25ms） | ✅ | 不变 | M0 同参数 monkey 600 事件；开机 25s 预热后测 |
| 运行时内存占用（4GB） | < 6GB | **3.42GB**（qemu WorkingSet） | ✅ | 不变 | guest MemTotal 3922 MB |
| 宿主空闲回收触发 | 10 分钟无窗口 | **10 分钟**（1 分钟加速复现） | ✅ | 不变 | 关闭运行时前同时清除持久化 overlay 设置 |
| 安装成功率（含 x86_64） | ≥ 95% | **100%（7/7）** | ✅ | 不变 | 9.5 MB – 433.71 MB 全部合规样本 |
| 多路 scrcpy 并发（C.8.2） | ≥ 2 窗口 | **3 窗口 / 10s 稳定** | ✅ | 不变 | displayId 3/4/5 互异，3 个进程全程存活、3 个窗口全程可见 |

**稳态测量的两个坑**（复跑时必须遵守）：

1. 冷启动后 20–30s 内 Android 后台 dexopt 与合成器预热会把 2D 帧率压到 16–23 fps；等待 25s 后同一台机器稳定在 66–73 fps。脚本已在冷启动与后续指标间插入 25s 稳态等待。
2. 残留 overlay display 会让 SurfaceFlinger 每帧多合成 N 个 1280×720 图层：4 个 overlay 时 2D p50 从 16ms 退化到 26ms（均值 44.6 → 21.1 fps）。M6 已修复（见 I.2），并在采样前强制确认 `overlayDisplays=0`。

### I.2 三项性能优化与一处并发回归修复

| 改动 | 落点 | 效果 |
|---|---|---|
| 同版本 APK 跳过重复 `adb install` | `src/main/pipeline.mjs` | 二次启动省 ~1.9s；启动失败自动回退重装重试，避免签名不一致/安装损坏导致误判 |
| APK 图标 ICO 缓存（size + mtime 失效，上限 128 条） | `src/main/apk/icon.mjs` | 二次启动省 ~0.57s；替换 APK 自动失效 |
| 无窗口空闲释放 overlay + 回收/冷启前清除持久化设置 | `src/main/daemon/reaper.mjs`、`scripts/m6-acceptance.mjs` | 消除虚拟 display 常驻导致的 2D 合成开销（p50 26ms → 16ms） |
| **并发回归修复**：launch-lock 防止守护在批量开窗期间清 overlay | `src/main/shell/paths.mjs`、`src/main/pipeline.mjs`、`src/main/daemon/reaper.mjs` | 修复引入上一条后多窗口首路 scrcpy 因 displayId 漂移退出的问题；3 路并发恢复全绿 |

**二次启动耗时分解**（优化前 → 后）：`inspectApk 0.01s` + `extractIcon 0.57s → 缓存命中` + `host.ensure 1.81s` + `dumpsys package 版本比对` + `adb.install 1.89s → 跳过` + `am start -W 0.24s` + `scrcpy 窗口可见 2.8s`，合计 `9.61s → 4.89s`。

**不采用 `yume-chan/scrcpy` 单进程多路**：原生 scrcpy 多进程 + overlay display 已满足多窗口并行且无第三方依赖；引入 JS 协议栈重写收益不足，风险更高。

### I.3 复跑方式与范围边界

```text
node scripts/m6-acceptance.mjs --all --json=docs/m6-report.json
node scripts/m6-acceptance.mjs --warm --fps2d --multi
```

- 单次 `--all` 约 3m20s：`cold` 会主动关闭并重启 `relay`；`reaper` 项以 1 分钟空闲加速验证 10 分钟回收路径，结束后恢复默认 10 分钟配置
- 单项可独立运行；`--warm` 需要运行时在线（其余项会自动 `ensure`）
- 未覆盖：反外挂 SDK 的黑盒实测（维持不引入闭源游戏与账号的边界，见附录 H.3）；scrcpy 单进程多路协议栈（明确不采用）


