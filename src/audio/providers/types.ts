export type ProviderId = "edge" | "piper" | "google";

export interface VoiceInfo {
  id: string;
  name?: string;
  gender?: string;
  locale?: string;
}

export interface WordTiming {
  word: string;
  start: number;
  end: number;
}

export interface TtsSynthesizeInput {
  text: string;
  voice: string;
  lang: string;
  workDir: string;
}

export interface TtsSynthesizeOutput {
  rawPath: string;
  timings: WordTiming[] | null;
  reportedDurationSec?: number;
}

export interface TtsProvider {
  readonly name: ProviderId;
  isAvailable(): Promise<boolean>;
  listVoices(lang: string): Promise<VoiceInfo[]>;
  synthesize(input: TtsSynthesizeInput): Promise<TtsSynthesizeOutput>;
  maxChars(): number;
}

export type CommandRunner = (
  command: string,
  args: string[],
  options?: { input?: string; timeoutMs?: number },
) => Promise<{ stdout: string; stderr: string }>;
