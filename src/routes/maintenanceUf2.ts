import { readFileSync } from "node:fs";
import type { Response } from "@tinyhttp/app";
import { app } from "../index.js";
import { getMaintenanceUf2Manifest } from "../lib/maintenanceUf2.js";

// Vendored erase-image binaries — see maintenanceUf2.ts for why these are hosted here rather
// than at web-flasher's public/uf2/. :file is constrained to a bare "<name>.uf2" so it can never
// escape this directory; the manifest's own fileName values are the only ones that ever resolve.
const ASSET_DIR = new URL("../../static/maintenanceUf2/", import.meta.url);
const FILE_RE = /^([a-z0-9_-]+\.uf2)$/;
// OTAFIX bootloader images under their release asset names; see scripts/sync-maintenance-uf2.ts.
const OTAFIX_DIR = new URL(
  "../../static/maintenanceUf2/otafix/",
  import.meta.url,
);
const OTAFIX_FILE_RE =
  /^(update-[a-z0-9_.]+_bootloader-[A-Za-z0-9._-]+_nosd\.uf2)$/;

// Cache each asset buffer by path on first request — files only change on redeploy.
const assetCache = new Map<string, Buffer>();

const serveAsset = (res: Response, dir: URL, fileName: string | undefined) => {
  if (!fileName) return res.sendStatus(404);
  const url = new URL(fileName, dir);

  try {
    let asset = assetCache.get(url.href);
    if (!asset) {
      asset = readFileSync(url);
      assetCache.set(url.href, asset);
    }
    res.setHeader("Content-Type", "application/octet-stream");
    return res.send(asset);
  } catch (err) {
    // A missing asset is a genuine 404; permission/I/O errors mean it should exist and storage
    // is unhealthy — surface those as 502, don't hide them behind a cacheable 404.
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return res.sendStatus(404);
    }
    console.error("maintenanceUf2/asset", err);
    return res.sendStatus(502);
  }
};

export const MaintenanceUf2Routes = () => {
  app.get("resource/maintenanceUf2", (_req, res) => {
    try {
      res.json(getMaintenanceUf2Manifest());
    } catch (err) {
      console.error("maintenanceUf2", err);
      res.sendStatus(502);
    }
  });

  app.get("resource/maintenanceUf2/asset/:file", (req, res) =>
    serveAsset(res, ASSET_DIR, FILE_RE.exec(req.params.file ?? "")?.[1]),
  );

  app.get("resource/maintenanceUf2/otafix/:file", (req, res) =>
    serveAsset(
      res,
      OTAFIX_DIR,
      OTAFIX_FILE_RE.exec(req.params.file ?? "")?.[1],
    ),
  );
};
