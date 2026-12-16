// Builds a signed release and publishes it on GitHub, which the in-app updater picks up.
// Usage: npm run release -- [version] ["what changed"]   (version defaults to the next patch)
import { execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const REPO = "WeeceWad/games-launcher";
const KEY = path.join(os.homedir(), ".tauri", "games-launcher.key");
const run = (cmd, env) => execSync(cmd, { stdio: "inherit", env: { ...process.env, ...env } });
const json = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const save = (p, v) => fs.writeFileSync(p, JSON.stringify(v, null, 2) + "\n");

if (!fs.existsSync(KEY)) throw new Error(`Signing key not found at ${KEY}`);
if (execSync("git status --porcelain").toString().trim() === "" && process.argv[2] === undefined) {
  console.log("Nothing changed since the last commit; releasing anyway.");
}

const pkg = json("package.json");
const [maj, min, pat] = pkg.version.split(".").map(Number);
const version = process.argv[2] || `${maj}.${min}.${pat + 1}`;
const notes = process.argv[3] || `Version ${version}`;

pkg.version = version;
save("package.json", pkg);
const conf = json("src-tauri/tauri.conf.json");
conf.version = version;
save("src-tauri/tauri.conf.json", conf);
const cargo = "src-tauri/Cargo.toml";
fs.writeFileSync(cargo, fs.readFileSync(cargo, "utf8").replace(/^version = ".*"$/m, `version = "${version}"`));

run("npx tauri build", { TAURI_SIGNING_PRIVATE_KEY: KEY, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "" });

const dir = "src-tauri/target/release/bundle/nsis";
const built = path.join(dir, `Games Launcher_${version}_x64-setup.exe`);
const out = path.join(dir, "upload");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out);
const setup = `GamesLauncher_${version}_x64-setup.exe`;
fs.copyFileSync(built, path.join(out, setup));
save(path.join(out, "latest.json"), {
  version,
  notes,
  pub_date: new Date().toISOString(),
  platforms: {
    "windows-x86_64": {
      signature: fs.readFileSync(built + ".sig", "utf8").trim(),
      url: `https://github.com/${REPO}/releases/download/v${version}/${setup}`,
    },
  },
});

run("git add -A");
if (execSync("git status --porcelain").toString().trim()) run(`git commit -m "Release v${version}"`);
run(`git tag v${version}`);
run("git push --follow-tags origin HEAD");
run(`gh release create v${version} "${path.join(out, setup)}" "${path.join(out, "latest.json")}" --repo ${REPO} --title "v${version}" --notes "${notes.replace(/"/g, "'")}"`);
console.log(`\nReleased v${version}. Installed copies will offer the update on their next check.`);
