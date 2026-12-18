# 小圣杯角色实验室

本地 MMD 技术预研。与用户脚本、首页和游戏服务独立。使用 Node.js 24、curl、tar 和支持 WebGL 2 的浏览器。

在本目录运行以下命令。首次准备会下载并校验 Three.js r169 和模型资源，之后可离线启动。

```sh
node setup.mjs
node serve.mjs
```

打开 http://127.0.0.1:4178/ 。点击人物随机互动，拖动旋转，滚轮或双指缩放。选择“思考”检查骨骼动作，约 10 秒后恢复待机。选择“特写”再调整单眼和微笑滑块，点击“重置”清除手动叠加。自动眨眼只在待机时生效。

## 素材与范围

CG-CA Gene (c) 2023 by Nagoya Institute of Technology, Moonshot R&D Goal 1 Avatar Symbiotic Society

[原始 PMX、贴图、VMD 及作者说明](https://github.com/mmdagent-ex/gene/tree/c7eace43dffaccff6ad0597433ef85fa57c91e03) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。作者保留商标和设计权，商用需联系作者。资源仅下载至本地 gene 目录，原文件保持不变。运行时筛选形态键、叠加站姿和程序控制。Three.js 固定在含 MMDLoader 的版本，见本地 node_modules/three/LICENSE。

仅适配 Gene_light 和所列动作。未启用物理、IK 解算或材质形态键，部分动作可能穿模。测试帧率取决于硬件、窗口尺寸和浏览器。更换模型需要重新核对骨骼、形态键、姿势和镜头。

## 全身造型

打开页面默认展示“摘星”。前两排的展翅、摘星、迎宾、欢呼、平衡、伸展会保持姿势，带 ▶ 的挥手、转圈、深蹲按四秒周期循环。点击“暂停”可定格并继续旋转镜头、微调表情，点击“继续”恢复。再次点击当前造型可重置全身镜头。点击人物会从当前选项卡随机选择其他动作。

全身动作由 poses.js 按 Gene 的骨骼和初始姿势生成，用支撑腿的长度与旋转补偿身体高度。此处没有做通用的脚底约束、衣物碰撞或重心模拟。切换到“动作与表情”并选择原有 VMD 会替换全身造型。

## 参数化捏人

启动同一个本地服务后打开 [人物塑造](http://127.0.0.1:4178/maker.html)。使用 Gene 轻量版、站姿和现有贴图，无额外下载。图像识别尚未接入。

- 从底部 8 个人物中选择一个，或点击“随机生成”。“恢复预设”恢复本轮选中、随机生成、导入或刷新时的初始参数。
- “换一批”更换 8 个候选，不覆盖当前人物。“统一发型与配色”仅在缩略图中统一短发、发色、瞳色和头部比例，用于独立观察五官与脸型。点选缩略图仍会载入完整参数。“全身对照”固定相机距离和地面位置。
- 页面会将最后一次编辑保存在本地浏览器。导出和导入使用 JSON v1，包括 22 个 -100 至 100 的整数、发型编号 style（0 至 5）、hair 和 iris 两个十六进制颜色。文件只含外观参数，依赖此版本的 Gene 网格与控制定义。
- avatar.js 将站姿烘焙为静态网格，按材质区域变形，并叠加部分原生形态键和程序生成的发束。坐标、材质顺序与 Gene 绑定。头发尚无碰撞，极端组合可能穿模。编辑参数未连接原动作页，不能直接导出带骨骼的人物。

回归检查时轮流切换三个对照模式和五个编辑分组，检查正面、侧面与全身。导出后随机生成并重新导入，确认数值和轮廓还原，再刷新页面验证本地保存。导入空对象应提示失败且不改变当前人物。

## 从小圣杯或 Bangumi 角色 ID 生成静态外观

首次在 labs/mmd 下运行 `node setup.mjs --vision`，再运行 `node serve.mjs`。附加资源约 186 MB，按固定版本下载并校验 SHA-256，只留在本地 node_modules/vision。普通安装仍可手动捏人。建议使用支持 WebGL 2、WebAssembly SIMD 和模块 Worker 的新版浏览器。

在 [人物塑造](http://127.0.0.1:4178/maker.html) 顶部输入数字角色 ID。reference.mjs 匿名读取小圣杯角色和圣殿、Bangumi 角色资料，按可用性返回至多 5 张静态图片。支持 JPEG、PNG 和 WebP。仅允许预设站点与路径，不接收任意远程地址。获取图片需要联网，不发送登录信息，不上传参考图或外观配置到推理服务。

tagger.js 在浏览器 Worker 中运行 [WD SwinV2 v3 Q8](https://huggingface.co/Th3ro/wd-swinv2-tagger-v3-Q8)（[原模型](https://huggingface.co/SmilingWolf/wd-swinv2-tagger-v3)）和 [ONNX Runtime Web](https://github.com/microsoft/onnxruntime/tree/v1.22.0/js/web)。448 方形白底补边，BGR 浮点输入。识别完成前显示初步结果。点击缩略图可加入或排除该图，重算会替换手动编辑，请先导出需要保留的参数。

identify.js 按头像权重 2、圣殿图权重 1 汇总标签。疑似多人图默认不选，较高风险的图片会跳过。发色使用标签与画面中上部颜色分布估计，瞳色对应色板，发型就近匹配 6 种预设。问号表示标签较弱或接近，不是校准概率。五官和比例只按有限标签调整，没有检测面部关键点、重建服装或训练特定角色。没有证据的参数保持中性。角色名与 ID 不参与参数计算。

检查时可输入 10452 和 1，对比主色、发型和参考图；切换缩略图后应立即重算，无需再次推理。无效 ID 和没有可用图片时应保留当前模型。只供本地预研，发布前需另行核对模型与图片使用条款。

## 本机单图建模

打开 [单图建模](http://127.0.0.1:4178/mesh.html)。与原捏人和动作页共用本地服务，独立于生产脚本。用于静态白模、轮廓和减面测试，不做 UV 烘焙、贴图生成、骨骼或动画。

### 本机环境

使用现有 Windows ComfyUI portable 内置的 Python 3.12、PyTorch 2.10 + CUDA 13、ONNX Runtime、fast-simplification、trimesh 和 [ComfyUI-3D-Pack](https://github.com/MrForExample/ComfyUI-3D-Pack)（本机版本 4fcb66254e833ef1f22a81f8bcdd033b57579618）。不要求启动 ComfyUI。此脚本不安装 ComfyUI 或显卡驱动。换机可用 TG3D_PYTHON、TG3D_PACK、TG3D_ROOT 覆盖默认解释器、插件和模型目录。默认模型目录是 G:\models\tg3d。

首次在此目录运行下列命令，之后只需最后一行。若旧服务已占用端口，请先停止旧服务。

```powershell
node setup.mjs
.\setup-mesh.ps1
node serve.mjs
```

setup-mesh.ps1 校验混元配置、权重和两个抠图模型，安装到独立 sflib 的兼容依赖仅供 Stable Fast 3D 使用。模型和图片不进入 Git。

- [混元 3D 2 Mini Turbo](https://huggingface.co/tencent/Hunyuan3D-2mini) 使用 FP16 检查点、BF16 推理、5 步、随机种子 42 和 192 分辨率的稠密网格。需要支持 BF16 的 NVIDIA GPU。首次载入会占用较多内存。
- [Stable Fast 3D](https://huggingface.co/stabilityai/stable-fast-3d) 需要用户在官方页面确认条款并获取权重。将授权的 model.safetensors 放到 TG3D_ROOT 下的 sf3d 子目录并刷新页面。适配器使用本机 3D-Pack 配套的 StableFast3D_config.yaml 和几何提取流程，跳过材质与 UV 编译。只验证了网络构造，未获得权重，严格加载和实际推理尚未验证。不要在代码中填写访问令牌。
- [rembg](https://github.com/danielgatis/rembg) 的 isnet-anime 用于非透明输入，前景为空时尝试 u2netp。提供透明 PNG 可跳过分割。使用模型和图片前应核对各自许可。

### 操作与结果

1. 输入数字 ID 取图后点选一张图片，或选择本地文件。推荐轮廓清楚、背景简单的全身图。已有预览属于上次任务，选择图片本身不会发起推理。
2. 选择引擎和目标三角面数，再点开始建模。每次新建任务都重新推理。暂不并发运行。图片缩放到最长边不超过 1536 像素后以 PNG 交给本地服务。
3. 左右视窗共用相同的缩放与旋转。可切换线框、回正、下载原始或减面 GLB，查看抠图。目标面数为简化上限，低于目标的模型直接复制。耗时包括加载和后处理，显存读数为 PyTorch 峰值分配。
4. 输入、抠图、模型、统计和日志保存在 TG3D_ROOT/jobs/任务 ID 下，保留在本机直到自行清理。页面显示最近 30 组结果。Gene 示例是本机用捏人页全身透明截图生成的本地记录，不随仓库分发。服务只绑定 127.0.0.1，使用页面给出的地址启动任务。

已测试 Gene 输入分别减至 25,000 与 10,000 面，并验证输入取图、回退分割、历史切换、同步旋转和线框。极低清图、裁切和遮挡可能引发几何断裂。减面不会修补原模型缺失的结构。

## Astra 三视图样例

在 labs/mmd 下完成原有的 node setup.mjs 后，执行 node astra-build.mjs 生成静态模型，再用 node serve.mjs 启动，访问 http://127.0.0.1:4178/astra.html 。模型生成器用三视图手工标定的截面、曲线和装饰位置创建网格，并把环境遮蔽烘焙到顶点颜色。生成器只针对这一份设定，替换参考图不会自动重建其他人物。

模型保存在 TG3D_ROOT/astra/astra.glb，默认根目录为 G:/models/tg3d。生成和启动服务时应使用同一根目录。可选的原稿对照文件是同一目录内的 sheet.jpg。原稿和 GLB 均不随仓库分发。三视图模式使用三个正交视口，切回单视角即可旋转缩放。部件开关、描边和渲染模式仅影响预览，下载始终保留完整的彩色静态网格。
