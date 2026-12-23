// Used only by tools/record.mjs: shows one scene on its own page and draws the exact moment it is asked for.
import { bannerScene } from "./scene-banner.js"; import { layersScene } from "./scene-layers.js"; import { syncScene } from "./scene-sync.js"; import { workflowScene } from "./scene-workflow.js";
const name = new URLSearchParams(location.search).get("scene"), host = document.querySelector("#stage"); document.body.dataset.scene = name;
document.fonts.load("650 20px 'Plus Jakarta Sans'").finally(() => { const s = { banner: bannerScene, workflow: workflowScene, layers: layersScene, sync3d: syncScene }[name](host); s.stage.tick = null; window.__scene = s; });
