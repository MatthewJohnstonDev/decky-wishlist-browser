import { readFileSync } from "node:fs";
import deckyPlugin from "@decky/rollup";

const manifest = JSON.parse(readFileSync("plugin.json", "utf8"));
const dash = readFileSync("node_modules/dashjs/dist/modern/esm/dash.all.min.js", "utf8")
  .replace(/\n\/\/# sourceMappingURL=[^\n]*\s*$/, "\n");
const asset = "assets/dash.all.min.js";

// Decky loads the entry module from a blob. Relative dynamic imports cannot
// resolve from there, so use the same local asset route as @decky/rollup.
const config = deckyPlugin({});
config.external.push("dashjs");
config.output.paths = {
  dashjs: `http://127.0.0.1:1337/plugins/${encodeURIComponent(manifest.name)}/${asset}`,
};
config.plugins.push({
  name: "local-dash-player",
  generateBundle() {
    this.emitFile({ type: "asset", fileName: asset, source: dash });
  },
});
export default config;
