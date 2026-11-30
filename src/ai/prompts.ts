import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface PromptTemplate {
  id: string;
  version: number;
  template: string;
  filePath: string;
}

export interface LoadPromptOptions {
  promptsDir?: string;
  override?: string;
}

export function defaultPromptsDir(): string {
  return path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../prompts",
  );
}

function readTemplate(filePath: string, id: string): PromptTemplate {
  const template = fs.readFileSync(filePath, "utf8");
  const versionMatch = /<!--\s*version:\s*(\d+)\s*-->/.exec(template);
  return {
    id,
    version: versionMatch ? Number(versionMatch[1]) : 1,
    template,
    filePath,
  };
}

function safeCandidate(baseDir: string, relative: string): string | null {
  const resolved = path.resolve(baseDir, relative);
  const root = path.resolve(baseDir);
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) {
    return null;
  }
  return resolved;
}

function firstExisting(candidates: string[]): string | null {
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

export function loadPrompt(
  name: string,
  variant: string,
  options: LoadPromptOptions = {},
): PromptTemplate {
  const promptsDir = options.promptsDir ?? defaultPromptsDir();
  const userDir = path.join(promptsDir, "user");
  const fileName = `${name}.${variant}.md`;

  if (options.override && options.override.trim()) {
    const override = options.override.trim();
    const candidates = [
      safeCandidate(userDir, override),
      safeCandidate(promptsDir, override),
      safeCandidate(userDir, fileName),
    ].filter((candidate): candidate is string => candidate !== null);
    const found = firstExisting(candidates);
    if (found) return readTemplate(found, `user:${path.basename(found)}`);
  }

  const candidates = [
    path.join(userDir, fileName),
    path.join(promptsDir, fileName),
  ];
  const found = firstExisting(candidates);
  if (!found) {
    throw new Error(`Prompt şablonu bulunamadı: ${fileName}`);
  }
  return readTemplate(found, path.basename(found));
}

export function renderTemplate(
  template: string,
  variables: Record<string, string | number>,
): string {
  return template.replace(/{{\s*([a-zA-Z0-9_]+)\s*}}/g, (_match, key: string) => {
    const value = variables[key];
    return value === undefined ? "" : String(value);
  });
}

export function listAvailablePrompts(promptsDir = defaultPromptsDir()): string[] {
  const results: string[] = [];
  for (const dir of [promptsDir, path.join(promptsDir, "user")]) {
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir)) {
      if (entry.endsWith(".md") && entry !== "README.md") {
        const prefix = path.relative(promptsDir, dir);
        results.push(prefix ? path.join(prefix, entry) : entry);
      }
    }
  }
  return results.sort();
}
