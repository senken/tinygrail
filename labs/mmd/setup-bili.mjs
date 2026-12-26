import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
const tools = join(process.env.TG3D_ROOT || "G:/models/tg3d", "bili", "tools");
await mkdir(tools, { recursive: true });
async function install(pkg, path, hash) {
  const archive = join(tools, "install-" + process.pid + ".tgz");
  try {
    execFileSync("curl", ["-fsSL", "https://registry.npmjs.org/" + pkg, "-o", archive], {
      windowsHide: true,
    });
    if (
      createHash("sha256")
        .update(await readFile(archive))
        .digest("hex")
        .toUpperCase() !== hash
    )
      throw Error("包校验失败");
    execFileSync(
      "tar",
      ["-xf", archive, "--strip-components=" + (path.split("/").length - 1), "-C", tools, path],
      { windowsHide: true }
    );
  } finally {
    await rm(archive, { force: true });
  }
}
await install(
  "qrcode-generator/-/qrcode-generator-2.0.4.tgz",
  "package/dist/qrcode.mjs",
  "02E2E18A99A90B02DAD940851F59B7C3C5FD1AB79CBDECE8595CB06328878159"
);
if (process.platform === "win32" && process.arch === "x64")
  await install(
    "@ffmpeg-installer/win32-x64/-/win32-x64-4.1.0.tgz",
    "package/ffmpeg.exe",
    "2AA313BE3585994D710197BC4196F5FCBB6A1469BE1013B24D200E45D773592F"
  );
