import type { AgentMode, PermissionMap } from '@rumecode/shared';

export interface AgentBudget {
  maxSteps: number;
  maxRuntimeMs: number;
  maxTokenBudget: number | null;
  maxCostUsd: number | null;
  maxConsecutiveErrors: number;
  loopDetectionThreshold: number;
}

export type AgentLimitCode =
  | 'STEP_LIMIT'
  | 'TIME_LIMIT'
  | 'TOKEN_LIMIT'
  | 'COST_LIMIT'
  | 'ERROR_LIMIT'
  | 'LOOP_DETECTED';

export interface BudgetState {
  steps: number;
  activeMs: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  consecutiveErrors: number;
}

export interface LimitCheck {
  exceeded: boolean;
  code: AgentLimitCode | null;
  message: string | null;
}

export function checkAgentBudget(state: BudgetState, budget: AgentBudget): LimitCheck {
  if (state.steps >= budget.maxSteps) {
    return {
      exceeded: true,
      code: 'STEP_LIMIT',
      message: `Reached the maximum of ${budget.maxSteps} agent steps.`,
    };
  }
  if (state.activeMs >= budget.maxRuntimeMs) {
    return {
      exceeded: true,
      code: 'TIME_LIMIT',
      message: `Reached the maximum agent runtime of ${Math.round(budget.maxRuntimeMs / 1000)} seconds.`,
    };
  }
  const totalTokens = state.inputTokens + state.outputTokens;
  if (budget.maxTokenBudget !== null && totalTokens >= budget.maxTokenBudget) {
    return {
      exceeded: true,
      code: 'TOKEN_LIMIT',
      message: `Reached the token budget of ${budget.maxTokenBudget.toLocaleString()} tokens.`,
    };
  }
  if (budget.maxCostUsd !== null && state.costUsd >= budget.maxCostUsd) {
    return {
      exceeded: true,
      code: 'COST_LIMIT',
      message: `Reached the estimated cost budget of $${budget.maxCostUsd.toFixed(4)}.`,
    };
  }
  if (state.consecutiveErrors >= budget.maxConsecutiveErrors) {
    return {
      exceeded: true,
      code: 'ERROR_LIMIT',
      message: `Stopped after ${state.consecutiveErrors} consecutive tool or provider errors.`,
    };
  }
  return { exceeded: false, code: null, message: null };
}

export function stableJson(value: unknown): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableJson(object[key])}`)
    .join(',')}}`;
}

export function toolCallSignature(name: string, args: unknown): string {
  return `${name}:${stableJson(args ?? {})}`;
}

export interface RecentToolCall {
  name: string;
  argumentsJson: string;
}

export function detectRepeatedToolCalls(
  recent: RecentToolCall[],
  threshold: number,
): { signature: string; count: number } | null {
  if (recent.length < threshold) return null;
  const signatures = recent.map((call) => {
    let args: unknown = {};
    try {
      args = JSON.parse(call.argumentsJson);
    } catch {
      args = call.argumentsJson;
    }
    return toolCallSignature(call.name, args);
  });
  const last = signatures[signatures.length - 1];
  let count = 0;
  for (let index = signatures.length - 1; index >= 0; index -= 1) {
    if (signatures[index] === last) count += 1;
    else break;
  }
  return count >= threshold ? { signature: last!, count } : null;
}

export function modeAllowsProjectWrites(mode: AgentMode): boolean {
  return mode === 'agent' || mode === 'auto';
}

export function modeUsesApprovals(mode: AgentMode): boolean {
  return mode === 'agent' || mode === 'auto';
}

export function hasReadPermission(policy: PermissionMap): boolean {
  return policy['fs.read'] !== 'deny';
}
