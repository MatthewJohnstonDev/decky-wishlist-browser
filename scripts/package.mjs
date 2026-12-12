import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");

const PLUGIN_SLUG = "decky-wishlist-browser";
const REQUIRED_FILES = [
  "plugin.json",
  "package.json",
  "main.py",
  "dist/index.js",
  "README.md",
  "LICENSE",
];
const REQUIRED_DIRS = ["py_modules"];

function collectPythonFiles(rootDir, relBase = "") {
  const out = [];
  for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
    if (entry.name === "__pycache__" || entry.name.endsWith(".pyc")) continue;
    const full = path.join(rootDir, entry.name);
    const rel = relBase ? path.join(relBase, entry.name) : entry.name;
    if (entry.isDirectory()) {
      out.push(...collectPythonFiles(full, rel));
    } else if (entry.isFile() && entry.name.endsWith(".py")) {
      out.push(rel);
    }
  }
  return out;
}

for (const relPath of REQUIRED_FILES) {
  const fullPath = path.join(projectRoot, relPath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Missing required build artifact: ${relPath}. Run "npm run build" first.`);
  }
}

const extraModuleFiles = [];
for (const dirName of REQUIRED_DIRS) {
  const fullDir = path.join(projectRoot, dirName);
  if (!fs.existsSync(fullDir) || !fs.statSync(fullDir).isDirectory()) {
    throw new Error(`Missing required directory: ${dirName}.`);
  }
  const pyFiles = collectPythonFiles(fullDir, dirName);
  if (pyFiles.length === 0) {
    throw new Error(`No Python modules found in ${dirName}.`);
  }
  extraModuleFiles.push(...pyFiles);
}

const buildDir = path.join(projectRoot, "build");
const stageRoot = path.join(buildDir, "_stage");
const pluginStageDir = path.join(stageRoot, PLUGIN_SLUG);
const zipPath = path.join(buildDir, `${PLUGIN_SLUG}.zip`);

fs.rmSync(stageRoot, { recursive: true, force: true });
fs.mkdirSync(pluginStageDir, { recursive: true });
if (fs.existsSync(zipPath)) {
  fs.rmSync(zipPath, { force: true });
}

fs.copyFileSync(path.join(projectRoot, "node_modules/dashjs/LICENSE.md"), path.join(pluginStageDir, "dashjs-LICENSE.md"));
fs.copyFileSync(path.join(projectRoot, "node_modules/dashjs/dist/modern/esm/dash.all.min.js.LICENSE.txt"), path.join(pluginStageDir, "dashjs-notices.txt"));

for (const relPath of [...REQUIRED_FILES, ...extraModuleFiles]) {
  const src = path.join(projectRoot, relPath);
  const dest = path.join(pluginStageDir, relPath);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

if (process.platform === "win32") {
  // Build zip using .NET ZipFile with forward-slash entry paths so SteamOS/Linux unzip extracts cleanly
  const psScript = `
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$stageRoot = '${stageRoot.replace(/'/g, "''")}'
$zipPath = '${zipPath.replace(/'/g, "''")}'
$zip = [System.IO.Compression.ZipFile]::Open($zipPath, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  Get-ChildItem -Path $stageRoot -Recurse -File | ForEach-Object {
    $rel = $_.FullName.Substring($stageRoot.Length).TrimStart('\\', '/') -replace '\\\\', '/'
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, $rel, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
  }
} finally {
  $zip.Dispose()
}
`;
  execFileSync("powershell.exe", ["-NoProfile", "-Command", psScript], {
    stdio: "inherit",
  });
} else {
  execFileSync("zip", ["-r", zipPath, PLUGIN_SLUG], {
    cwd: stageRoot,
    stdio: "inherit",
  });
}

fs.rmSync(stageRoot, { recursive: true, force: true });
console.log(`Packaged Decky plugin to: ${zipPath}`);
