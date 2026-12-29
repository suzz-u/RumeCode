import type { AgentMode, JsonObject, ToolDefinition } from '@rumecode/shared';

const pathProperty = {
  type: 'string',
  description: 'Path relative to the project root, using forward slashes.',
};

function objectSchema(
  properties: Record<string, unknown>,
  required: string[] = [],
): ToolDefinition['parameters'] {
  return {
    type: 'object',
    properties: properties as JsonObject,
    ...(required.length > 0 ? { required } : {}),
  };
}

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: 'list_directory',
    description:
      'List files and folders in a project directory. Build output, dependencies and secret files are omitted.',
    category: 'filesystem',
    readOnly: true,
    parameters: objectSchema(
      {
        path: { ...pathProperty, description: 'Directory relative to the project root. Omit for the root.' },
        depth: { type: 'integer', minimum: 1, maximum: 3, description: 'How many levels to list. Default 2.' },
      },
    ),
  },
  {
    name: 'read_file',
    description:
      'Read a text file in the project. Use start_line and line_count for long files. Secret files are not readable.',
    category: 'filesystem',
    readOnly: true,
    parameters: objectSchema(
      {
        path: pathProperty,
        start_line: { type: 'integer', minimum: 1, description: 'First line to return (1-based).' },
        line_count: { type: 'integer', minimum: 1, maximum: 2000, description: 'Maximum lines to return.' },
      },
      ['path'],
    ),
  },
  {
    name: 'read_multiple_files',
    description: 'Read several text files in one call. Prefer this for reviewing a small set of related files.',
    category: 'filesystem',
    readOnly: true,
    parameters: objectSchema(
      {
        paths: {
          type: 'array',
          items: { type: 'string' },
          minItems: 1,
          maxItems: 20,
          description: 'Project-relative paths.',
        },
      },
      ['paths'],
    ),
  },
  {
    name: 'create_file',
    description:
      'Create a text file with the given content. Parent folders are created automatically. Fails if the file exists unless overwrite is true.',
    category: 'filesystem',
    readOnly: false,
    parameters: objectSchema(
      {
        path: pathProperty,
        content: { type: 'string', description: 'Complete file content.' },
        overwrite: { type: 'boolean', description: 'Replace an existing file. Default false.' },
      },
      ['path', 'content'],
    ),
  },
  {
    name: 'edit_file',
    description:
      'Replace an exact piece of text in a file. The old_string must match once unless replace_all is true. Read the file first.',
    category: 'filesystem',
    readOnly: false,
    parameters: objectSchema(
      {
        path: pathProperty,
        old_string: { type: 'string', description: 'Exact text to replace, including indentation.' },
        new_string: { type: 'string', description: 'Replacement text.' },
        replace_all: { type: 'boolean', description: 'Replace every occurrence. Default false.' },
      },
      ['path', 'old_string', 'new_string'],
    ),
  },
  {
    name: 'delete_file',
    description: 'Delete a file or an empty directory.',
    category: 'filesystem',
    readOnly: false,
    parameters: objectSchema({ path: pathProperty }, ['path']),
  },
  {
    name: 'move_file',
    description: 'Move or rename a file or directory inside the project.',
    category: 'filesystem',
    readOnly: false,
    parameters: objectSchema(
      {
        from: { ...pathProperty, description: 'Existing source path.' },
        to: { ...pathProperty, description: 'Destination path.' },
      },
      ['from', 'to'],
    ),
  },
  {
    name: 'copy_file',
    description: 'Copy a file or directory to another path inside the project.',
    category: 'filesystem',
    readOnly: false,
    parameters: objectSchema(
      {
        source: { ...pathProperty, description: 'Existing source path.' },
        destination: { ...pathProperty, description: 'Destination path.' },
      },
      ['source', 'destination'],
    ),
  },
  {
    name: 'create_directory',
    description: 'Create a directory, including missing parents.',
    category: 'filesystem',
    readOnly: false,
    parameters: objectSchema({ path: pathProperty }, ['path']),
  },
  {
    name: 'search_files',
    description: 'Find files by name or glob pattern inside the project.',
    category: 'filesystem',
    readOnly: true,
    parameters: objectSchema(
      {
        pattern: { type: 'string', description: 'Glob or partial file name, for example *.ts or package.json.' },
        path: { ...pathProperty, description: 'Directory to search. Omit for the project root.' },
        max_results: { type: 'integer', minimum: 1, maximum: 100, description: 'Default 50.' },
      },
      ['pattern'],
    ),
  },
  {
    name: 'search_content',
    description: 'Search project text files for a string or regular expression.',
    category: 'filesystem',
    readOnly: true,
    parameters: objectSchema(
      {
        pattern: { type: 'string', description: 'Text or regular expression to find.' },
        path: { ...pathProperty, description: 'Directory to search. Omit for the project root.' },
        regex: { type: 'boolean', description: 'Treat pattern as a regular expression. Default false.' },
        case_sensitive: { type: 'boolean', description: 'Default false.' },
        max_results: { type: 'integer', minimum: 1, maximum: 100, description: 'Default 50.' },
      },
      ['pattern'],
    ),
  },
  {
    name: 'apply_patch',
    description: 'Apply a unified diff patch to one or more project files.',
    category: 'filesystem',
    readOnly: false,
    parameters: objectSchema(
      {
        patch: { type: 'string', description: 'Unified diff text with ---/+++ and @@ hunks.' },
      },
      ['patch'],
    ),
  },
  {
    name: 'get_file_info',
    description: 'Get metadata for a file or directory: type, size, modification time.',
    category: 'filesystem',
    readOnly: true,
    parameters: objectSchema({ path: pathProperty }, ['path']),
  },
  {
    name: 'execute_command',
    description:
      'Run a shell command inside the project sandbox. Non-background commands wait and return output. Use background for long-running servers, then read output or stop them by id.',
    category: 'terminal',
    readOnly: false,
    parameters: objectSchema(
      {
        command: { type: 'string', description: 'Shell command to run with bash/sh -lc.' },
        cwd: { ...pathProperty, description: 'Working directory relative to the project root.' },
        timeout_ms: { type: 'integer', minimum: 1000, maximum: 900000, description: 'Timeout; default 300000.' },
        background: { type: 'boolean', description: 'Return immediately with a command id. Default false.' },
      },
      ['command'],
    ),
  },
  {
    name: 'get_command_output',
    description: 'Read buffered output from a command started by execute_command.',
    category: 'terminal',
    readOnly: true,
    parameters: objectSchema(
      {
        command_id: { type: 'string', description: 'ID returned by execute_command.' },
        tail_lines: { type: 'integer', minimum: 1, maximum: 2000, description: 'Return only the last lines.' },
      },
      ['command_id'],
    ),
  },
  {
    name: 'stop_command',
    description: 'Stop a background command and its child processes.',
    category: 'terminal',
    readOnly: false,
    parameters: objectSchema(
      { command_id: { type: 'string', description: 'ID returned by execute_command.' } },
      ['command_id'],
    ),
  },
  {
    name: 'list_processes',
    description: 'List commands started in the current project sandbox.',
    category: 'terminal',
    readOnly: true,
    parameters: objectSchema({}),
  },
  {
    name: 'get_exit_code',
    description: 'Get the exit code and status of a command started by execute_command.',
    category: 'terminal',
    readOnly: true,
    parameters: objectSchema(
      { command_id: { type: 'string', description: 'ID returned by execute_command.' } },
      ['command_id'],
    ),
  },
  {
    name: 'git_status',
    description: 'Show the Git branch and working tree status.',
    category: 'git',
    readOnly: true,
    parameters: objectSchema({}),
  },
  {
    name: 'git_diff',
    description: 'Show unstaged or staged Git changes.',
    category: 'git',
    readOnly: true,
    parameters: objectSchema({
      path: pathProperty,
      staged: { type: 'boolean', description: 'Show staged changes. Default false.' },
    }),
  },
  {
    name: 'git_log',
    description: 'Show recent Git commits.',
    category: 'git',
    readOnly: true,
    parameters: objectSchema({
      limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Default 10.' },
      path: pathProperty,
    }),
  },
  {
    name: 'git_branch',
    description: 'List, create or switch local Git branches. Push is not performed by this tool.',
    category: 'git',
    readOnly: false,
    parameters: objectSchema(
      {
        action: { type: 'string', enum: ['list', 'create', 'switch'], description: 'Default list.' },
        name: { type: 'string', description: 'Branch name for create or switch.' },
      },
    ),
  },
  {
    name: 'git_add',
    description: 'Stage specific file paths for the next commit.',
    category: 'git',
    readOnly: false,
    parameters: objectSchema(
      {
        paths: {
          type: 'array',
          items: { type: 'string' },
          minItems: 1,
          description: 'Project-relative paths to stage.',
        },
      },
      ['paths'],
    ),
  },
  {
    name: 'git_commit',
    description: 'Create a local Git commit from staged changes. Does not push.',
    category: 'git',
    readOnly: false,
    parameters: objectSchema(
      { message: { type: 'string', description: 'Commit message.' } },
      ['message'],
    ),
  },
  {
    name: 'git_show',
    description: 'Show a commit or object, including its diff.',
    category: 'git',
    readOnly: true,
    parameters: objectSchema({
      ref: { type: 'string', description: 'Commit or ref. Default HEAD.' },
    }),
  },
  {
    name: 'run_tests',
    description:
      'Run the project test command. Pass command when the repository does not use a conventional script.',
    category: 'development',
    readOnly: false,
    parameters: objectSchema({
      command: { type: 'string', description: 'Optional explicit test command.' },
      timeout_ms: { type: 'integer', minimum: 1000, maximum: 900000 },
    }),
  },
  {
    name: 'run_build',
    description:
      'Run the project build command. Pass command when the repository does not use a conventional script.',
    category: 'development',
    readOnly: false,
    parameters: objectSchema({
      command: { type: 'string', description: 'Optional explicit build command.' },
      timeout_ms: { type: 'integer', minimum: 1000, maximum: 900000 },
    }),
  },
  {
    name: 'run_linter',
    description:
      'Run the project lint command. Pass command when the repository does not use a conventional script.',
    category: 'development',
    readOnly: false,
    parameters: objectSchema({
      command: { type: 'string', description: 'Optional explicit lint command.' },
      timeout_ms: { type: 'integer', minimum: 1000, maximum: 900000 },
    }),
  },
  {
    name: 'get_diagnostics',
    description:
      'Run a type check or diagnostics command and report errors. Pass command when the project needs a specific checker.',
    category: 'development',
    readOnly: false,
    parameters: objectSchema({
      command: { type: 'string', description: 'Optional explicit diagnostics command.' },
      timeout_ms: { type: 'integer', minimum: 1000, maximum: 900000 },
    }),
  },
  {
    name: 'inspect_dependencies',
    description:
      'Summarize package manifests, lockfiles, and installed dependency metadata without changing files.',
    category: 'development',
    readOnly: true,
    parameters: objectSchema({}),
  },
  {
    name: 'create_task',
    description: 'Add a task to the current chat plan.',
    category: 'tasks',
    readOnly: false,
    parameters: objectSchema(
      {
        title: { type: 'string', description: 'Short task title.' },
        description: { type: 'string', description: 'Optional details.' },
      },
      ['title'],
    ),
  },
  {
    name: 'update_task',
    description: 'Update a task title, description, or status.',
    category: 'tasks',
    readOnly: false,
    parameters: objectSchema(
      {
        task_id: { type: 'string' },
        title: { type: 'string' },
        description: { type: 'string' },
        status: { type: 'string', enum: ['pending', 'in_progress', 'completed', 'blocked'] },
      },
      ['task_id'],
    ),
  },
  {
    name: 'complete_task',
    description: 'Mark a task as completed.',
    category: 'tasks',
    readOnly: false,
    parameters: objectSchema({ task_id: { type: 'string' } }, ['task_id']),
  },
  {
    name: 'list_tasks',
    description: 'List tasks in the current chat plan.',
    category: 'tasks',
    readOnly: true,
    parameters: objectSchema({
      status: { type: 'string', enum: ['pending', 'in_progress', 'completed', 'blocked'] },
    }),
  },
  {
    name: 'create_checkpoint',
    description:
      'Create a manual checkpoint that saves a snapshot of the project files before a larger change.',
    category: 'tasks',
    readOnly: false,
    parameters: objectSchema({
      label: { type: 'string', description: 'Short checkpoint label.' },
    }),
  },
  {
    name: 'restore_checkpoint',
    description:
      'Restore files from an earlier checkpoint (an automatic AI edit checkpoint or a manual snapshot). Files changed by the user after the checkpoint are skipped and reported.',
    category: 'tasks',
    readOnly: false,
    parameters: objectSchema({ checkpoint_id: { type: 'string' } }, ['checkpoint_id']),
  },
  {
    name: 'read_documentation',
    description: 'Read a documentation file from the project, such as README.md or a file under docs/.',
    category: 'documentation',
    readOnly: true,
    parameters: objectSchema({ path: pathProperty }, ['path']),
  },
  {
    name: 'read_project_instructions',
    description: 'Read AGENTS.md and .rumecode/instructions.md for this project.',
    category: 'documentation',
    readOnly: true,
    parameters: objectSchema({}),
  },
];

export const TOOL_DEFINITION_MAP = new Map(
  TOOL_DEFINITIONS.map((definition) => [definition.name, definition]),
);

export function getToolDefinition(name: string): ToolDefinition | undefined {
  return TOOL_DEFINITION_MAP.get(name);
}

export function getToolDefinitionsForMode(mode: AgentMode): ToolDefinition[] {
  if (mode === 'ask') {
    return TOOL_DEFINITIONS.filter((tool) => tool.readOnly);
  }
  if (mode === 'plan') {
    return TOOL_DEFINITIONS.filter(
      (tool) =>
        tool.readOnly ||
        tool.name === 'create_task' ||
        tool.name === 'update_task' ||
        tool.name === 'complete_task',
    );
  }
  return TOOL_DEFINITIONS;
}
