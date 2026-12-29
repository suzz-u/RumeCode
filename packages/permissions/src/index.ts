import {
  PERMISSION_DECISIONS,
  PERMISSION_KEYS,
  permissionsFileSchema,
  type AgentMode,
  type PermissionDecision,
  type PermissionKey,
  type PermissionMap,
} from '@rumecode/shared';

const SEVERITY: Record<PermissionDecision, number> = {
  allow: 0,
  approval: 1,
  deny: 2,
};

const READ_ONLY_TOOLS = new Set([
  'list_directory',
  'read_file',
  'read_multiple_files',
  'search_files',
  'search_content',
  'get_file_info',
  'git_status',
  'git_diff',
  'git_log',
  'git_show',
  'get_command_output',
  'list_processes',
  'get_exit_code',
  'inspect_dependencies',
  'read_documentation',
  'read_project_instructions',
  'list_tasks',
  'create_checkpoint',
]);

const FS_WRITE_TOOLS = new Set([
  'create_file',
  'edit_file',
  'apply_patch',
  'copy_file',
  'create_directory',
  'move_file',
]);

const TASK_WRITE_TOOLS = new Set(['create_task', 'update_task', 'complete_task']);
const GIT_WRITE_TOOLS = new Set(['git_add', 'git_commit']);

export function moreRestrictive(
  left: PermissionDecision,
  right: PermissionDecision,
): PermissionDecision {
  return SEVERITY[left] >= SEVERITY[right] ? left : right;
}

export function isStricterOrEqual(
  candidate: PermissionDecision,
  base: PermissionDecision,
): boolean {
  return SEVERITY[candidate] >= SEVERITY[base];
}

export function mergePolicies(...policies: Partial<PermissionMap>[]): PermissionMap {
  const result = Object.fromEntries(
    PERMISSION_KEYS.map((key) => [key, 'allow' as PermissionDecision]),
  ) as PermissionMap;
  for (const policy of policies) {
    for (const key of PERMISSION_KEYS) {
      const value = policy[key];
      if (value) result[key] = moreRestrictive(result[key], value);
    }
  }
  return result;
}

export function restrictPolicy(base: PermissionMap, overlay: Partial<PermissionMap>): PermissionMap {
  const result = { ...base };
  for (const key of PERMISSION_KEYS) {
    const value = overlay[key];
    if (value) result[key] = moreRestrictive(result[key], value);
  }
  return result;
}

export function parseProjectPermissionsFile(value: unknown): Partial<PermissionMap> {
  const parsed = permissionsFileSchema.safeParse(value);
  if (!parsed.success) return {};
  const file = parsed.data;
  const result: Partial<PermissionMap> = {};
  if (file.fs?.read) result['fs.read'] = file.fs.read;
  if (file.fs?.write) result['fs.write'] = file.fs.write;
  if (file.fs?.delete) result['fs.delete'] = file.fs.delete;
  if (file.command?.execute) result['command.execute'] = file.command.execute;
  if (file.git?.write) result['git.write'] = file.git.write;
  if (file.task?.write) result['task.write'] = file.task.write;
  if (file.network) result.network = file.network;
  if (file.checkpoint?.restore) result['checkpoint.restore'] = file.checkpoint.restore;
  return result;
}

export function parseStoredPermissions(value: string | null | undefined): Partial<PermissionMap> {
  if (!value) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== 'object') return {};
    const result: Partial<PermissionMap> = {};
    for (const key of PERMISSION_KEYS) {
      const candidate = (parsed as Record<string, unknown>)[key];
      if (
        typeof candidate === 'string' &&
        (PERMISSION_DECISIONS as readonly string[]).includes(candidate)
      ) {
        result[key] = candidate as PermissionDecision;
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function serializeProjectPermissionsFile(
  overrides: Partial<PermissionMap>,
): Record<string, unknown> {
  const file: Record<string, unknown> = {};
  const fs: Record<string, PermissionDecision> = {};
  if (overrides['fs.read']) fs.read = overrides['fs.read'];
  if (overrides['fs.write']) fs.write = overrides['fs.write'];
  if (overrides['fs.delete']) fs.delete = overrides['fs.delete'];
  if (Object.keys(fs).length > 0) file.fs = fs;
  if (overrides['command.execute']) {
    file.command = { execute: overrides['command.execute'] };
  }
  if (overrides['git.write']) {
    file.git = { write: overrides['git.write'] };
  }
  if (overrides['task.write']) {
    file.task = { write: overrides['task.write'] };
  }
  if (overrides.network) file.network = overrides.network;
  if (overrides['checkpoint.restore']) {
    file.checkpoint = { restore: overrides['checkpoint.restore'] };
  }
  return file;
}

function argumentsObject(args: unknown): Record<string, unknown> {
  return args && typeof args === 'object' && !Array.isArray(args)
    ? (args as Record<string, unknown>)
    : {};
}

function commandText(args: unknown): string {
  const command = argumentsObject(args).command;
  return typeof command === 'string' ? command : '';
}

const ALWAYS_APPROVAL_COMMAND = [
  /\bgit\s+push\b/i,
  /\bgit\s+reset\s+--hard\b/i,
  /\bgit\s+rebase\b/i,
  /\bgit\s+commit\b[^\n]*--amend\b/i,
  /\bgit\s+filter-branch\b/i,
  /\bgit\s+reflog\s+expire\b/i,
  /\brm\s+-[a-zA-Z]*r[a-zA-Z]*f|\brm\s+-[a-zA-Z]*f[a-zA-Z]*r/i,
  /\brm\s+-rf\b/i,
  /\bsudo\b/,
  /\bdd\s+if=/,
  /\bmkfs\b/,
  /\bchmod\s+-R\b/,
  /\bchown\s+-R\b/,
  /\b(curl|wget)\b[^\n|]*\|\s*(sh|bash)\b/i,
  /\b(npm|pnpm|yarn)\s+publish\b/i,
  /\bdocker\s+(system|volume|rm|run|exec|compose)\b/i,
];

const NETWORK_COMMAND = [
  /\b(curl|wget)\b/i,
  /\bgit\s+(clone|fetch|pull|push)\b/i,
  /\b(npm|pnpm|yarn)\s+(install|add|update|upgrade)\b/i,
  /\bpip3?\s+install\b/i,
  /\bcargo\s+(install|fetch|update)\b/i,
  /\bgo\s+(get|install|mod\s+download)\b/i,
  /https?:\/\//i,
];

function isNetworkCommand(command: string): boolean {
  return NETWORK_COMMAND.some((pattern) => pattern.test(command));
}

function isDangerousCommand(command: string): boolean {
  return ALWAYS_APPROVAL_COMMAND.slice(0, 10).some((pattern) => pattern.test(command));
}

export interface ToolPermissionResult {
  operation: PermissionKey | null;
  decision: PermissionDecision;
  requiresApproval: boolean;
  dangerous: boolean;
  reason: string;
}

export function evaluateToolPermission(input: {
  toolName: string;
  args: unknown;
  mode: AgentMode;
  policy: PermissionMap;
}): ToolPermissionResult {
  const { toolName, args, mode, policy } = input;
  const argsObject = argumentsObject(args);
  const command = commandText(args);
  const readDecision = policy['fs.read'];

  if (READ_ONLY_TOOLS.has(toolName)) {
    if (readDecision === 'deny') {
      return {
        operation: 'fs.read',
        decision: 'deny',
        requiresApproval: false,
        dangerous: false,
        reason: 'File reading is denied by the permission policy',
      };
    }
    if (mode === 'ask' || mode === 'plan') {
      return {
        operation: 'fs.read',
        decision: 'allow',
        requiresApproval: false,
        dangerous: false,
        reason: 'Read-only operation',
      };
    }
    return {
      operation: 'fs.read',
      decision: readDecision,
      requiresApproval: mode !== 'auto' && readDecision === 'approval',
      dangerous: false,
      reason:
        readDecision === 'approval'
          ? 'File reading requires approval'
          : 'Read-only operation',
    };
  }

  if (toolName === 'git_branch') {
    const action = typeof argsObject.action === 'string' ? argsObject.action : 'list';
    if (action === 'list') {
      return {
        operation: 'git.write',
        decision: 'allow',
        requiresApproval: false,
        dangerous: false,
        reason: 'Read-only branch listing',
      };
    }
  }

  let operation: PermissionKey | null = null;
  let dangerous = false;

  if (FS_WRITE_TOOLS.has(toolName)) operation = 'fs.write';
  else if (toolName === 'delete_file') {
    operation = 'fs.delete';
    dangerous = true;
  } else if (toolName === 'execute_command' || toolName === 'run_tests' || toolName === 'run_build' || toolName === 'run_linter' || toolName === 'get_diagnostics' || toolName === 'stop_command') {
    operation = 'command.execute';
    dangerous = isDangerousCommand(command);
    if (argsObject.command === undefined && /^(run_tests|run_build|run_linter|get_diagnostics)$/.test(toolName)) {
      dangerous = false;
    }
  } else if (TASK_WRITE_TOOLS.has(toolName)) operation = 'task.write';
  else if (GIT_WRITE_TOOLS.has(toolName) || toolName === 'git_branch') operation = 'git.write';
  else if (toolName === 'restore_checkpoint') {
    operation = 'checkpoint.restore';
    dangerous = true;
  } else {
    return {
      operation: null,
      decision: 'deny',
      requiresApproval: false,
      dangerous: false,
      reason: `Unknown tool: ${toolName}`,
    };
  }

  if (mode === 'ask') {
    return {
      operation,
      decision: 'deny',
      requiresApproval: false,
      dangerous,
      reason: 'Ask mode is read-only',
    };
  }

  if (mode === 'plan') {
    const planAllowed =
      TASK_WRITE_TOOLS.has(toolName) || toolName === 'create_checkpoint';
    return {
      operation,
      decision: planAllowed ? 'allow' : 'deny',
      requiresApproval: false,
      dangerous,
      reason: planAllowed ? 'Allowed in plan mode' : 'Plan mode does not change project files',
    };
  }

  let decision = policy[operation];
  if (toolName === 'execute_command' && isNetworkCommand(command)) {
    decision = moreRestrictive(decision, policy.network);
    if (decision === 'deny') {
      return {
        operation: 'command.execute',
        decision: 'deny',
        requiresApproval: false,
        dangerous,
        reason: 'Network access is denied by the permission policy',
      };
    }
    if (policy.network === 'approval' && decision === 'allow') {
      decision = 'approval';
    }
  }

  const commandAlwaysNeedsApproval =
    toolName === 'execute_command' && command
      ? ALWAYS_APPROVAL_COMMAND.some((pattern) => pattern.test(command))
      : false;

  if (decision === 'deny') {
    return {
      operation,
      decision: 'deny',
      requiresApproval: false,
      dangerous,
      reason: `${operation} is denied by the permission policy`,
    };
  }

  if (mode === 'auto') {
    if (commandAlwaysNeedsApproval || dangerous) {
      return {
        operation,
        decision: 'approval',
        requiresApproval: true,
        dangerous: true,
        reason: 'This is a guarded operation in Auto mode',
      };
    }
    return {
      operation,
      decision: 'allow',
      requiresApproval: false,
      dangerous,
      reason: 'Auto mode can run this inside the configured permissions',
    };
  }

  if (commandAlwaysNeedsApproval) {
    return {
      operation,
      decision: 'approval',
      requiresApproval: true,
      dangerous: true,
      reason: 'Git push and history-changing commands always need explicit approval',
    };
  }

  return {
    operation,
    decision,
    requiresApproval: decision === 'approval',
    dangerous,
    reason:
      decision === 'approval'
        ? `${operation} requires approval`
        : `${operation} is allowed by the permission policy`,
  };
}
