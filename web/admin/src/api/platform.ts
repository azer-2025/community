// 审计与计量 · MCP 服务（A）：/api/platform/services*

export type Risk = 'read' | 'write' | 'trade';

export interface ToolParam {
  name: string;
  type: string;
  required: boolean;
  description: string;
}

export interface ToolSpec {
  name: string;
  title: string;
  description: string;
  risk: Risk;
  params: ToolParam[];
}

export interface Service {
  id: number;
  name: string;
  title: string;
  summary: string;
  category: string;
  kind: 'builtin' | 'external';
  url: string;
  header_keys: string[];
  env_vars: string[];
  tools: ToolSpec[];
  synced_at: string | null;
  owner: string;
  enabled: boolean;
  stats: {
    calls: number;
    errors: number;
    avg_ms: number;
    daily: number[];
    by_tool: Record<string, number>;
  };
}

export interface Probe {
  server_name: string;
  instructions: string;
  tools: ToolSpec[];
}

export interface TryResult {
  is_error: boolean;
  structured: unknown;
  text: string;
  duration_ms: number;
}
