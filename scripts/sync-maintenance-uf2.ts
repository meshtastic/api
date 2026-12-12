import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { collectOtafixImages } from "../tools/eraseImages.js";

// Run by .github/workflows/sync-maintenance-uf2.yml, manually dispatched by whoever cuts a new
// nRF52 bootloader release — never scheduled, and never auto-merged. Unlike deviceLinks.json (a pure
// pass-through catalog), this data gates an irreversible bootloader write, so a new board's
// Board-ID needs a human to confirm it on real hardware before it's trusted; this script updates
// digests for boards it already knows and calls out anything it doesn't, rather than guessing.
//
// Usage: tsx scripts/sync-maintenance-uf2.ts <otafixReleaseTag>

const REPO = "meshtastic/nRF52_Bootloader";
const DATA_PATH = new URL("../data/maintenanceUf2.json", import.meta.url);
const OTAFIX_DIR = fileURLToPath(
  new URL("../static/maintenanceUf2/otafix/", import.meta.url),
);
const PIN_BINARIES = fileURLToPath(
  new URL("../tools/pin-binaries.sh", import.meta.url),
);
const ASSET_FILE_RE = /^update-(.+)_bootloader-(.+)_nosd\.uf2$/;

interface Manifest {
  manifestVersion: number;
  otafixReleaseTag: string;
  otafixBase: string;
  erase: unknown; // untouched by this script — see maintenanceUf2.ts for the real shape
  otafixByBoardId: Record<
    string,
    {
      otafixBoardSlug: string;
      sha256: string;
      targetOverrides?: Record<
        string,
        { otafixBoardSlug: string; sha256: string }
      >;
    }
  >;
  otafixSupportedTargets: string[];
  otafixBleDfuByTarget?: Record<
    string,
    {
      otafixBoardSlug: string;
      softDevice: string;
      bleModel: string;
      stockBleModels?: string[];
      sha256: string;
    }
  >;
}

const tag = process.argv[2];
if (!tag) {
  console.error(
    "usage: tsx scripts/sync-maintenance-uf2.ts <otafixReleaseTag>",
  );
  process.exit(1);
}

const manifest: Manifest = JSON.parse(readFileSync(DATA_PATH, "utf8"));

const workdir = mkdtempSync(join(tmpdir(), "otafix-sync-"));
console.log(
  `Downloading release assets for ${REPO}@${tag} into ${workdir} ...`,
);
execFileSync(
  "gh",
  [
    "release",
    "download",
    tag,
    "--repo",
    REPO,
    "--pattern",
    "update-*_nosd.uf2",
    "--pattern",
    "*_bootloader-*_s140_*.zip",
    "--dir",
    workdir,
  ],
  {
    stdio: "inherit",
  },
);

// A slug can map from several Board-IDs (a vendor's stock bootloader reporting its own), so every
// one of them takes the new digest.
const boardIdsBySlug = new Map<string, string[]>();
for (const [boardId, e] of Object.entries(manifest.otafixByBoardId)) {
  boardIdsBySlug.set(e.otafixBoardSlug, [
    ...(boardIdsBySlug.get(e.otafixBoardSlug) ?? []),
    boardId,
  ]);
}

const changedBoards: string[] = [];
const unmappedAssets: string[] = [];

for (const fileName of readdirSync(workdir)) {
  const match = ASSET_FILE_RE.exec(fileName);
  if (!match) continue;
  const [, board, assetTag] = match;
  if (assetTag !== tag) continue; // defensive — gh should only have downloaded this tag's assets

  const sha256 = createHash("sha256")
    .update(readFileSync(join(workdir, fileName)))
    .digest("hex");
  const boardIds = boardIdsBySlug.get(board);
  if (!boardIds) {
    unmappedAssets.push(
      `${fileName} (board slug "${board}" has no Board-ID mapping yet)`,
    );
    continue;
  }

  for (const boardId of boardIds) {
    const entry = manifest.otafixByBoardId[boardId];
    if (entry.sha256 === sha256) continue;
    console.log(`  ${boardId} (${board}): digest changed`);
    entry.sha256 = sha256;
    changedBoards.push(boardId);
  }
  // The same asset may also be pinned as another row's target override; keep those in step.
  for (const [parentId, parent] of Object.entries(manifest.otafixByBoardId)) {
    for (const [target, override] of Object.entries(
      parent.targetOverrides ?? {},
    )) {
      if (override.otafixBoardSlug !== board || override.sha256 === sha256)
        continue;
      console.log(
        `  ${parentId} override ${target} (${board}): digest changed`,
      );
      override.sha256 = sha256;
      changedBoards.push(`${parentId}/${target}`);
    }
  }
}

// BLE DFU packages: a row keeps its target, slug, SoftDevice and DIS model (confirmed on hardware)
// and only takes the new digest. A row whose package is missing from the release is reported.
for (const [target, entry] of Object.entries(
  manifest.otafixBleDfuByTarget ?? {},
)) {
  const fileName = `${entry.otafixBoardSlug}_bootloader-${tag}_s140_${entry.softDevice}.zip`;
  let bytes: Buffer;
  try {
    bytes = readFileSync(join(workdir, fileName));
  } catch {
    unmappedAssets.push(
      `${fileName} (otafixBleDfuByTarget["${target}"] has no package in this release)`,
    );
    continue;
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (entry.sha256 === sha256) continue;
  console.log(`  BLE ${target} (${fileName}): digest changed`);
  entry.sha256 = sha256;
  changedBoards.push(`ble/${target}`);
}

manifest.otafixReleaseTag = tag;
manifest.otafixBase = `https://github.com/${REPO}/releases/download/${tag}`;

writeFileSync(DATA_PATH, `${JSON.stringify(manifest, null, 2)}\n`);

// Vendor the bootloader images the manifest now names: GitHub release downloads carry no CORS
// headers, so the web flasher fetches them from this API. Earlier tags' files leave the repo; R2
// keeps their published copies, since deploy never deletes.
const missingAssets: string[] = [];
rmSync(OTAFIX_DIR, { recursive: true, force: true });
mkdirSync(OTAFIX_DIR, { recursive: true });
for (const { fileName } of collectOtafixImages(manifest)) {
  const source = join(workdir, fileName);
  if (!existsSync(source)) {
    missingAssets.push(fileName);
    continue;
  }
  copyFileSync(source, join(OTAFIX_DIR, fileName));
}
// Adding and retiring these files is the deliberate change pin-binaries.sh exists for.
execFileSync("bash", [PIN_BINARIES], { stdio: "inherit" });

const summaryLines = [
  `## OTAFIX sync: ${tag}`,
  "",
  changedBoards.length > 0
    ? `Digest updated for ${changedBoards.length} board(s): ${changedBoards.join(", ")}`
    : "No digest changes for already-mapped boards.",
  "",
];
if (missingAssets.length > 0) {
  summaryLines.push(
    `**${missingAssets.length} image(s) the manifest names are missing from the release:**`,
    "",
    ...missingAssets.map((a) => `- ${a}`),
    "",
  );
}
if (unmappedAssets.length > 0) {
  summaryLines.push(
    `**${unmappedAssets.length} release asset(s) have no Board-ID mapping and were NOT added:**`,
    "",
    ...unmappedAssets.map((a) => `- ${a}`),
    "",
    "Someone must confirm each new board's `Board-ID:` on real hardware (read it off " +
      "`INFO_UF2.TXT` on a mounted device) before adding a row to `otafixByBoardId` — this " +
      "script will not guess a mapping.",
  );
}
writeFileSync("otafix-sync-summary.md", `${summaryLines.join("\n")}\n`);
console.log(summaryLines.join("\n"));
