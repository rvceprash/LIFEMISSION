export class AgentNetwork {
  constructor(config: unknown, name: string);
  config: Record<string, unknown>;
  name: string;
  findFrontMan(): string | null;
  classifyTool(ref: unknown): { kind: string; ref: unknown; spec?: unknown };
  metadata(): Record<string, unknown>;
}
export function validateNetwork(network: AgentNetwork): {
  errors: string[];
  warnings: string[];
  externals: string[];
  mcps: string[];
};
export function parseExternalAgent(ref: string, baseOrigin?: string): unknown;
