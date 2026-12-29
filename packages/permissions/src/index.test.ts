import { describe, expect, it } from 'vitest';
import type { PermissionMap } from '@rumecode/shared';
import {
  evaluateToolPermission,
  isStricterOrEqual,
  mergePolicies,
  moreRestrictive,
  parseProjectPermissionsFile,
  parseStoredPermissions,
  restrictPolicy,
  serializeProjectPermissionsFile,
} from './index';

const basePolicy: PermissionMap = {
  'fs.read': 'allow',
  'fs.write': 'approval',
  'fs.delete': 'approval',
  'command.execute': 'approval',
  'git.write': 'approval',
  'task.write': 'allow',
  network: 'approval',
  'checkpoint.restore': 'approval',
};

describe('permission policy merging', () => {
  it('orders decisions from allow to approval to deny', () => {
    expect(moreRestrictive('allow', 'allow')).toBe('allow');
    expect(moreRestrictive('allow', 'approval')).toBe('approval');
    expect(moreRestrictive('approval', 'allow')).toBe('approval');
    expect(moreRestrictive('approval', 'deny')).toBe('deny');
    expect(moreRestrictive('deny', 'allow')).toBe('deny');
  });

  it('starts from allow and only tightens policies', () => {
    const merged = mergePolicies({}, { 'fs.write': 'deny' }, { 'fs.write': 'allow' });
    expect(merged['fs.read']).toBe('allow');
    expect(merged['fs.write']).toBe('deny');
  });

  it('does not let a project overlay loosen the effective policy', () => {
    const restricted = restrictPolicy(basePolicy, {
      'fs.write': 'allow',
      'fs.delete': 'deny',
    });
    expect(restricted['fs.write']).toBe('approval');
    expect(restricted['fs.delete']).toBe('deny');
    expect(restricted['task.write']).toBe('allow');
  });

  it('detects permissions that are not stricter than a base decision', () => {
    expect(isStricterOrEqual('allow', 'allow')).toBe(true);
    expect(isStricterOrEqual('approval', 'allow')).toBe(true);
    expect(isStricterOrEqual('allow', 'approval')).toBe(false);
    expect(isStricterOrEqual('deny', 'approval')).toBe(true);
    expect(isStricterOrEqual('approval', 'deny')).toBe(false);
  });

  it('serializes project overrides into the permissions file format', () => {
    const overrides: Partial<PermissionMap> = {
      'fs.read': 'allow',
      'fs.write': 'deny',
      'command.execute': 'approval',
      'git.write': 'deny',
      'task.write': 'approval',
      network: 'deny',
      'checkpoint.restore': 'approval',
    };
    const file = serializeProjectPermissionsFile(overrides);
    expect(file).toEqual({
      fs: { read: 'allow', write: 'deny' },
      command: { execute: 'approval' },
      git: { write: 'deny' },
      task: { write: 'approval' },
      network: 'deny',
      checkpoint: { restore: 'approval' },
    });
    expect(parseProjectPermissionsFile(file)).toEqual(overrides);
    expect(serializeProjectPermissionsFile({})).toEqual({});
  });

  it('parses project permission files and ignores invalid shapes', () => {
    expect(
      parseProjectPermissionsFile({
        fs: { read: 'allow', write: 'deny' },
        command: { execute: 'approval' },
        network: 'deny',
      }),
    ).toEqual({
      'fs.read': 'allow',
      'fs.write': 'deny',
      'command.execute': 'approval',
      network: 'deny',
    });
    expect(parseProjectPermissionsFile({ fs: { read: 'sometimes' } })).toEqual({});
    expect(parseProjectPermissionsFile('invalid')).toEqual({});
  });

  it('parses stored permissions and drops unknown values', () => {
    expect(
      parseStoredPermissions('{"fs.read":"allow","fs.write":"bogus"}'),
    ).toEqual({ 'fs.read': 'allow' });
    expect(parseStoredPermissions('not json')).toEqual({});
    expect(parseStoredPermissions(null)).toEqual({});
  });
});

describe('evaluateToolPermission', () => {
  it('denies read tools when reading is denied, even in ask mode', () => {
    const result = evaluateToolPermission({
      toolName: 'read_file',
      args: { path: 'README.md' },
      mode: 'ask',
      policy: { ...basePolicy, 'fs.read': 'deny' },
    });
    expect(result.decision).toBe('deny');
    expect(result.requiresApproval).toBe(false);
  });

  it('keeps ask and plan modes read-only', () => {
    const askWrite = evaluateToolPermission({
      toolName: 'create_file',
      args: { path: 'a.txt', content: 'hello' },
      mode: 'ask',
      policy: basePolicy,
    });
    expect(askWrite.decision).toBe('deny');

    const planWrite = evaluateToolPermission({
      toolName: 'create_file',
      args: { path: 'a.txt', content: 'hello' },
      mode: 'plan',
      policy: basePolicy,
    });
    expect(planWrite.decision).toBe('deny');

    const planTask = evaluateToolPermission({
      toolName: 'create_task',
      args: { title: 'Plan' },
      mode: 'plan',
      policy: basePolicy,
    });
    expect(planTask.decision).toBe('allow');

    const read = evaluateToolPermission({
      toolName: 'read_file',
      args: { path: 'a.txt' },
      mode: 'plan',
      policy: { ...basePolicy, 'fs.read': 'approval' },
    });
    expect(read.decision).toBe('allow');
    expect(read.requiresApproval).toBe(false);
  });

  it('applies the configured policy for mutating tools', () => {
    const result = evaluateToolPermission({
      toolName: 'edit_file',
      args: { path: 'a.txt' },
      mode: 'agent',
      policy: basePolicy,
    });
    expect(result.operation).toBe('fs.write');
    expect(result.decision).toBe('approval');
    expect(result.requiresApproval).toBe(true);
  });

  it('merges network policy into command execution', () => {
    const approval = evaluateToolPermission({
      toolName: 'execute_command',
      args: { command: 'curl https://example.com' },
      mode: 'agent',
      policy: {
        ...basePolicy,
        'command.execute': 'allow',
        network: 'approval',
      },
    });
    expect(approval.decision).toBe('approval');
    expect(approval.requiresApproval).toBe(true);

    const denied = evaluateToolPermission({
      toolName: 'execute_command',
      args: { command: 'curl https://example.com' },
      mode: 'agent',
      policy: {
        ...basePolicy,
        'command.execute': 'allow',
        network: 'deny',
      },
    });
    expect(denied.decision).toBe('deny');
    expect(denied.requiresApproval).toBe(false);
  });

  it('always asks before guarded commands in agent mode', () => {
    const push = evaluateToolPermission({
      toolName: 'execute_command',
      args: { command: 'git push origin main' },
      mode: 'agent',
      policy: {
        ...basePolicy,
        'command.execute': 'allow',
        network: 'allow',
      },
    });
    expect(push.decision).toBe('approval');
    expect(push.requiresApproval).toBe(true);

    const autos = evaluateToolPermission({
      toolName: 'execute_command',
      args: { command: 'git push origin main' },
      mode: 'auto',
      policy: {
        ...basePolicy,
        'command.execute': 'allow',
        network: 'allow',
      },
    });
    expect(autos.decision).toBe('approval');
    expect(autos.dangerous).toBe(true);
  });

  it('auto mode allows ordinary commands when the policy allows them', () => {
    const result = evaluateToolPermission({
      toolName: 'execute_command',
      args: { command: 'npm test' },
      mode: 'auto',
      policy: {
        ...basePolicy,
        'command.execute': 'allow',
        network: 'allow',
      },
    });
    expect(result.decision).toBe('allow');
    expect(result.requiresApproval).toBe(false);
  });

  it('requires approval for checkpoint restore and denies unknown tools', () => {
    const restore = evaluateToolPermission({
      toolName: 'restore_checkpoint',
      args: { checkpointId: 'cp_1' },
      mode: 'agent',
      policy: basePolicy,
    });
    expect(restore.operation).toBe('checkpoint.restore');
    expect(restore.decision).toBe('approval');
    expect(restore.dangerous).toBe(true);

    const unknown = evaluateToolPermission({
      toolName: 'mystery_tool',
      args: {},
      mode: 'agent',
      policy: basePolicy,
    });
    expect(unknown.decision).toBe('deny');
    expect(unknown.operation).toBeNull();
  });
});
