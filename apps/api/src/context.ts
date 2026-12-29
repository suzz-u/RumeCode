import type { ApiConfig } from '@rumecode/config';
import type { RumeDatabase } from '@rumecode/database';
import type { ChatEventBus } from './lib/event-bus';
import type { RunnerClient } from './lib/runner-client';
import { AgentRunner } from './services/agent-runner';
import { AuthService } from './services/auth';
import { ChatService } from './services/chats';
import { CommitMessageService } from './services/commit-message';
import { ModelService } from './services/models';
import { ProjectService } from './services/projects';
import { PromptTemplateService } from './services/prompt-templates';
import { ProviderService } from './services/providers';
import { SetupService } from './services/setup';
import { ToolExecutor } from './services/tool-executor';
import { UpdateService } from './services/updates';
import { UsageService } from './services/usage';

export interface AppContext {
  config: ApiConfig;
  db: RumeDatabase;
  masterKey: Buffer;
  runnerToken: string;
  runner: RunnerClient;
  events: ChatEventBus;
  auth: AuthService;
  providers: ProviderService;
  models: ModelService;
  projects: ProjectService;
  usage: UsageService;
  tools: ToolExecutor;
  agent: AgentRunner;
  chats: ChatService;
  commitMessage: CommitMessageService;
  setup: SetupService;
  updates: UpdateService;
  promptTemplates: PromptTemplateService;
}

export function buildAppContext(input: {
  config: ApiConfig;
  db: RumeDatabase;
  masterKey: Buffer;
  runnerToken: string;
  runner: RunnerClient;
  events: ChatEventBus;
}): AppContext {
  const auth = new AuthService(input.db, input.config.sessionDays, input.config.cookieSecure);
  const providers = new ProviderService(input.db, input.masterKey);
  const models = new ModelService(input.db, providers);
  const projects = new ProjectService(input.db, input.runner);
  const usage = new UsageService(input.db);
  const tools = new ToolExecutor(input.db, input.runner, input.events);
  const agent = new AgentRunner(input.db, models, projects, tools, input.events);
  const commitMessage = new CommitMessageService(input.db, models, projects, input.runner);
  const chats = new ChatService(
    input.db,
    models,
    projects,
    input.runner,
    agent,
    input.events,
  );
  const setup = new SetupService(input.db, input.masterKey);
  const updates = new UpdateService(
    input.config.updateRepository,
    input.config.installMode,
    input.config.portableRoot,
  );
  const promptTemplates = new PromptTemplateService(input.db);
  return {
    config: input.config,
    db: input.db,
    masterKey: input.masterKey,
    runnerToken: input.runnerToken,
    runner: input.runner,
    events: input.events,
    auth,
    providers,
    models,
    projects,
    usage,
    tools,
    agent,
    chats,
    commitMessage,
    setup,
    updates,
    promptTemplates,
  };
}
