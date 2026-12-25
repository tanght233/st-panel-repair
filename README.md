# st-panel-repair · 神谕面板修复

SillyTavern 扩展：**编辑聊天消息后，把退化成代码块的前端面板（神谕面板 / 折叠栏）重新挂回 iframe。**

## 安装

```bash
cd <SillyTavern>/public/scripts/extensions/third-party
git clone https://github.com/tanght233/st-panel-repair.git st-panel-repair
```

刷新酒馆页面。全部用户安装也可以放到 `public/scripts/extensions/third-party/`；
或使用 TauriTavern 的「扩展 → 安装扩展」填入仓库地址（仅为本用户安装）。

## 原理

两级修复，先礼后兵：

1. 先发出 `TH_REQUEST_RENDER_MESSAGE`，请酒馆助手（JS-Slash-Runner）用自己的渲染链路重建面板；
2. 若 900ms 后仍未被接管，则把含 `<head>` / `<body` / `html>` 的 `<pre>` 替换成
   `<div class="TH-render"><iframe srcdoc>`。

只改显示，不改聊天数据；已经被酒馆助手接管的面板不会重复处理。

## 设置

扩展设置里会有「神谕面板修复」：状态行、日志区、以及「立即扫描最后 8 楼」按钮。

## 备注

临时补丁：等酒馆助手自己把「编辑消息」纳入楼层重建流程后，本扩展即可停用。

## 许可

MIT
