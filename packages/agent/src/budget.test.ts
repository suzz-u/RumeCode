import { describe, expect, it } from 'vitest';
import {
  checkAgentBudget,
  detectRepeatedToolCalls,
  modeAllowsProjectWrites,
  stableJson,
  toolCallSignature,
  type AgentBudget,
  type BudgetState,
} from './budget';

const budget: AgentBudget = {
  maxSteps: 5,
  maxRuntimeMs: 10_000,
  maxTokenBudget: 1_000,
  maxCostUsd: 0.5,
  maxConsecutiveErrors: 2,
  loopDetectionThreshold: 3,
};

const state: BudgetState = {
  steps: 0,
  activeMs: 0,
  inputTokens: 0,
  outputTokens: 0,
  costUsd: 0,
  consecutiveErrors: 0,
};

describe('agent budget', () => {
  it('allows work within the configured limits', () => {
    const result = checkAgentBudget(
      { ...state, steps: 4, activeMs: 9_999, inputTokens: 500, outputTokens: 499, costUsd: 0.4999, consecutiveErrors: 1 },
      budget,
    );
    expect(result.exceeded).toBe(false);
    expect(result.code).toBeNull();
  });

  it('reports the first exceeded limit in priority order', () => {
    expect(checkAgentBudget({ ...state, steps: 5 }, budget).code).toBe('STEP_LIMIT');
    expect(checkAgentBudget({ ...state, activeMs: 10_000 }, budget).code).toBe('TIME_LIMIT');
    expect(
      checkAgentBudget({ ...state, inputTokens: 600, outputTokens: 400 }, budget).code,
    ).toBe('TOKEN_LIMIT');
    expect(checkAgentBudget({ ...state, costUsd: 0.5 }, budget).code).toBe('COST_LIMIT');
    expect(checkAgentBudget({ ...state, consecutiveErrors: 2 }, budget).code).toBe(
      'ERROR_LIMIT',
    );
  });

  it('treats unlimited token and cost budgets as unbounded', () => {
    const result = checkAgentBudget(
      { ...state, inputTokens: 10_000_000, outputTokens: 10_000_000, costUsd: 5_000 },
      { ...budget, maxTokenBudget: null, maxCostUsd: null },
    );
    expect(result.exceeded).toBe(false);
  });
});

describe('repeated tool call detection', () => {
  it('produces a stable signature regardless of argument key order', () => {
    expect(stableJson({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
    expect(toolCallSignature('read_file', { path: 'a', line: 1 })).toBe(
      toolCallSignature('read_file', { line: 1, path: 'a' }),
    );
  });

  it('detects consecutive calls with the same name and arguments', () => {
    const recent = [
      { name: 'read_file', argumentsJson: '{"path":"a.txt"}' },
      { name: 'read_file', argumentsJson: '{"path":"a.txt"}' },
      { name: 'read_file', argumentsJson: '{"path":"a.txt"}' },
    ];
    const detected = detectRepeatedToolCalls(recent, 3);
    expect(detected?.count).toBe(3);
    expect(detected?.signature).toBe('read_file:{"path":"a.txt"}');
  });

  it('ignores interrupted runs and malformed argument JSON', () => {
    const recent = [
      { name: 'read_file', argumentsJson: '{"path":"a.txt"}' },
      { name: 'list_directory', argumentsJson: '{"path":"."}' },
      { name: 'read_file', argumentsJson: 'not-json' },
      { name: 'read_file', argumentsJson: 'not-json' },
    ];
    expect(detectRepeatedToolCalls(recent, 2)?.count).toBe(2);
    expect(detectRepeatedToolCalls(recent.slice(0, 3), 2)).toBeNull();
    expect(detectRepeatedToolCalls(recent.slice(0, 2), 3)).toBeNull();
  });
});

describe('modeAllowsProjectWrites', () => {
  it('only allows writes in agent and auto modes', () => {
    expect(modeAllowsProjectWrites('ask')).toBe(false);
    expect(modeAllowsProjectWrites('plan')).toBe(false);
    expect(modeAllowsProjectWrites('agent')).toBe(true);
    expect(modeAllowsProjectWrites('auto')).toBe(true);
  });
});
