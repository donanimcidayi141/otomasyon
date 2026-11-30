import { execFile } from "node:child_process";
import fs from "node:fs";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface ToolStatus {
  ok: boolean;
  ffmpeg: string | null;
  ffprobe: string | null;
  message: string;
}

export interface NormalizeOptions {
  sampleRate: number;
  trimSilence: boolean;
}

export interface AudioTools {
  checkAvailable(): Promise<ToolStatus>;
  duration(file: string): Promise<number>;
  isAudio(file: string): Promise<boolean>;
  normalize(input: string, output: string, options: NormalizeOptions): Promise<{ durationSec: number }>;
  concatWav(inputs: string[], output: string): Promise<{ durationSec: number }>;
}

export interface FfmpegOptions {
  ffmpegPath?: string;
  ffprobePath?: string;
}

export class FfmpegAudioTools implements AudioTools {
  private readonly ffmpeg: string;
  private readonly ffprobe: string;

  constructor(options: FfmpegOptions = {}) {
    this.ffmpeg = options.ffmpegPath ?? "ffmpeg";
    this.ffprobe = options.ffprobePath ?? "ffprobe";
  }

  async checkAvailable(): Promise<ToolStatus> {
    const ffmpeg = await this.which(this.ffmpeg);
    const ffprobe = await this.which(this.ffprobe);
    if (ffmpeg && ffprobe) {
      return { ok: true, ffmpeg, ffprobe, message: "ffmpeg ve ffprobe hazır" };
    }
    const missing = [
      !ffmpeg ? "ffmpeg" : null,
      !ffprobe ? "ffprobe" : null,
    ].filter((item): item is string => item !== null);
    return {
      ok: false,
      ffmpeg,
      ffprobe,
      message:
        `Ses araçları eksik: ${missing.join(", ")}. ` +
        "Linux: sudo pacman -S ffmpeg (Arch) ya da sudo apt install ffmpeg (Debian/Ubuntu).",
    };
  }

  async duration(file: string): Promise<number> {
    const { stdout } = await execFileAsync(this.ffprobe, [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      file,
    ]);
    const value = Number(stdout.trim());
    if (!Number.isFinite(value) || value < 0) {
      throw new Error(`Süre ölçülemedi: ${file}`);
    }
    return value;
  }

  async isAudio(file: string): Promise<boolean> {
    if (!fs.existsSync(file)) return false;
    try {
      const { stdout } = await execFileAsync(this.ffprobe, [
        "-v",
        "error",
        "-show_entries",
        "stream=codec_type",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        file,
      ]);
      const types = stdout
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
      return types.includes("audio");
    } catch {
      return false;
    }
  }

  async normalize(
    input: string,
    output: string,
    options: NormalizeOptions,
  ): Promise<{ durationSec: number }> {
    const filters: string[] = [];
    if (options.trimSilence) {
      filters.push(
        "silenceremove=start_periods=1:start_duration=0.1:start_threshold=-50dB:" +
          "stop_periods=-1:stop_duration=0.1:stop_threshold=-50dB",
      );
    }
    filters.push("loudnorm=I=-16:TP=-1.5:LRA=11");
    const args = [
      "-y",
      "-hide_banner",
      "-loglevel",
      "error",
      "-i",
      input,
      "-ac",
      "1",
      "-ar",
      String(options.sampleRate),
      "-c:a",
      "pcm_s16le",
      "-af",
      filters.join(","),
      output,
    ];
    await execFileAsync(this.ffmpeg, args);
    return { durationSec: await this.duration(output) };
  }

  async concatWav(
    inputs: string[],
    output: string,
  ): Promise<{ durationSec: number }> {
    if (inputs.length === 0) {
      throw new Error("Birleştirilecek ses yok");
    }
    if (inputs.length === 1) {
      fs.copyFileSync(inputs[0]!, output);
      return { durationSec: await this.duration(output) };
    }
    const listFile = `${output}.concat.txt`;
    const content = inputs.map((file) => `file '${file}'`).join("\n");
    fs.writeFileSync(listFile, `${content}\n`, "utf8");
    try {
      await execFileAsync(this.ffmpeg, [
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        listFile,
        "-c",
        "copy",
        output,
      ]);
    } finally {
      fs.rmSync(listFile, { force: true });
    }
    return { durationSec: await this.duration(output) };
  }

  private async which(binary: string): Promise<string | null> {
    try {
      await execFileAsync(binary, ["-version"]);
      return binary;
    } catch {
      return null;
    }
  }
}
