import fs from "node:fs";
import path from "node:path";
import type { Plan, PlanMeta, Scene } from "../ai/plan.js";
import type { Settings } from "../db/settings.js";
import { TtsService } from "../audio/tts.js";
import type { ProviderId, TtsProvider } from "../audio/providers/types.js";
import type { AudioTools } from "../audio/tools.js";
import type { Stage, StageResult } from "./types.js";

export interface AudioStageOptions {
  tools: AudioTools;
  providers: TtsProvider[];
  getSettings: () => Settings;
  sampleRate: number;
  trimSilence: boolean;
  recordUsage?: (
    provider: ProviderId,
    chars: number,
  ) => { used: number; cap: number; ratio: number } | void;
}

function safeSceneFile(audioDir: string, file: string): string | null {
  if (!file || file.includes("/") || file.includes("\\") || file.includes("..")) {
    return null;
  }
  const resolved = path.resolve(audioDir, file);
  const root = path.resolve(audioDir);
  if (!resolved.startsWith(root + path.sep)) return null;
  return resolved;
}

function resolveVoice(scene: Scene, plan: Plan, settings: Settings): string {
  const speaker = scene.speaker && scene.speaker.length > 0 ? scene.speaker : "narrator";
  if (speaker !== "narrator") {
    const character = plan.characters.find((item) => item.id === speaker);
    if (character?.voice) return character.voice;
  }
  return plan.meta.narratorVoice || settings.defaultVoice;
}

export function createAudioStage(options: AudioStageOptions): Stage {
  return {
    key: "audio",
    title: "Ses",
    async run(context): Promise<StageResult> {
      const toolStatus = await options.tools.checkAvailable();
      if (!toolStatus.ok) {
        throw new Error(toolStatus.message);
      }

      const planPath = path.join(context.jobDir, "plan.json");
      if (!fs.existsSync(planPath)) {
        throw new Error("Seslendirme için plan.json yok");
      }
      const plan = JSON.parse(fs.readFileSync(planPath, "utf8")) as Plan;
      if (!plan || !Array.isArray(plan.scenes) || plan.scenes.length === 0) {
        throw new Error("Seslendirme için geçerli bir plan.json yok");
      }

      const settings = options.getSettings();
      const audioDir = path.join(context.jobDir, "assets", "audio");
      const cacheDir = path.join(audioDir, "cache");
      const workDir = path.join(audioDir, "work");
      fs.mkdirSync(audioDir, { recursive: true });

      const missingUser: number[] = [];
      for (const scene of plan.scenes) {
        if (scene.audio.source !== "user") continue;
        const resolved = scene.audio.file
          ? safeSceneFile(audioDir, scene.audio.file)
          : null;
        if (!resolved || !fs.existsSync(resolved)) {
          missingUser.push(scene.no);
        }
      }

      if (missingUser.length > 0 && !context.approved) {
        return {
          status: "waiting_approval",
          message: `Şu sahnelerde kullanıcı sesi eksik: ${missingUser.join(
            ", ",
          )}. Onaylarsanız bu sahneler otomatik seslendirilecek.`,
        };
      }

      const approvedMissing = new Set(missingUser);
      const tts = new TtsService({
        providers: options.providers,
        tools: options.tools,
        sampleRate: options.sampleRate,
        trimSilence: options.trimSilence,
        cacheDir,
        workDir,
        lang: plan.meta.language,
        log: context.log,
        recordUsage: (provider, chars) => {
          const usage = options.recordUsage?.(provider, chars);
          if (usage && usage.cap > 0 && usage.ratio >= 0.9) {
            context.log(
              "tts_usage_warning",
              `${provider} aylık kullanım %${Math.round(usage.ratio * 100)} (${usage.used}/${usage.cap})`,
              { provider, ...usage },
            );
          }
        },
      });

      let total = 0;
      for (const scene of plan.scenes) {
        const target = path.join(audioDir, `scene-${scene.no}.wav`);
        const timingsPath = path.join(audioDir, `scene-${scene.no}.timings.json`);
        const existingFile = scene.audio.file
          ? safeSceneFile(audioDir, scene.audio.file)
          : null;
        const alreadyDone =
          scene.audio.duration_sec !== undefined &&
          scene.audio.duration_sec > 0 &&
          existingFile !== null &&
          fs.existsSync(existingFile) &&
          !approvedMissing.has(scene.no);

        if (alreadyDone) {
          total += scene.audio.duration_sec ?? 0;
          continue;
        }

        const useAuto =
          scene.audio.source === "auto" || approvedMissing.has(scene.no);

        try {
          if (!useAuto) {
            const source = existingFile;
            if (!source || !fs.existsSync(source)) {
              throw new Error(`Sahne ${scene.no}: kullanıcı sesi bulunamadı`);
            }
            let durationSec: number;
            if (source === target) {
              durationSec = await options.tools.duration(target);
            } else {
              durationSec = (
                await options.tools.normalize(source, target, {
                  sampleRate: options.sampleRate,
                  trimSilence: options.trimSilence,
                })
              ).durationSec;
            }
            scene.audio = {
              source: "user",
              file: `scene-${scene.no}.wav`,
              duration_sec: Math.round(durationSec * 1000) / 1000,
              provider: "user",
              timings_file: null,
            };
            total += durationSec;
            context.log("audio_scene_ready", `Sahne ${scene.no}: kullanıcı sesi hazırlandı`, {
              scene: scene.no,
              provider: "user",
            });
          } else {
            const voice = resolveVoice(scene, plan, settings);
            const result = await tts.synthesize({
              text: scene.narration,
              voice,
              chain: settings.ttsChain,
              outPath: target,
              timingsPath,
            });
            scene.audio = {
              source: "auto",
              file: `scene-${scene.no}.wav`,
              duration_sec: Math.round(result.durationSec * 1000) / 1000,
              provider: result.provider,
              timings_file: result.timingsFile
                ? `scene-${scene.no}.timings.json`
                : null,
            };
            total += result.durationSec;
            context.log(
              "audio_scene_ready",
              `Sahne ${scene.no}: ${result.provider} ile seslendirildi`,
              {
                scene: scene.no,
                provider: result.provider,
                voice,
                cached: result.cached,
              },
            );
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          throw new Error(`Sahne ${scene.no} seslendirilemedi: ${message}`);
        }
      }

      const meta: PlanMeta = {
        ...plan.meta,
        totalDurationSeconds: Math.round(total * 1000) / 1000,
      };
      const updated: Plan = { ...plan, meta };
      fs.writeFileSync(planPath, `${JSON.stringify(updated, null, 2)}\n`, "utf8");

      if (meta.videoType === "short" && total > 60) {
        context.log(
          "audio_duration_warning",
          `Kısa video hedefi aşıldı: toplam ${total.toFixed(1)} sn > 60 sn`,
          { totalDurationSeconds: total },
        );
      }

      return {
        status: "done",
        message: `Ses hazır (${plan.scenes.length} sahne, ${total.toFixed(1)} sn)`,
      };
    },
  };
}
