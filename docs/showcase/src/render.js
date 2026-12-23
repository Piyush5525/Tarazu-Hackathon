// Used only by tools/record.mjs: shows one scene on its own page and draws the exact moment it is asked for.
import { bannerScene } from "./scene-banner.js"; import { buttonScene, iconScene, lineupScene, proofScene, taraScene } from "./scene-extras.js"; import { layersScene } from "./scene-layers.js"; import { syncScene } from "./scene-sync.js"; import { workflowScene } from "./scene-workflow.js";
const name = new URLSearchParams(location.search).get("scene"), host = document.querySelector("#stage"), SCENES = { banner: bannerScene, workflow: workflowScene, layers: layersScene, sync3d: syncScene, lineup: lineupScene, tara3d: taraScene, proof: proofScene };
document.body.dataset.scene = name; document.body.classList.toggle("clear", !SCENES[name]);
Promise.all(["650 20px 'Plus Jakarta Sans'", "400 40px 'Instrument Serif'"].map((f) => document.fonts.load(f))).finally(() => {
  const s = name.startsWith("icon-") ? iconScene(host, name.slice(5)) : name.startsWith("btn-") ? buttonScene(host, name) : SCENES[name](host);
  s.stage.tick = null; s.stage.steady = true; s.stage.renderer.setPixelRatio(devicePixelRatio); s.stage.renderer.setSize(host.clientWidth, host.clientHeight, false); window.__scene = s;
});
