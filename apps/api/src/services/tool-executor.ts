import { and, eq } from 'drizzle-orm';
import type { z } from 'zod';
import {
  LIMITS,
  createId,
  formatBytes,
  type AgentMode,
  type CheckpointDto,
  type TaskDto,
  type ToolCall,
} from '@rumecode/shared';
import {
  checkpoints as checkpointsTable,
  tasks as tasksTable,
  type RumeDatabase,
} from '@rumecode/database';
import type { ChatEventBus } from '../lib/event-bus';
import type {
  RunnerClient,
  RunnerCommandResult,
  RunnerFileNode,
} from '../lib/runner-client';
import { ApiError } from '../lib/errors';
import { toolArgSchemas } from './tool-schemas';

export class ToolExecutionError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'ToolExecutionError';
    this.code = code;
  }
}

export interface ToolExecutionContext {
  toolName: string;
  rawArgs: unknown;
  chatId: string;
  projectId: string | null;
  messageId: string;
  checkpointId: string | null;
  mode: AgentMode;
  signal?: AbortSignal;
}

export interface ToolExecutionOutcome {
  result: string;
  isError: boolean;
  exitCode: number | null;
}

interface ParsedToolArgs {
  [key: string]: unknown;
}

function parseArgs<S extends z.ZodTypeAny>(schema: S, rawArgs: unknown): z.infer<S> {
  const result = schema.safeParse(rawArgs ?? {});
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'arguments'}: ${issue.message}`)
      .join('; ')
      .slice(0, 1200);
    throw new ToolExecutionError('INVALID_TOOL_ARGUMENTS', `Invalid tool arguments: ${details}`);
  }
  return result.data;
}

function truncateResult(text: string): string {
  if (text.length <= LIMITS.maxToolResultChars) return text;
  return `${text.slice(0, LIMITS.maxToolResultChars)}\n… [result truncated]`;
}

function formatNodeTree(entries: RunnerFileNode[], indent = 0): string {
  const lines: string[] = [];
  for (const entry of entries) {
    const prefix = '  '.repeat(indent);
    if (entry.type === 'directory') {
      lines.push(`${prefix}${entry.name}/`);
      if (entry.children) lines.push(...formatNodeTree(entry.children, indent + 1));
    } else if (entry.type === 'symlink') {
      lines.push(`${prefix}${entry.name} -> (symlink)`);
    } else {
      lines.push(`${prefix}${entry.name} (${formatBytes(entry.size ?? 0)})`);
    }
  }
  return lines.join('\n');
}

function formatCommandResult(result: RunnerCommandResult): string {
  const header = [
    `Command: ${result.command}`,
    `Status: ${result.status}`,
    `Exit code: ${result.exitCode === null ? 'none' : result.exitCode}`,
    `Duration: ${result.durationMs} ms`,
    ...(result.truncated ? ['Output was truncated.'] : []),
  ];
  const output = result.output || '(no output)';
  return `${header.join('\n')}\n\n${output}`;
}

function formatTask(task: TaskDto): string {
  return `${task.id} [${task.status}] ${task.title}${task.description ? ` — ${task.description}` : ''}`;
}

function mapTask(row: typeof tasksTable.$inferSelect): TaskDto {
  return {
    id: row.id,
    chatId: row.chatId,
    projectId: row.projectId,
    title: row.title,
    description: row.description,
    status: row.status as TaskDto['status'],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapCheckpoint(row: typeof checkpointsTable.$inferSelect): CheckpointDto {
  const rawKind = row.kind;
  const kind = rawKind === 'snapshot' || rawKind === 'changes' ? rawKind : null;
  return {
    id: row.id,
    projectId: row.projectId,
    chatId: row.chatId,
    messageId: row.messageId,
    label: row.label,
    createdAt: row.createdAt,
    restoredAt: row.restoredAt,
    kind,
    fileCount: row.fileCount,
    totalBytes: row.totalBytes,
  };
}

export class ToolExecutor {
  constructor(
    private readonly db: RumeDatabase,
    private readonly runner: RunnerClient,
    private readonly events: ChatEventBus,
  ) {}

  private requireProject(projectId: string | null): string {
    if (!projectId) {
      throw new ToolExecutionError('NO_PROJECT', 'No project is attached to this chat.');
    }
    return projectId;
  }

  private async executeDetectedCommand(
    kind: 'test' | 'build' | 'lint' | 'diagnostics',
    args: { command?: string; timeout_ms?: number },
    projectId: string,
    signal?: AbortSignal,
  ): Promise<string> {
    let command = args.command;
    let prefix = '';
    if (!command) {
      const detected = await this.runner.detectCommand(projectId, kind);
      if (!detected.command) {
        throw new ToolExecutionError(
          'COMMAND_NOT_DETECTED',
          detected.note ?? 'No conventional project command could be detected. Pass a command explicitly.',
        );
      }
      command = detected.command;
      prefix = `Detected ${kind} command from ${detected.source ?? 'project metadata'}.\n`;
    }
    const result = await this.runner.executeCommand(
      projectId,
      { command, timeoutMs: args.timeout_ms },
      signal,
    );
    return `${prefix}${formatCommandResult(result)}`;
  }

  async execute(context: ToolExecutionContext): Promise<ToolExecutionOutcome> {
    const { toolName, rawArgs, projectId, chatId, messageId, checkpointId, signal } = context;
    const success = (result: string, exitCode: number | null = null): ToolExecutionOutcome => ({
      result: truncateResult(result),
      isError: false,
      exitCode,
    });

    switch (toolName) {
      case 'list_directory': {
        const project = this.requireProject(projectId);
        const args = parseArgs(toolArgSchemas.list_directory, rawArgs);
        const listing = await this.runner.listDirectory(project, {
          path: args.path,
          depth: args.depth,
          mode: 'ai',
        });
        const tree = formatNodeTree(listing.entries);
        return success(
          `${listing.path || '.'}/\n${tree || '(empty)'}${listing.truncated ? '\n[listing truncated]' : ''}`,
        );
      }
      case 'read_file': {
        const project = this.requireProject(projectId);
        const args = parseArgs(toolArgSchemas.read_file, rawArgs);
        const file = await this.runner.readFile(project, {
          path: args.path,
          mode: 'ai',
          startLine: args.start_line,
          lineCount: args.line_count,
        });
        if (file.binary) return success(`${file.path} is a binary file (${formatBytes(file.size)}).`);
        const header = `File: ${file.path}\nLines: ${file.startLine}-${file.endLine} of ${file.totalLines}\nSize: ${file.size} bytes${file.truncated ? '\n[content truncated]' : ''}\n\n`;
        return success(`${header}${file.content}`);
      }
      case 'read_multiple_files': {
        const project = this.requireProject(projectId);
        const args = parseArgs(toolArgSchemas.read_multiple_files, rawArgs);
        const results = await this.runner.readMultipleFiles(project, {
          paths: args.paths,
          mode: 'ai',
        });
        const parts = results.map((result) => {
          if (!result.ok || !result.file) {
            return `## ${result.path}\nError (${result.code ?? 'READ_FAILED'}): ${result.error ?? 'Read failed'}`;
          }
          if (result.file.binary) {
            return `## ${result.path}\nBinary file (${formatBytes(result.file.size)}).`;
          }
          return `## ${result.path} (lines ${result.file.startLine}-${result.file.endLine} of ${result.file.totalLines})\n${result.file.content}${result.file.truncated ? '\n[content truncated]' : ''}`;
        });
        return success(parts.join('\n\n'));
      }
      case 'create_file': {
        const project = this.requireProject(projectId);
        const args = parseArgs(toolArgSchemas.create_file, rawArgs);
        const result = await this.runner.writeFile(project, {
          path: args.path,
          content: args.content,
          mode: 'ai',
          overwrite: args.overwrite,
          checkpointId,
        });
        return success(
          `${result.created ? 'Created' : 'Updated'} ${result.path} (${formatBytes(result.size)}).`,
        );
      }
      case 'edit_file': {
        const project = this.requireProject(projectId);
        const args = parseArgs(toolArgSchemas.edit_file, rawArgs);
        const result = await this.runner.editFile(project, {
          path: args.path,
          oldString: args.old_string,
          newString: args.new_string,
          replaceAll: args.replace_all,
          mode: 'ai',
          checkpointId,
        });
        return success(
          `Edited ${result.path}: ${result.replacements} replacement(s). The file is now ${formatBytes(result.size)}.`,
        );
      }
      case 'delete_file': {
        const project = this.requireProject(projectId);
        const args = parseArgs(toolArgSchemas.delete_file, rawArgs);
        await this.runner.deleteFile(project, {
          path: args.path,
          recursive: false,
          mode: 'ai',
          checkpointId,
        });
        return success(`Deleted ${args.path}.`);
      }
      case 'move_file': {
        const project = this.requireProject(projectId);
        const args = parseArgs(toolArgSchemas.move_file, rawArgs);
        await this.runner.moveFile(project, {
          from: args.from,
          to: args.to,
          mode: 'ai',
          checkpointId,
        });
        return success(`Moved ${args.from} to ${args.to}.`);
      }
      case 'copy_file': {
        const project = this.requireProject(projectId);
        const args = parseArgs(toolArgSchemas.copy_file, rawArgs);
        await this.runner.copyFile(project, {
          source: args.source,
          destination: args.destination,
          mode: 'ai',
          checkpointId,
        });
        return success(`Copied ${args.source} to ${args.destination}.`);
      }
      case 'create_directory': {
        const project = this.requireProject(projectId);
        const args = parseArgs(toolArgSchemas.create_directory, rawArgs);
        const result = await this.runner.createDirectory(project, {
          path: args.path,
          mode: 'ai',
          checkpointId,
        });
        return success(`${result.created ? 'Created' : 'Directory already exists:'} ${result.path}.`);
      }
      case 'search_files': {
        const project = this.requireProject(projectId);
        const args = parseArgs(toolArgSchemas.search_files, rawArgs);
        const result = await this.runner.searchFiles(project, {
          pattern: args.pattern,
          path: args.path,
          mode: 'ai',
          maxResults: args.max_results,
        });
        const lines = result.matches.map(
          (match) => `${match.path}${match.type === 'directory' ? '/' : ''}`,
        );
        return success(
          `${lines.length > 0 ? lines.join('\n') : 'No matching files.'}${result.truncated ? '\n[search truncated]' : ''}`,
        );
      }
      case 'search_content': {
        const project = this.requireProject(projectId);
        const args = parseArgs(toolArgSchemas.search_content, rawArgs);
        const result = await this.runner.searchContent(project, {
          pattern: args.pattern,
          path: args.path,
          regex: args.regex,
          caseSensitive: args.case_sensitive,
          mode: 'ai',
          maxResults: args.max_results,
        });
        const lines = result.matches.map((match) => `${match.path}:${match.line}: ${match.text}`);
        return success(
          `${lines.length > 0 ? lines.join('\n') : 'No matches found.'}${result.truncated ? '\n[search truncated]' : ''}`,
        );
      }
      case 'apply_patch': {
        const project = this.requireProject(projectId);
        const args = parseArgs(toolArgSchemas.apply_patch, rawArgs);
        const result = await this.runner.applyPatch(project, {
          patch: args.patch,
          mode: 'ai',
          checkpointId,
        });
        return success(
          `Applied patch to ${result.changedFiles} file(s): ${result.changedPaths.join(', ')}.`,
        );
      }
      case 'get_file_info': {
        const project = this.requireProject(projectId);
        const args = parseArgs(toolArgSchemas.get_file_info, rawArgs);
        const info = await this.runner.getFileInfo(project, { path: args.path, mode: 'ai' });
        return success(JSON.stringify(info, null, 2));
      }
      case 'execute_command': {
        const project = this.requireProject(projectId);
        const args = parseArgs(toolArgSchemas.execute_command, rawArgs);
        const result = await this.runner.executeCommand(
          project,
          {
            command: args.command,
            cwd: args.cwd,
            timeoutMs: args.timeout_ms,
            background: args.background,
          },
          signal,
        );
        if (args.background) {
          return success(
            `Started background command.\nCommand ID: ${result.commandId}\nStatus: ${result.status}\nOutput is available with get_command_output.`,
          );
        }
        return success(formatCommandResult(result), result.exitCode);
      }
      case 'get_command_output': {
        const project = this.requireProject(projectId);
        const args = parseArgs(toolArgSchemas.get_command_output, rawArgs);
        const result = await this.runner.getCommandOutput(
          project,
          args.command_id,
          args.tail_lines,
        );
        return success(
          `Command ID: ${result.commandId}\nStatus: ${result.status}\nExit code: ${result.exitCode ?? 'none'}${result.truncated ? '\n[output truncated]' : ''}\n\n${result.output || '(no output)'}`,
        );
      }
      case 'stop_command': {
        const project = this.requireProject(projectId);
        const args = parseArgs(toolArgSchemas.stop_command, rawArgs);
        const result = await this.runner.stopCommand(project, args.command_id);
        return success(`Command ${result.commandId} status: ${result.status}.`);
      }
      case 'list_processes': {
        const project = this.requireProject(projectId);
        parseArgs(toolArgSchemas.list_processes, rawArgs);
        const result = await this.runner.listProcesses(project);
        if (result.processes.length === 0) return success('No commands have been started.');
        return success(
          result.processes
            .map(
              (process) =>
                `${process.commandId} [${process.status}] ${process.cwd || '.'}$ ${process.command}`,
            )
            .join('\n'),
        );
      }
      case 'get_exit_code': {
        const project = this.requireProject(projectId);
        const args = parseArgs(toolArgSchemas.get_exit_code, rawArgs);
        const result = await this.runner.getCommandExitCode(project, args.command_id);
        return success(JSON.stringify(result, null, 2));
      }
      case 'git_status': {
        const project = this.requireProject(projectId);
        parseArgs(toolArgSchemas.git_status, rawArgs);
        const status = await this.runner.gitStatus(project);
        if (!status.isRepo) return success('This project is not a Git repository.');
        const header = `Branch: ${status.branch ?? '(detached)'}${status.upstream ? ` -> ${status.upstream}` : ''}${status.ahead || status.behind ? ` (ahead ${status.ahead}, behind ${status.behind})` : ''}`;
        const changes = status.changes.map((change) => `${change.status} ${change.path}`);
        return success(`${header}\n${changes.length > 0 ? changes.join('\n') : 'Working tree is clean.'}`);
      }
      case 'git_diff': {
        const project = this.requireProject(projectId);
        const args = parseArgs(toolArgSchemas.git_diff, rawArgs);
        const result = await this.runner.gitDiff(project, {
          path: args.path,
          staged: args.staged,
        });
        return success(result.diff || 'No changes.');
      }
      case 'git_log': {
        const project = this.requireProject(projectId);
        const args = parseArgs(toolArgSchemas.git_log, rawArgs);
        const result = await this.runner.gitLog(project, { limit: args.limit, path: args.path });
        if (result.commits.length === 0) return success('No commits found.');
        return success(
          result.commits
            .map((commit) => `${commit.hash.slice(0, 10)} ${commit.date} ${commit.author}: ${commit.subject}`)
            .join('\n'),
        );
      }
      case 'git_show': {
        const project = this.requireProject(projectId);
        const args = parseArgs(toolArgSchemas.git_show, rawArgs);
        const result = await this.runner.gitShow(project, args.ref);
        return success(result.output);
      }
      case 'git_branch': {
        const project = this.requireProject(projectId);
        const args = parseArgs(toolArgSchemas.git_branch, rawArgs);
        const action = args.action ?? 'list';
        if (action === 'list') {
          const result = await this.runner.gitBranches(project);
          return success(
            result.branches
              .map((branch) => `${branch.current ? '* ' : '  '}${branch.name} ${branch.hash}`)
              .join('\n') || 'No branches.',
          );
        }
        if (!args.name) throw new ToolExecutionError('INVALID_TOOL_ARGUMENTS', 'Branch name is required.');
        const result = await this.runner.gitBranch(project, { action, name: args.name });
        return success(`${action === 'create' ? 'Created' : 'Switched to'} branch ${result.branch}.`);
      }
      case 'git_add': {
        const project = this.requireProject(projectId);
        const args = parseArgs(toolArgSchemas.git_add, rawArgs);
        const result = await this.runner.gitAdd(project, args.paths);
        return success(`Staged: ${result.staged.join(', ')}`);
      }
      case 'git_commit': {
        const project = this.requireProject(projectId);
        const args = parseArgs(toolArgSchemas.git_commit, rawArgs);
        const result = await this.runner.gitCommit(project, args.message);
        return success(`Created commit ${result.hash}: ${result.subject}`);
      }
      case 'run_tests':
        return success(
          await this.executeDetectedCommand(
            'test',
            parseArgs(toolArgSchemas.run_tests, rawArgs),
            this.requireProject(projectId),
            signal,
          ),
        );
      case 'run_build':
        return success(
          await this.executeDetectedCommand(
            'build',
            parseArgs(toolArgSchemas.run_build, rawArgs),
            this.requireProject(projectId),
            signal,
          ),
        );
      case 'run_linter':
        return success(
          await this.executeDetectedCommand(
            'lint',
            parseArgs(toolArgSchemas.run_linter, rawArgs),
            this.requireProject(projectId),
            signal,
          ),
        );
      case 'get_diagnostics':
        return success(
          await this.executeDetectedCommand(
            'diagnostics',
            parseArgs(toolArgSchemas.get_diagnostics, rawArgs),
            this.requireProject(projectId),
            signal,
          ),
        );
      case 'inspect_dependencies': {
        const project = this.requireProject(projectId);
        parseArgs(toolArgSchemas.inspect_dependencies, rawArgs);
        const result = await this.runner.inspectDependencies(project);
        return success(JSON.stringify(result, null, 2));
      }
      case 'create_task': {
        const args = parseArgs(toolArgSchemas.create_task, rawArgs);
        const now = Date.now();
        const id = createId('task');
        this.db
          .insert(tasksTable)
          .values({
            id,
            chatId,
            projectId,
            title: args.title,
            description: args.description,
            status: 'pending',
            createdAt: now,
            updatedAt: now,
          })
          .run();
        const row = this.db.select().from(tasksTable).where(eq(tasksTable.id, id)).get()!;
        const task = mapTask(row);
        this.events.publish(chatId, { type: 'task.updated', task });
        return success(`Created task ${id}: ${task.title}`);
      }
      case 'update_task': {
        const args = parseArgs(toolArgSchemas.update_task, rawArgs);
        const existing = this.db
          .select()
          .from(tasksTable)
          .where(and(eq(tasksTable.id, args.task_id), eq(tasksTable.chatId, chatId)))
          .get();
        if (!existing) throw new ToolExecutionError('TASK_NOT_FOUND', 'Task was not found in this chat.');
        const patch: Partial<typeof tasksTable.$inferInsert> = { updatedAt: Date.now() };
        if (args.title !== undefined) patch.title = args.title;
        if (args.description !== undefined) patch.description = args.description;
        if (args.status !== undefined) patch.status = args.status;
        this.db.update(tasksTable).set(patch).where(eq(tasksTable.id, args.task_id)).run();
        const row = this.db.select().from(tasksTable).where(eq(tasksTable.id, args.task_id)).get()!;
        const task = mapTask(row);
        this.events.publish(chatId, { type: 'task.updated', task });
        return success(`Updated task ${task.id}: ${formatTask(task)}`);
      }
      case 'complete_task': {
        const args = parseArgs(toolArgSchemas.complete_task, rawArgs);
        const existing = this.db
          .select()
          .from(tasksTable)
          .where(and(eq(tasksTable.id, args.task_id), eq(tasksTable.chatId, chatId)))
          .get();
        if (!existing) throw new ToolExecutionError('TASK_NOT_FOUND', 'Task was not found in this chat.');
        this.db
          .update(tasksTable)
          .set({ status: 'completed', updatedAt: Date.now() })
          .where(eq(tasksTable.id, args.task_id))
          .run();
        const row = this.db.select().from(tasksTable).where(eq(tasksTable.id, args.task_id)).get()!;
        const task = mapTask(row);
        this.events.publish(chatId, { type: 'task.updated', task });
        return success(`Completed task ${task.id}: ${task.title}`);
      }
      case 'list_tasks': {
        const args = parseArgs(toolArgSchemas.list_tasks, rawArgs);
        const rows = this.db
          .select()
          .from(tasksTable)
          .where(
            args.status
              ? and(eq(tasksTable.chatId, chatId), eq(tasksTable.status, args.status))
              : eq(tasksTable.chatId, chatId),
          )
          .all();
        if (rows.length === 0) return success('No tasks.');
        return success(rows.map((row) => formatTask(mapTask(row))).join('\n'));
      }
      case 'create_checkpoint': {
        const project = this.requireProject(projectId);
        const args = parseArgs(toolArgSchemas.create_checkpoint, rawArgs);
        const id = createId('checkpoint');
        const label = args.label?.trim() || 'Manual checkpoint';
        const snapshot = await this.runner.createCheckpointSnapshot(project, id);
        const now = snapshot.createdAt;
        this.db
          .insert(checkpointsTable)
          .values({
            id,
            projectId: project,
            chatId,
            messageId,
            label,
            createdAt: now,
            restoredAt: null,
            kind: 'snapshot',
            fileCount: snapshot.fileCount,
            totalBytes: snapshot.totalBytes,
          })
          .run();
        const row = this.db.select().from(checkpointsTable).where(eq(checkpointsTable.id, id)).get()!;
        this.events.publish(chatId, { type: 'checkpoint.created', checkpoint: mapCheckpoint(row) });
        return success(
          `Created checkpoint ${id} (${label}, ${snapshot.fileCount} file(s), ${formatBytes(snapshot.totalBytes)}).`,
        );
      }
      case 'restore_checkpoint': {
        const project = this.requireProject(projectId);
        const args = parseArgs(toolArgSchemas.restore_checkpoint, rawArgs);
        const checkpoint = this.db
          .select()
          .from(checkpointsTable)
          .where(
            and(
              eq(checkpointsTable.id, args.checkpoint_id),
              eq(checkpointsTable.projectId, project),
            ),
          )
          .get();
        if (!checkpoint) {
          throw new ToolExecutionError('CHECKPOINT_NOT_FOUND', 'Checkpoint was not found in this project.');
        }
        const result = await this.runner.restoreCheckpoint(project, args.checkpoint_id);
        this.db
          .update(checkpointsTable)
          .set({ restoredAt: Date.now() })
          .where(eq(checkpointsTable.id, args.checkpoint_id))
          .run();
        const conflicts = result.conflicts.length
          ? `\nSkipped ${result.conflicts.length} conflicting file(s):\n${result.conflicts
              .map((conflict) => `- ${conflict.path}: ${conflict.reason}`)
              .join('\n')}`
          : '';
        return success(`Restored ${result.restoredFiles} file(s).${conflicts}`);
      }
      case 'read_documentation': {
        const project = this.requireProject(projectId);
        const args = parseArgs(toolArgSchemas.read_documentation, rawArgs);
        const file = await this.runner.readFile(project, { path: args.path, mode: 'ai' });
        if (file.binary) return success(`${file.path} is a binary file.`);
        return success(`Documentation: ${file.path}\n\n${file.content}`);
      }
      case 'read_project_instructions': {
        const project = this.requireProject(projectId);
        parseArgs(toolArgSchemas.read_project_instructions, rawArgs);
        const parts: string[] = [];
        for (const [path, label] of [
          ['AGENTS.md', 'AGENTS.md'],
          ['.rumecode/instructions.md', '.rumecode/instructions.md'],
        ] as const) {
          try {
            const file = await this.runner.readFile(project, { path, mode: 'user' });
            if (!file.binary && file.content.trim()) {
              parts.push(`## ${label}\n\n${file.content.trim()}`);
            }
          } catch (error) {
            if (
              error instanceof ApiError &&
              (error.statusCode === 404 || error.statusCode === 403 || error.statusCode === 413)
            ) {
              continue;
            }
            throw error;
          }
        }
        return success(parts.length > 0 ? parts.join('\n\n') : 'No project instructions found.');
      }
      default:
        throw new ToolExecutionError('UNKNOWN_TOOL', `Unknown tool: ${toolName}`);
    }
  }
}

export function toolCallToParsedArgs(call: ToolCall): ParsedToolArgs {
  return call.arguments && typeof call.arguments === 'object' && !Array.isArray(call.arguments)
    ? (call.arguments as ParsedToolArgs)
    : {};
}
