import { z } from 'zod';

const pathSchema = z.string().min(1).max(1000);

export const toolArgSchemas = {
  list_directory: z.object({
    path: z.string().max(1000).optional().default(''),
    depth: z.number().int().min(1).max(3).optional(),
  }),
  read_file: z.object({
    path: pathSchema,
    start_line: z.number().int().min(1).optional(),
    line_count: z.number().int().min(1).max(2000).optional(),
  }),
  read_multiple_files: z.object({
    paths: z.array(pathSchema).min(1).max(20),
  }),
  create_file: z.object({
    path: pathSchema,
    content: z.string().max(2_000_000),
    overwrite: z.boolean().optional().default(false),
  }),
  edit_file: z.object({
    path: pathSchema,
    old_string: z.string().min(1).max(500_000),
    new_string: z.string().max(500_000),
    replace_all: z.boolean().optional().default(false),
  }),
  delete_file: z.object({ path: pathSchema }),
  move_file: z.object({ from: pathSchema, to: pathSchema }),
  copy_file: z.object({ source: pathSchema, destination: pathSchema }),
  create_directory: z.object({ path: pathSchema }),
  search_files: z.object({
    pattern: z.string().min(1).max(500),
    path: z.string().max(1000).optional(),
    max_results: z.number().int().min(1).max(100).optional(),
  }),
  search_content: z.object({
    pattern: z.string().min(1).max(500),
    path: z.string().max(1000).optional(),
    regex: z.boolean().optional(),
    case_sensitive: z.boolean().optional(),
    max_results: z.number().int().min(1).max(100).optional(),
  }),
  apply_patch: z.object({ patch: z.string().min(1).max(600_000) }),
  get_file_info: z.object({ path: pathSchema }),
  execute_command: z.object({
    command: z.string().min(1).max(20_000),
    cwd: z.string().max(1000).optional(),
    timeout_ms: z.number().int().min(1000).max(900_000).optional(),
    background: z.boolean().optional(),
  }),
  get_command_output: z.object({
    command_id: z.string().min(1).max(200),
    tail_lines: z.number().int().min(1).max(2000).optional(),
  }),
  stop_command: z.object({ command_id: z.string().min(1).max(200) }),
  list_processes: z.object({}),
  get_exit_code: z.object({ command_id: z.string().min(1).max(200) }),
  git_status: z.object({}),
  git_diff: z.object({
    path: z.string().max(1000).optional(),
    staged: z.boolean().optional(),
  }),
  git_log: z.object({
    limit: z.number().int().min(1).max(50).optional(),
    path: z.string().max(1000).optional(),
  }),
  git_branch: z.object({
    action: z.enum(['list', 'create', 'switch']).optional(),
    name: z.string().min(1).max(200).optional(),
  }),
  git_add: z.object({ paths: z.array(pathSchema).min(1).max(200) }),
  git_commit: z.object({ message: z.string().min(1).max(5000) }),
  git_show: z.object({ ref: z.string().max(200).optional() }),
  run_tests: z.object({
    command: z.string().min(1).max(20_000).optional(),
    timeout_ms: z.number().int().min(1000).max(900_000).optional(),
  }),
  run_build: z.object({
    command: z.string().min(1).max(20_000).optional(),
    timeout_ms: z.number().int().min(1000).max(900_000).optional(),
  }),
  run_linter: z.object({
    command: z.string().min(1).max(20_000).optional(),
    timeout_ms: z.number().int().min(1000).max(900_000).optional(),
  }),
  get_diagnostics: z.object({
    command: z.string().min(1).max(20_000).optional(),
    timeout_ms: z.number().int().min(1000).max(900_000).optional(),
  }),
  inspect_dependencies: z.object({}),
  create_task: z.object({
    title: z.string().min(1).max(200),
    description: z.string().max(5000).optional().default(''),
  }),
  update_task: z.object({
    task_id: z.string().min(1).max(200),
    title: z.string().min(1).max(200).optional(),
    description: z.string().max(5000).optional(),
    status: z.enum(['pending', 'in_progress', 'completed', 'blocked']).optional(),
  }),
  complete_task: z.object({ task_id: z.string().min(1).max(200) }),
  list_tasks: z.object({
    status: z.enum(['pending', 'in_progress', 'completed', 'blocked']).optional(),
  }),
  create_checkpoint: z.object({
    label: z.string().max(200).optional(),
  }),
  restore_checkpoint: z.object({ checkpoint_id: z.string().min(1).max(200) }),
  read_documentation: z.object({ path: pathSchema }),
  read_project_instructions: z.object({}),
} as const;

export type ToolArgSchemas = typeof toolArgSchemas;
