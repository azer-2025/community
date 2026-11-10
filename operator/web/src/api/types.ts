export type Role = 'admin' | 'operator' | 'tester';
export type Dict = Record<string, string>;
export interface Brief {
  id: number;
  name: string;
}

export interface Me {
  id: number;
  username: string;
  name: string;
  role: Role;
  role_name: string;
  active: boolean;
  modules: string[];
  can_write: boolean;
  created_at: string;
  last_login_at: string | null;
}

export interface Community {
  id: number;
  name: string;
  district: string;
  households: number;
  active: boolean;
  ai_enabled: boolean;
  contact: string;
  opened_at: string;
}

export interface Meta {
  agent_status: Dict;
  agent_flow: Record<string, string[]>;
  scenes: Dict;
  audiences: Dict;
  entries: Dict;
  tools: Record<string, { name: string; scope: 'resident' | 'internal' }>;
  kb_scopes: Dict;
  kb_folders: string[];
  doc_status: Dict;
  outcomes: Dict;
  verdicts: Dict;
  rule_categories: string[];
  rule_actions: Dict;
  alert_kinds: Dict;
  alert_levels: Dict;
  alert_status: Dict;
  feedback_sources: Dict;
  feedback_tags: Dict;
  feedback_status: Dict;
  resolutions: Dict;
  phrase_kinds: Dict;
  roles: Dict;
  modules: Dict;
  role_modules: Record<string, string[]>;
  communities: Community[];
  users: { id: number; name: string; role: Role }[];
  kbs: { id: number; name: string; scope: string; community_id: number | null }[];
  platform_ai_enabled: boolean;
}

export interface AgentRow {
  id: number;
  code: string;
  name: string;
  scene: string;
  scene_name: string;
  audience: string;
  audience_name: string;
  description: string;
  status: string;
  status_name: string;
  enabled: boolean;
  owner: Brief | null;
  business: string;
  sla: string;
  update_cycle: string;
  communities: number[];
  gray_communities: number[];
  roles: string[];
  entries: string[];
  version: number | null;
  kb_ids: number[];
  tools: string[];
  updated_at: string;
  created_at: string;
  calls: number;
  complaints: number;
}

export interface AgentVersion {
  id: number;
  number: number;
  prompt: string;
  welcome: string;
  fallback: string;
  kb_ids: number[];
  tools: string[];
  capabilities: Record<string, boolean>;
  note: string;
  author: Brief | null;
  created_at: string;
  published_at: string | null;
  current: boolean;
}

export interface AgentDetail extends AgentRow {
  live: boolean;
  next_status: string[];
  current_version_id: number | null;
  versions: AgentVersion[];
  events: { id: number; action: string; detail: string; actor: Brief | null; at: string }[];
  feedback: Feedback[];
  community_state: { id: number; name: string; gray: boolean; live: boolean }[];
}

export interface TestResult {
  answer: string;
  outcome: string;
  outcome_name: string;
  version: number;
  trace: {
    mode: 'model' | 'retrieval';
    rules: { id: number; name: string; category: string; action: string }[];
    sources: { type: 'qa' | 'doc'; id: number; title: string; text: string; score: number; status?: string }[];
    warning?: string;
  };
}

export interface Kb {
  id: number;
  name: string;
  scope: string;
  scope_name: string;
  community: Brief | null;
  folder: string;
  description: string;
  docs: number;
  attention: number;
  agents: Brief[];
  qa: number;
}

export interface Doc {
  id: number;
  kb_id: number;
  kb_name: string;
  title: string;
  filename: string;
  version: number;
  effective_at: string | null;
  expires_at: string | null;
  status: string;
  status_name: string;
  scan: { kind: string; text: string }[];
  scan_ok: boolean;
  uploader: Brief | null;
  updated_at: string;
  chars: number;
}

export interface DocDetail extends Doc {
  content: string;
  references: { id: number; name: string; status: string; status_name: string; version: number | null }[];
  history: { version: number; note: string; author: Brief | null; created_at: string; chars: number }[];
}

export interface Qa {
  id: number;
  kb_id: number | null;
  kb_name: string;
  question: string;
  answer: string;
  keywords: string[];
  updated_at: string;
}

export interface Conversation {
  id: number;
  agent: { id: number; name: string; scene_name: string };
  community: Brief;
  role: string;
  role_name: string;
  user_label: string;
  turns: { q: string; a: string }[];
  outcome: string;
  outcome_name: string;
  rule_hits: number[];
  rule_names?: string[];
  started_at: string;
  sampled: boolean;
  verdict: string | null;
  verdict_name: string | null;
  review_note: string;
  reviewer: Brief | null;
  reviewed_at: string | null;
}

export interface Rule {
  id: number;
  name: string;
  category: string;
  words: string[];
  action: string;
  action_name: string;
  reply: string;
  enabled: boolean;
  updated_at: string;
  hits_7d: number;
}

export interface Alert {
  id: number;
  kind: string;
  kind_name: string;
  level: 'high' | 'medium' | 'low';
  level_name: string;
  title: string;
  detail: string;
  agent: { id: number; name: string; enabled: boolean; status: string } | null;
  community: Brief | null;
  status: 'open' | 'ack' | 'closed';
  status_name: string;
  handle_note: string;
  created_at: string;
  closed_at: string | null;
}

export interface Plan {
  id: number;
  name: string;
  scenes: string[];
  scene_names: string[];
  agent_ids: number[];
  every_days: number;
  sample_size: number;
  owner: Brief | null;
  enabled: boolean;
  last_run_at: string | null;
  next_run_at: string;
  due: boolean;
  note: string;
}

export interface Feedback {
  id: number;
  source: string;
  source_name: string;
  /** 居民在居民端提的（从中台拉来的，D-115），不是演示数据 */
  from_hub: boolean;
  community: Brief | null;
  agent: Brief | null;
  conversation_id: number | null;
  tag: string;
  tag_name: string;
  content: string;
  status: string;
  status_name: string;
  assignee: Brief | null;
  resolution: string | null;
  resolution_name: string | null;
  solution: string;
  iteration: string;
  created_at: string;
  updated_at: string;
  conversation?: Conversation | null;
}

export type Metrics = {
  exposures: number;
  conversations: number;
  turns: number;
  users: number;
  answered: number;
  refused: number;
  transferred: number;
  complaints: number;
  success_rate: number;
  refuse_rate: number;
  transfer_rate: number;
  turns_per_conv: number;
};

export interface Template {
  id: number;
  name: string;
  scene: string;
  scene_name: string;
  audience: string;
  audience_name: string;
  description: string;
  prompt: string;
  welcome: string;
  fallback: string;
  tools: string[];
  capabilities: Record<string, boolean>;
  used: number;
  updated_at: string;
}

export interface Phrase {
  id: number;
  kind: string;
  kind_name: string;
  title: string;
  text: string;
  scenes: string[];
  scene_names: string[];
  updated_at: string;
}
