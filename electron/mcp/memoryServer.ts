import * as path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import type { SharedMemorySection } from '../../shared/types';
import { MemoryStore, normalizeProjectPath } from '../core/memoryStore';

interface ParsedMemoryServerArgs {
  defaultProjectPath: string;
  dbPath: string;
}

function parseMemoryServerArgs(argv: string[]): ParsedMemoryServerArgs {
  let projectArg: string | undefined;
  let dbArg: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--project' && i + 1 < argv.length) {
      projectArg = argv[++i];
    } else if (token.startsWith('--project=')) {
      projectArg = token.slice('--project='.length);
    } else if (token === '--db' && i + 1 < argv.length) {
      dbArg = argv[++i];
    } else if (token.startsWith('--db=')) {
      dbArg = token.slice('--db='.length);
    }
  }

  const defaultProjectPath = normalizeProjectPath(
    projectArg?.trim() ||
      process.env.ORCHESTRATOR_PROJECT_PATH?.trim() ||
      process.cwd(),
  );
  const dbPath = path.resolve(
    dbArg?.trim() ||
      process.env.ORCHESTRATOR_DB_PATH?.trim() ||
      path.join(defaultProjectPath, '.orchestrator', 'memory.db'),
  );

  return { defaultProjectPath, dbPath };
}

export function createMemoryMcpServer(options: {
  defaultProjectPath: string;
  dbPath: string;
}): { server: McpServer; memoryStore: MemoryStore } {
  const defaultProjectPath = normalizeProjectPath(options.defaultProjectPath);
  const memoryStore = new MemoryStore(options.dbPath);

  const server = new McpServer({
    name: 'agent-orchestrator-memory',
    version: '0.1.0',
  });

  server.registerTool(
    'read_shared_memory',
    {
      title: 'Read Shared Memory',
      description:
        'Read the project local .orchestrator/SHARED_MEMORY.md and recent SQLite task handoff records (account-decoupled local memory).',
      inputSchema: {
        project_path: z.string().optional(),
        include_recent_records: z.boolean().optional(),
        limit: z.number().int().min(1).max(50).optional(),
      },
    },
    async (args) => {
      const targetProject = args.project_path?.trim() || defaultProjectPath;
      const doc = memoryStore.readSharedMemory(targetProject);
      const includeRecords = args.include_recent_records !== false;
      const sections: string[] = [
        `Project: ${doc.projectPath}`,
        `File: ${doc.filePath}`,
        `Exists: ${doc.exists ? 'yes' : 'no'}`,
        `UpdatedAt: ${doc.updatedAt ?? 'none'}`,
        '',
        doc.exists && doc.content.trim()
          ? doc.content.trim()
          : '(SHARED_MEMORY.md does not exist yet for this project.)',
      ];

      if (includeRecords) {
        const records = memoryStore.listTaskRecords(
          targetProject,
          args.limit ?? 10,
        );
        sections.push('', '## Recent Task Handoff Records (SQLite)');
        if (records.length === 0) {
          sections.push('(No task handoff records found.)');
        } else {
          for (const rec of records) {
            sections.push(
              `- [${rec.created_at}] [${rec.agent_name} · ${rec.role}] (id=${rec.id}) ${rec.task_summary}`,
            );
          }
        }
      }

      return {
        content: [{ type: 'text' as const, text: sections.join('\n') }],
      };
    },
  );

  server.registerTool(
    'append_shared_memory',
    {
      title: 'Append Shared Memory',
      description:
        'Append an architecture decision, modified files summary, pitfall note, or handoff entry to .orchestrator/SHARED_MEMORY.md and persist a record in local SQLite.',
      inputSchema: {
        project_path: z.string().optional(),
        section: z
          .enum(['architecture', 'modified_files', 'pitfalls', 'handoff_log'])
          .optional(),
        entry: z.string().min(1),
        agent_name: z.string().optional(),
        role: z.string().optional(),
        changed_files: z.array(z.string()).optional(),
      },
    },
    async (args) => {
      const targetProject = args.project_path?.trim() || defaultProjectPath;
      const section: SharedMemorySection = args.section ?? 'handoff_log';
      const result = memoryStore.appendSharedMemory({
        projectPath: targetProject,
        section,
        entry: args.entry,
        agentName: args.agent_name,
        role: args.role,
        changedFiles: args.changed_files,
        recordToDb: true,
      });

      const lines = [
        `Appended shared memory successfully.`,
        `File: ${result.document.filePath}`,
        `Section: ${section}`,
        `RecordId: ${result.record?.id ?? 'none'}`,
      ];

      return {
        content: [{ type: 'text' as const, text: lines.join('\n') }],
      };
    },
  );

  return { server, memoryStore };
}

async function main(): Promise<void> {
  const args = parseMemoryServerArgs(process.argv.slice(2));
  const { server, memoryStore } = createMemoryMcpServer(args);

  const shutdown = (): void => {
    memoryStore.close();
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

if (require.main === module) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.stack || error.message : String(error);
    console.error(`[agent-orchestrator-memory] Fatal error: ${message}`);
    process.exit(1);
  });
}
