<p align="center">
  <img src="assets/cover.webp" width="100%" alt="Misometric · Minecraft Java 版存档与建筑蓝图的等距画布。云杉溪谷中，木桥跨过溪流，通向一座红顶小屋。">
</p>

<p align="center">
  <a href="https://github.com/Erioifpud/misometric/actions/workflows/windows.yml"><strong>获取 Windows 版</strong></a>　·　
  <a href="#打开场景">支持格式</a>　·　
  <a href="#导出图片">导出图片</a>　·　
  <a href="#连接-ai">连接 AI</a>　·　
  <a href="#从源码运行">从源码运行</a>
</p>

**Misometric** 是一款只读的 Minecraft Java 版等距浏览器。把存档目录、ZIP 或建筑蓝图拖进画布，就能从四个方向观察建筑，逐层揭开隐藏的红石线路，或把整座建筑导出为透明 PNG。无需启动游戏，也不会改写存档。

## 第一次使用

1. **下载桌面版。** 在 [Windows 构建列表](https://github.com/Erioifpud/misometric/actions/workflows/windows.yml?query=branch%3Amain) 打开最近一次成功的 `main` 构建，登录 GitHub 后从页面底部的 **Artifacts** 下载 `Misometric-Windows-x64`，解压后运行 `misometric.exe`。
2. **先试试「云杉溪谷」。** 在内置场景里滚轮缩放，按 `Q` 或 `E` 换个方向。打开右上角的「显示设置」，降低**剖切高度**，看屋顶下的结构。
3. **换成自己的建筑。** 拖入文件或目录，把想看的建筑移到画面中央，按 `A` 自动构图。若角度不合适，可以在底部撤销。

![左：像素卡通风格下的云杉溪谷近景。右：柔和立体风格导出的红石蓝图全貌。](assets/gallery.webp)

<p align="center"><sub>左 · 像素卡通，方块宽 32 px　　／　　右 · 柔和立体，红石蓝图全貌</sub></p>

## 打开场景

点击 **打开文件** 选择文件或 ZIP；要打开整个存档，点旁边的下拉箭头，选择 **打开存档目录**。若一次载入了多个维度或蓝图，从左上角的场景名称切换。

| 来源 | 支持的内容 |
| --- | --- |
| Java 版存档 | Alpha、MCRegion `.mcr`、Anvil `.mca`，含现代区块格式及外置 `.mcc` |
| 传统蓝图 | MCEdit / WorldEdit `.schematic` |
| Sponge 蓝图 | `.schem` v1、v2、v3 |
| 投影与结构 | Litematica `.litematic`、原版结构 `.nbt` |

要看完整世界，选包含 `level.dat` 和 `region/` 的存档目录，或直接拖入它的 ZIP。只看局部时，也可以单独打开一个区域文件。**单独的 `level.dat` 不包含地形。**

## 取景与画质

| 操作 | 效果 |
| --- | --- |
| 拖动画布 / 方向键 | 平移视图 |
| 滚轮 / `+` `−` | 缩放；滚轮以指针所在位置为中心 |
| `Q` / `E` | 向左 / 向右旋转 90° |
| `A` | 根据主体轮廓、遮挡和光照自动构图 |
| `F` | 将整个场景放入窗口 |
| `0` / 双击画布 | 回到初始位置和缩放 |

**看建筑**，用「柔和立体」观察体积和阴影。**看线路**，切换到「像素卡通」，点「推荐倍率」对齐像素网格。中继器的延迟档位、活塞的伸出状态和红石灯的亮灭都来自存档；这里展示的是保存时的状态，不模拟电路运行。

在 **显示设置 → 高级图形设置** 中，可选「流畅」「均衡」「精细」「极致」。浏览大型存档时，建议从「流畅」开始，开启快速初次渲染；确定构图后，再提高静态采样数，调整环境光遮蔽、体素光追阴影与反射。像素卡通近景锁定原生网格，避免抗锯齿把描边抹平。

## 导出图片

顶部有两种导出方式。两者都输出透明 PNG，不包含菜单、画布底色或点阵。

| | 相机 · 导出透明 PNG | 导出全貌 · 仅蓝图 |
| --- | --- | --- |
| 画面范围 | 当前窗口所见范围 | 整份蓝图，四周留出 32 px 透明边距 |
| 缩放与剖切 | 保留当前取景和剖切高度 | 固定方块宽 32 px，包含全部高度 |
| 风格与光照 | 保留 | 保留 |
| 自定义 GLSL 滤镜 | 保留 | 不应用 |

全貌导出在后台分块绘制并合成一张图，进度条旁可随时取消。**要分享某一层的布线，选相机；要保留整座建筑，选导出全貌。**

## 连接 AI

桌面版可选启用 [MCP](https://modelcontextprotocol.io/)。支持 **Streamable HTTP** 和图片内容的客户端可以查看画布预览，再根据实际效果调整构图、背景和光照。

1. 点击顶部的插头图标，在 **MCP 设置** 中开启「本机连接」。
2. 点击 **复制 MCP 配置**，粘贴到可信客户端。也可以分别复制服务地址和 Bearer 令牌。
3. 打开场景，向客户端描述你希望得到的画面。例如：

> 先看预览，找一个能看清桥面和屋门的方向。把背景改成暖灰色，减弱阴影，再看一次预览。不要改变剖切高度。

<details>
<summary>可用工具与权限</summary>

| 工具 | 用途 |
| --- | --- |
| `get_scene` / `preview` | 读取场景与视图参数，获取不含菜单的画布预览 |
| `adjust_view` | 调整位置、四向视角、缩放、剖切、任意 `#RRGGBB` 背景色和高级画质 |
| `frame_scene` | 自动构图、撤销构图、适应窗口或重置视图 |
| `set_shader` / `clear_shader` | 应用或清除视口调色滤镜；应用前须单独开启「允许 GLSL 滤镜」 |

MCP 默认关闭，仅监听 `127.0.0.1`，不提供本地文件读写工具。关闭连接后令牌失效，重新开启需更新客户端配置。**配置中含访问令牌，请勿公开分享。** 如果客户端连接云端模型，画布预览可能会由客户端发送给模型服务商。

</details>

## 从源码运行

使用 [Tiny.js](https://tinyjs.app/) 作为桌面框架，前端采用 React、TypeScript 和 Vite。准备 **Node.js ≥ 22.18**、**pnpm 12.23.0**、`curl` 和 `tar`。首次启动桌面版或打包时，脚本会下载并校验对应平台的 Tiny.js 运行时。

```sh
git clone https://github.com/Erioifpud/misometric.git
cd misometric
pnpm install --frozen-lockfile
pnpm dev
```

| 命令 | 用途 |
| --- | --- |
| `pnpm web` | 启动浏览器开发服务器，不提供桌面 MCP 服务 |
| `pnpm check` | 检查 TypeScript 类型 |
| `pnpm test` | 运行测试 |
| `pnpm build:web` | 检查类型并构建前端到 `web-dist/` |
| `pnpm build` | 构建当前平台的桌面应用到 `dist/` |

[术语表](GLOSSARY.md) · [Windows 构建流程](.github/workflows/windows.yml) · [反馈问题](https://github.com/Erioifpud/misometric/issues)
