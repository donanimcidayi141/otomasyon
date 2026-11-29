import { DummyAgent } from "./dummy.js";
import { AgentRegistry } from "./registry.js";

export function createDefaultAgentRegistry(): AgentRegistry {
  const registry = new AgentRegistry();
  registry.register(new DummyAgent());
  return registry;
}

export { AgentRegistry };
export { DummyAgent };
export * from "./types.js";
