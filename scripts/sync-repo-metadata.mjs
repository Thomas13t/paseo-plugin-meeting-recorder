// Fills repository, homepage and bugs in both manifests from the Git remote "origin".
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

let origin;
try {
  origin = execFileSync("git", ["remote", "get-url", "origin"], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
} catch {
  console.log("No origin remote: manifests left unchanged");
  process.exit(0);
}
// Normalize git@host:owner/repo and URLs with credentials to https://host/owner/repo.
const web = origin
  .replace(/^(?:ssh:\/\/)?git@([^:/]+)[:/]/, "https://$1/")
  .replace(/^(https?:\/\/)[^@/]+@/, "$1")
  .replace(/\.git$/, "")
  .replace(/\/$/, "");
for (const file of ["package.json", "paseo-plugin.json"]) {
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  manifest.repository = { type: "git", url: `git+${web}.git` };
  manifest.homepage = `${web}#readme`;
  manifest.bugs = { url: `${web}/issues` };
  writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
}
console.log(`Repository metadata set to ${web}`);
