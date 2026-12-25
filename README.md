# dsh-model-system

DSH 模型选择体验增强插件：按归属分组 + 星标收藏 + 收藏列表面板。

## 安装

在 DSH「插件」页面通过「添加插件」选择本目录，或使用插件管理器安装本地目录。

## 使用

点击输入框工具行的模型选择器 → 在根菜单点击「分组与收藏」：

- 左侧「按归属分组」：点击归属名称展开/收起该归属下的模型；模型右侧星标切换收藏；点击模型名称切换当前模型。
- 右侧「收藏列表」：查看已收藏模型，直接选择或取消收藏；空列表显示提示。
- 键盘：↑/↓ 在菜单控件间移动，Enter/Space 激活，Tab/Shift+Tab 在面板内循环，Esc 返回模型根菜单。

## 数据与兼容

- 模型目录：`ctx.modelDirectories.directoryFor(sessionId).store`（由 Host `modelController.catalog()` 提供）。
- 模型选择：`directory.select({ provider, model, reasoningEffort })`，与内置菜单共享状态。
- 收藏持久化：`localStorage['dsh-model-system:favorites:v1']`；展开状态：`localStorage['dsh-model-system:expanded:v1']`。
