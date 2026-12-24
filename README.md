# 惜忆载具：大众·桑塔纳2000 | Xiyi Santana 2000

适用于 Minecraft 基岩版的独立载具 Add-on。包含四席乘坐、车门和后备箱、前进／倒车、坡度悬挂、灯光，以及触屏主驾驶的可折叠车控浮层。行为包和资源包需要同时启用。 创造栏使用大众车标道具生成车辆。

An independently authored Minecraft Bedrock vehicle add-on with four seats, working doors and trunk, suspension, lights, and a collapsible touch driving panel. Enable both packs together. Use the VW-badge item in Creative to spawn the vehicle.

## Build / 构建

Current release: **2026.1224.1**. The authoritative behavior/resource pack sources are in `addon/`. The shared vehicle runtime supports the Santana and registered data-only vehicle extensions, including the owner/key replacement workflow and operator player-selection form.

```sh
python source/build-test-addon.py
```

The script validates the current manifests and packs the current addon source into `dist/`. The historical procedural generator is saved as `source/build-test-addon-legacy.py` for reference; do not use it to regenerate the current release. The original Blockbench model and audio build sources are retained for editing. The 2025 Jetta GLI third-party art is NOT included in this GPL repository.

## License / 许可

Original source and assets: GPL-3.0-only; see [LICENSE](LICENSE). The two upstream recordings remain CC0; see [sound credits](source/AUDIO-CREDITS.md). No third-party UI pack or vanilla resource files are bundled. Not an official Minecraft or Volkswagen product.

## Latest package / 最新发布包

[Release v2026.1224.1](../../releases/tag/v2026.1224.1)

- `XiyiVehicles-Core-2026.1224.1.mcaddon` — SHA-256 `20e65b7c083ce95ec27168ef425a7d12fb00e598079deb79ce0abcf50287b545`

Third-party sound recordings retain their individual licenses; see source/AUDIO-CREDITS.md and addon/XiyiSantana_RP/SOUND-CREDITS.md.
