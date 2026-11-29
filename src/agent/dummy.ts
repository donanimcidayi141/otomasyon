import fs from "node:fs";
import path from "node:path";
import type { AgentAdapter, AgentRunResult, AgentTask } from "./types.js";

export class DummyAgent implements AgentAdapter {
  readonly name = "dummy";

  async run(task: AgentTask): Promise<AgentRunResult> {
    fs.mkdirSync(task.outputDir, { recursive: true });
    const notePath = path.join(task.outputDir, `agent-${task.stage}.md`);
    fs.writeFileSync(
      notePath,
      `# Sahte ajan çıktısı\n\nAşama: ${task.stage}\n\nHenüz uygulanmadı.\n`,
      "utf8",
    );
    return { status: "done", message: "dummy ajan tamamladı" };
  }
}
