import fs from "node:fs";
import path from "node:path";
import type { ImageFitStatus, Plan, Scene } from "../ai/plan.js";
import { getImage, listImages } from "../images/storage.js";
import type { ImageEntry } from "../images/types.js";
import type { Stage, StageResult } from "./types.js";

export interface VisualSceneStatus {
  no: number;
  id: string;
  source: string;
  file: string | null;
  width: number | null;
  height: number | null;
  fitStatus: ImageFitStatus | null;
  status: "ready" | "pending_animation";
}

export interface VisualsManifest {
  version: number;
  updatedAt: string;
  videoType: string;
  targetAspect: string;
  ready: number;
  pending: number;
  scenes: VisualSceneStatus[];
}

export function aspectRatioValue(aspect: string): number {
  const [w, h] = aspect.split(":").map(Number);
  if (!w || !h) return 16 / 9;
  return w / h;
}

function findEntry(entries: ImageEntry[], file: string): ImageEntry | undefined {
  return entries.find((entry) => entry.file === file);
}

function normalizedPath(jobDir: string, file: string): string {
  return path.join(jobDir, "assets", "images", "normalized", file);
}

export function createVisualsStage(): Stage {
  return {
    key: "visuals",
    title: "Görsel",
    async run(context): Promise<StageResult> {
      const planPath = path.join(context.jobDir, "plan.json");
      if (!fs.existsSync(planPath)) {
        throw new Error("Görsel aşaması için plan.json yok");
      }
      const plan = JSON.parse(fs.readFileSync(planPath, "utf8")) as Plan;
      if (!plan.scenes || plan.scenes.length === 0) {
        throw new Error("Görsel aşaması için plan sahneleri yok");
      }

      const imagesBase = path.join(context.jobDir, "assets", "images");
      const entries = listImages(imagesBase);
      const missing: number[] = [];

      for (const scene of plan.scenes) {
        const image = scene.image;
        if (image.source !== "user") continue;
        const file = image.file;
        const exists =
          typeof file === "string" &&
          file.length > 0 &&
          fs.existsSync(normalizedPath(context.jobDir, file));
        if (!exists) missing.push(scene.no);
      }

      if (missing.length > 0 && !context.approved) {
        return {
          status: "waiting_approval",
          message: `Şu sahnelerde kullanıcı görseli eksik: ${missing.join(
            ", ",
          )}. Onaylarsanız bu sahneler 2.5D animasyona bırakılacak.`,
        };
      }

      const downgraded = new Set(missing);
      const manifestScenes: VisualSceneStatus[] = [];

      for (const scene of plan.scenes) {
        const image = scene.image;
        if (downgraded.has(scene.no)) {
          image.source = "animation_2_5d";
          image.file = null;
        }

        if (image.source === "user" && image.file) {
          const entry = findEntry(entries, image.file);
          const entryInfo = entry ?? getImage(imagesBase, image.file);
          const fileExists = fs.existsSync(
            normalizedPath(context.jobDir, image.file),
          );
          if (fileExists) {
            image.pending_animation = false;
            image.width = entryInfo?.width ?? image.width ?? null;
            image.height = entryInfo?.height ?? image.height ?? null;
            image.fit_status = entryInfo?.fitStatus ?? image.fit_status ?? null;
            manifestScenes.push(sceneStatus(scene, "ready"));
            continue;
          }
        }

        image.pending_animation = true;
        if (image.source === "user") {
          image.source = "animation_2_5d";
          image.file = null;
        }
        manifestScenes.push(sceneStatus(scene, "pending_animation"));
      }

      fs.writeFileSync(
        planPath,
        `${JSON.stringify(plan, null, 2)}\n`,
        "utf8",
      );

      const ready = manifestScenes.filter((scene) => scene.status === "ready").length;
      const pending = manifestScenes.length - ready;
      const manifest: VisualsManifest = {
        version: 1,
        updatedAt: new Date().toISOString(),
        videoType: plan.meta.videoType,
        targetAspect: plan.meta.aspectRatio,
        ready,
        pending,
        scenes: manifestScenes,
      };
      const manifestPath = path.join(
        context.jobDir,
        "assets",
        "visuals.manifest.json",
      );
      fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
      fs.writeFileSync(
        manifestPath,
        `${JSON.stringify(manifest, null, 2)}\n`,
        "utf8",
      );

      context.log(
        "visuals_manifest_written",
        `Görsel manifesti yazıldı: ${ready} hazır, ${pending} bekliyor`,
        { ready, pending },
      );

      return {
        status: "done",
        message: `Görseller hazır: ${ready} hazır, ${pending} 2.5D bekliyor`,
      };
    },
  };
}

function sceneStatus(
  scene: Scene,
  status: "ready" | "pending_animation",
): VisualSceneStatus {
  return {
    no: scene.no,
    id: scene.id,
    source: scene.image.source,
    file: scene.image.file,
    width: scene.image.width ?? null,
    height: scene.image.height ?? null,
    fitStatus: scene.image.fit_status ?? null,
    status,
  };
}
