# 惜忆载具：大众·桑塔纳2000

**Xiyi Vehicles: Volkswagen Santana 2000**

一款面向 Minecraft 基岩版的写实载具 Add-on，包含大众桑塔纳2000，以及供兼容扩展载具共用的驾驶系统。

A realistic vehicle add-on for Minecraft Bedrock Edition, featuring the Volkswagen Santana 2000 and a shared driving system for compatible vehicle extensions.

## 展示 / Gallery

![惜忆载具：大众·桑塔纳2000 / Xiyi Vehicles: Volkswagen Santana 2000 (1)](docs/catalog/01.png)

模型展示为静态预览；实际游戏效果以安装后的表现为准。

Static model previews; in-game appearance may differ.

## 主要内容 / Features

- **四座乘坐、可开合车门与后备箱、方向盘和动态仪表。**  
  Four seats, opening doors and trunk, steering wheel and dynamic instruments.
- **车辆行驶与换挡、刹车、手刹、悬架和碰撞表现。**  
  Driving, gear selection, braking, handbrake, suspension and collision effects.
- **车灯、转向灯、双闪、雨刮器、钥匙、燃油及车漆交互。**  
  Headlights, turn signals, hazards, wipers, keys, fuel and paint interactions.
- **支持电脑与触屏操作，提供驾驶 HUD、车损与维修机制。**  
  Desktop and touchscreen controls, a driving HUD, damage and repair mechanics.
- **共用载具核心可供兼容的独立数据扩展使用。**  
  Shared vehicle core for compatible standalone data extensions.

## 安装 / Installation

1. 从 [Releases](../../releases) 下载对应的 .mcaddon 文件。
2. 使用 Minecraft 基岩版打开文件，在世界设置中启用配套行为包和资源包。
3. 兼容的游戏版本、详细更新记录与已知问题以具体 Release 为准。

1. Download the appropriate .mcaddon from [Releases](../../releases).
2. Open it with Minecraft Bedrock Edition, then enable the matching behavior and resource packs in your world settings.
3. Refer to the release notes for supported game versions, changes and known issues.

## 源码与开发 / Source and development

- [addon](addon)：核心行为包和资源包。 / Canonical core behavior and resource packs.
- [source](source)：可编辑模型、脚本及音频处理资料。 / Editable model, script and audio processing resources.
- 当前打包入口是 source/build-test-addon.py；旧的生成器仅作历史参考。 / Build with source/build-test-addon.py; historical generators are reference only.

```sh
python source/build-test-addon.py
```

## 许可证与致谢 / License & attribution

原创源码与素材采用 **GPL-3.0-only**，详见 [LICENSE](LICENSE)。第三方录音保留各自原许可，详见 [音效致谢](source/AUDIO-CREDITS.md) 及 [附加音效许可](addon/XiyiSantana_RP/SOUND-CREDITS.md)。捷达第三方模型不属于本 GPL 核心。

Original source and assets are licensed under **GPL-3.0-only**; see [LICENSE](LICENSE). Third-party recordings retain their individual licenses; see [audio credits](source/AUDIO-CREDITS.md) and [additional sound credits](addon/XiyiSantana_RP/SOUND-CREDITS.md). Third-party Jetta model assets are not part of this GPL core.

本项目是独立创作的 Minecraft Add-on，与 Mojang、Microsoft 或 Volkswagen 无官方隶属关系。

This is an independently created Minecraft add-on, not affiliated with or endorsed by Mojang, Microsoft or Volkswagen.
