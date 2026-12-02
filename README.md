# 铁炉堡 NavMesh 分析看板

基于真实 TrinityCore 3.3.5a 寻路网格数据的单页可视化看板。页面使用原生 HTML / CSS / JavaScript 与 Canvas 2D，无需构建工具或前端依赖。

在线预览：<https://abevol.github.io/ironforge-navmesh/>

## 快速启动

```bash
# 1. 解析公开瓦片并生成 web/data/ironforge_navmesh.json
python scripts/build_dataset.py

# 2. 启动本地服务并自动打开浏览器
python serve.py
```

Windows 也可直接双击 `start.bat`。Linux / macOS 使用 `bash start.sh`。

若只需要静态服务：

```bash
python -m http.server 8000 --directory web
```

打开 <http://127.0.0.1:8000/>。不要直接双击 `index.html`，浏览器会以 `file://` 打开并拦截 `fetch`。

## 数据管线

`scripts/build_dataset.py` 会执行以下步骤：

1. 从公开仓库 `Torrer/TrinityCore-3.3.5-data` 下载铁炉堡周边四块 `.mmtile` 瓦片到 `data/raw/tiles/`。缓存存在时直接复用，不重复下载。
2. 解析 20 字节 `MmapTileHeader` 与 100 字节 Detour v7 `dtMeshHeader`，读取顶点数组与 32 字节 `dtPoly` 记录。
3. 过滤非可行走多边形、off-mesh 连接，对每个凸多边形做扇形三角化。
4. 以 `533.3333 / 128 = 4.1667` 码为格距，对三角面做重心坐标采样，写入每格的 `zLayers`。
5. 以 545 码为垂直上限，剥离包裹城区的山体外壳，只保留铁炉堡内部 WMO 可行楼面。
6. 输出压缩 JSON 到 `web/data/ironforge_navmesh.json`。

坐标轴映射来自 TrinityCore 运行时的 Detour 查询约定：

```text
PathGenerator.cpp: {startPos.y, startPos.z, startPos.x}
=> Detour (x, y, z) = 世界 (Y, Z, X)
=> 世界 X = Detour z, 世界 Y = Detour x, 世界 Z = Detour y
```

地标坐标由 `WorldMapArea.dbc` 的 Ironforge 条目（ID 341）换算：`locLeft -713.59`、`locRight -1504.22`、`locTop -4569.24`、`locBottom -5096.85`。区域图横轴百分比映射世界 Y，纵轴百分比映射世界 X。

## 数据字段

```json
{
  "map": "Eastern Kingdoms",
  "mapId": 0,
  "gridSize": 4.1667,
  "bounds": { "xMin": -5110.0, "xMax": -4550.0, "yMin": -1400.0, "yMax": -800.0 },
  "cols": 144,
  "rows": 135,
  "landmarks": [{ "name": "Great Forge", "x": -4805.0, "y": -1109.0 }],
  "stats": { "cells": 8471, "records": 10590, "multiLayer": 1915 },
  "cells": [{ "gx": 0, "gy": 0, "zLayers": [504.94] }]
}
```

- `gx`：横向格索引，对应世界 Y 从 `yMax` 向 `yMin` 递减。
- `gy`：纵向格索引，对应世界 X 从 `xMax` 向 `xMin` 递减。
- `zLayers`：该坐标下所有可行楼面的海拔数组，已按升序去重。
- `stats.cells`：至少包含一个可行面的 X/Y 格数。
- `stats.records`：所有 `zLayers` 元素总数。
- `stats.multiLayer`：`zLayers.length >= 2` 的格数。

当前真实数据统计：**8,471 个可行网格、10,590 条可行面记录、1,915 个多层格**。

## 页面结构

- 左侧主视图：14px 粗体标题、虚线坐标网格、世界 X / Y 轴、按最低可行 Z 映射的离散色阶、指北针、六个真实地标与悬停 Tooltip。
- 右侧面板：楼层重叠迷你热力图、原始数据统计、数据来源。
- Tooltip：世界坐标、最低 / 最高 Z、可行楼层数、楼层堆叠指示。
- 页面无外部前端依赖；系统字体缺失时自动回退。

## 回退生成器

当公开仓库不可访问时，可运行：

```bash
python scripts/generate_procedural.py
```

该脚本按铁炉堡的环形拓扑生成大锻炉、中央大厅、外圈步道、五个区域腔体、上层回廊与大门斜坡，输出约 9,000 个网格、14,000 条面记录与 3,800 个多层格，并覆盖同一份 JSON。重新运行 `python scripts/build_dataset.py` 即可恢复真实数据。

## 项目结构

```text
.
├── serve.py                    # 零依赖静态服务器，根路径映射到 web/
├── start.bat / start.sh        # 一键启动
├── web/
│   ├── index.html
│   ├── styles.css
│   ├── app.js
│   └── data/ironforge_navmesh.json
├── scripts/
│   ├── build_dataset.py        # 下载、解析、栅格化真实 mmtile
│   ├── generate_procedural.py  # 拓扑回退生成器
│   └── inspect_mmtile.py       # Detour 瓦片诊断工具
└── data/raw/tiles/             # 四块真实瓦片缓存
```

## 验证

```bash
python -I scripts/build_dataset.py
python -I - <<'PY'
import json
d = json.load(open("web/data/ironforge_navmesh.json", encoding="utf-8"))
assert d["gridSize"] == 4.1667
assert d["stats"]["cells"] >= 8000
assert d["stats"]["records"] >= 10000
assert d["stats"]["multiLayer"] >= 1400
assert all(c["zLayers"] for c in d["cells"])
print("JSON OK:", d["stats"])
PY
```

浏览器端已验证：画布完成绘制、统计数字与 JSON 一致、悬停 Tooltip 正常显示、无运行时错误。

## 创作说明

本项目由 AI 模型 `DeepSeek-V4.1-Flash-1017` 使用提示词 [`prompts.md`](prompts.md) 通过一轮对话在 34 分钟内完成。

## 数据来源

- [Torrer/TrinityCore-3.3.5-data](https://github.com/Torrer/TrinityCore-3.3.5-data)：公开的 TrinityCore 3.3.5a maps / vmaps / mmaps 数据。
- [TrinityCore](https://github.com/TrinityCore/TrinityCore)：Recast / Detour 寻路网格生成与查询实现。
- 瓦片：`0004033`、`0004034`、`0004133`、`0004134`，对应铁炉堡周边 ADT 区域。公开仓库的 MANGOS 轴序与 ADT 索引相反，这四块文件覆盖任务给出的 Tile `[33, 40]` 附近及铁炉堡全城。
- 格式：`MMAP` 文件头 v5，Detour tile v7。

《魔兽世界》及相关资产版权归 Blizzard Entertainment 所有。本仓库仅用于技术研究、寻路数据可视化与演示。
