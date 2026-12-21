# 惜忆载具：大众·桑塔纳2000 | Xiyi Santana 2000

适用于 Minecraft 基岩版的独立载具 Add-on。包含四席乘坐、车门和后备箱、前进／倒车、坡度悬挂、灯光，以及触屏主驾驶的可折叠车控浮层。行为包和资源包需要同时启用。 创造栏使用大众车标道具生成车辆。

An independently authored Minecraft Bedrock vehicle add-on with four seats, working doors and trunk, suspension, lights, and a collapsible touch driving panel. Enable both packs together. Use the VW-badge item in Creative to spawn the vehicle.

## Build / 构建

Requires Python 3.11+ and Node.js. Run from the repository root:

```sh
python -m pip install -r requirements.txt
python source/build-audio.py
python source/build-test-addon.py
node source/test-runtime.mjs --attached
```

The build writes an importable `.mcaddon` to `dist/`. The Blockbench model and unbundled build sources are included. English and Simplified Chinese pack names are supplied in both packs.

## License / 许可

Original source and assets: GPL-3.0-only; see [LICENSE](LICENSE). The two upstream recordings remain CC0; see [sound credits](source/AUDIO-CREDITS.md). No third-party UI pack or vanilla resource files are bundled. Not an official Minecraft or Volkswagen product.
