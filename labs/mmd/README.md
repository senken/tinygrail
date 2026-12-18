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
