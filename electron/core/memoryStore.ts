import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import Database from 'better-sqlite3';
import type {
  AppendSharedMemoryInput,
  McpConfigSnippet,
  MemoryTaskRecord,
  SharedMemoryDocument,
  SharedMemorySection,
} from '../../shared/types';

export const SHARED_MEMORY_SECTIONS: Readonly<Record<SharedMemorySection, string>> = {
  architecture: '## 架构决策 (Architecture Decisions)',
  modified_files: '## 已修改文件 (Modified Files)',
  pitfalls: '## 踩坑记录 (Pitfalls & Notes)',
  handoff_log: '## 任务流转记录 (Task Handoff Log)',
};

const SECTION_ORDER: readonly SharedMemorySection[] = [
  'architecture',
  'modified_files',
  'pitfalls',
  'handoff_log',
];

export const DEFAULT_MCP_SERVER_NAME = 'agent-orchestrator-memory';
export const DEFAULT_MCP_TOOLS = [
  'read_shared_memory',
  'append_shared_memory',
] as const;

export function normalizeProjectPath(projectPath: string): string {
  const trimmed = projectPath.trim();
  const resolved = path.resolve(trimmed || process.cwd());
  const root = path.parse(resolved).root;
  if (resolved === root) {
    return resolved;
  }
  return resolved.replace(/[\\/]+$/, '');
}

export function createDefaultSharedMemoryTemplate(): string {
  return [
    '# Shared Project Memory',
    '',
    '> 本地共享记忆（Account-Decoupled）：仅存储在当前项目 `.orchestrator/SHARED_MEMORY.md` 与本地 SQLite，与任何 CLI 登录账号/凭据完全解耦。',
    '',
    SHARED_MEMORY_SECTIONS.architecture,
    '',
    SHARED_MEMORY_SECTIONS.modified_files,
    '',
    SHARED_MEMORY_SECTIONS.pitfalls,
    '',
    SHARED_MEMORY_SECTIONS.handoff_log,
    '',
  ].join('\n');
}

export function buildMcpConfigSnippet(params: {
  serverScriptPath: string;
  dbPath: string;
  projectPath: string;
}): McpConfigSnippet {
  const resolvedScript = path.resolve(params.serverScriptPath);
  const resolvedDb = path.resolve(params.dbPath);
  const resolvedProject = normalizeProjectPath(params.projectPath);
  const args = [
    resolvedScript,
    '--project',
    resolvedProject,
    '--db',
    resolvedDb,
  ];
  const tools = [...DEFAULT_MCP_TOOLS];
  const configJson = JSON.stringify(
    {
      mcpServers: {
        [DEFAULT_MCP_SERVER_NAME]: {
          command: 'node',
          args,
        },
      },
    },
    null,
    2,
  );

  return {
    serverName: DEFAULT_MCP_SERVER_NAME,
    command: 'node',
    args,
    serverScriptPath: resolvedScript,
    dbPath: resolvedDb,
    projectPath: resolvedProject,
    tools,
    configJson,
  };
}

function formatIsoShort(dateInput?: string): string {
  const parsed = dateInput ? new Date(dateInput) : new Date();
  const safe = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  return safe.toISOString().replace('T', ' ').slice(0, 19);
}

function formatBullet(
  entry: string,
  agentName?: string,
  role?: string,
  isoShort?: string,
): string {
  const ts = isoShort || formatIsoShort();
  const actor = agentName?.trim() || 'orchestrator';
  const roleLabel = role?.trim() ? ` · ${role.trim()}` : '';
  const cleanEntry = entry.replace(/\r?\n+/g, ' ').trim();
  return `- [${ts}] [${actor}${roleLabel}] ${cleanEntry}`;
}

function insertBulletUnderHeading(
  markdown: string,
  heading: string,
  bulletLine: string,
): string {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const headingIndex = lines.findIndex((line) => line.trimEnd() === heading);

  if (headingIndex === -1) {
    const trimmedEnd = normalized.trimEnd();
    return `${trimmedEnd}\n\n${heading}\n${bulletLine}\n`;
  }

  let nextHeadingIndex = lines.length;
  for (let i = headingIndex + 1; i < lines.length; i++) {
    if (lines[i].startsWith('## ')) {
      nextHeadingIndex = i;
      break;
    }
  }

  let insertIndex = nextHeadingIndex;
  while (
    insertIndex > headingIndex + 1 &&
    lines[insertIndex - 1].trim() === ''
  ) {
    insertIndex--;
  }

  const before = lines.slice(0, insertIndex);
  const after = lines.slice(insertIndex);

  const result: string[] = [...before, bulletLine];
  if (nextHeadingIndex < lines.length) {
    const restFromNextHeading = lines.slice(nextHeadingIndex);
    result.push('', ...restFromNextHeading);
  } else {
    const trailingNonEmpty = after.some((line) => line.trim() !== '');
    if (trailingNonEmpty) {
      result.push(...after);
    } else {
      result.push('');
    }
  }

  return `${result.join('\n').replace(/\n+$/, '')}\n`;
}

export class MemoryStore {
  private readonly dbPath: string;
  private db: Database.Database | null;

  constructor(dbPath: string) {
    this.dbPath = path.resolve(dbPath);
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });

    this.db = new Database(this.dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('busy_timeout = 5000');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS task_handoff_records (
        id TEXT PRIMARY KEY,
        project_path TEXT NOT NULL,
        agent_name TEXT NOT NULL,
        role TEXT NOT NULL,
        task_summary TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_task_handoff_project_created
        ON task_handoff_records (project_path, created_at DESC);
    `);
  }

  getDbPath(): string {
    return this.dbPath;
  }

  getSharedMemoryPath(projectPath: string): string {
    return path.join(
      normalizeProjectPath(projectPath),
      '.orchestrator',
      'SHARED_MEMORY.md',
    );
  }

  readSharedMemory(projectPath: string): SharedMemoryDocument {
    const normalizedProject = normalizeProjectPath(projectPath);
    const filePath = this.getSharedMemoryPath(normalizedProject);

    if (!fs.existsSync(filePath)) {
      return {
        projectPath: normalizedProject,
        filePath,
        exists: false,
        content: '',
        updatedAt: null,
      };
    }

    const content = fs.readFileSync(filePath, 'utf8');
    const stat = fs.statSync(filePath);
    return {
      projectPath: normalizedProject,
      filePath,
      exists: true,
      content,
      updatedAt: stat.mtime.toISOString(),
    };
  }

  writeSharedMemory(
    projectPath: string,
    content: string,
  ): SharedMemoryDocument {
    const normalizedProject = normalizeProjectPath(projectPath);
    const filePath = this.getSharedMemoryPath(normalizedProject);
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });

    const tempPath = path.join(
      dir,
      `.SHARED_MEMORY.${process.pid}.${randomUUID()}.tmp`,
    );
    try {
      fs.writeFileSync(tempPath, content, 'utf8');
      fs.renameSync(tempPath, filePath);
    } catch (error) {
      try {
        if (fs.existsSync(tempPath)) {
          fs.unlinkSync(tempPath);
        }
      } catch {
        // Ignore cleanup failure for temp file.
      }
      throw error;
    }

    const stat = fs.statSync(filePath);
    return {
      projectPath: normalizedProject,
      filePath,
      exists: true,
      content,
      updatedAt: stat.mtime.toISOString(),
    };
  }

  appendSharedMemory(input: AppendSharedMemoryInput): {
    document: SharedMemoryDocument;
    record?: MemoryTaskRecord;
  } {
    const cleanEntry = input.entry?.trim() ?? '';
    if (!cleanEntry) {
      throw new Error('共享记忆内容不能为空');
    }

    const sectionHeading =
      SHARED_MEMORY_SECTIONS[input.section] ??
      SHARED_MEMORY_SECTIONS.handoff_log;
    const nowIso = new Date().toISOString();
    const isoShort = formatIsoShort(nowIso);

    const existing = this.readSharedMemory(input.projectPath);
    let nextContent = existing.exists && existing.content.trim()
      ? existing.content
      : createDefaultSharedMemoryTemplate();

    const mainBullet = formatBullet(
      cleanEntry,
      input.agentName,
      input.role,
      isoShort,
    );
    nextContent = insertBulletUnderHeading(
      nextContent,
      sectionHeading,
      mainBullet,
    );

    const cleanChangedFiles = Array.from(
      new Set(
        (input.changedFiles ?? [])
          .map((f) => f.trim())
          .filter((f) => f.length > 0),
      ),
    );
    if (cleanChangedFiles.length > 0 && input.section !== 'modified_files') {
      const filesBullet = formatBullet(
        cleanChangedFiles.join(', '),
        input.agentName,
        input.role,
        isoShort,
      );
      nextContent = insertBulletUnderHeading(
        nextContent,
        SHARED_MEMORY_SECTIONS.modified_files,
        filesBullet,
      );
    }

    const document = this.writeSharedMemory(input.projectPath, nextContent);

    if (input.recordToDb !== false) {
      const record = this.recordTaskSummary({
        projectPath: input.projectPath,
        agentName: input.agentName?.trim() || 'orchestrator',
        role: input.role?.trim() || input.section,
        taskSummary: cleanEntry,
        createdAt: nowIso,
      });
      return { document, record };
    }

    return { document };
  }

  recordTaskSummary(input: {
    projectPath: string;
    agentName: string;
    role: string;
    taskSummary: string;
    createdAt?: string;
  }): MemoryTaskRecord {
    const db = this.requireDb();
    const record: MemoryTaskRecord = {
      id: randomUUID(),
      project_path: normalizeProjectPath(input.projectPath),
      agent_name: input.agentName.trim() || 'orchestrator',
      role: input.role.trim() || 'general',
      task_summary: input.taskSummary.replace(/\r?\n+/g, ' ').trim(),
      created_at: input.createdAt || new Date().toISOString(),
    };

    const stmt = db.prepare(`
      INSERT INTO task_handoff_records (
        id,
        project_path,
        agent_name,
        role,
        task_summary,
        created_at
      ) VALUES (?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      record.id,
      record.project_path,
      record.agent_name,
      record.role,
      record.task_summary,
      record.created_at,
    );
    return record;
  }

  listTaskRecords(projectPath?: string, limit = 50): MemoryTaskRecord[] {
    const db = this.requireDb();
    const safeLimit = Math.max(
      1,
      Math.min(200, Math.floor(Number.isFinite(limit) ? limit : 50)),
    );

    if (projectPath && projectPath.trim()) {
      const normalizedProject = normalizeProjectPath(projectPath);
      const sql =
        process.platform === 'win32'
          ? `
              SELECT id, project_path, agent_name, role, task_summary, created_at
              FROM task_handoff_records
              WHERE LOWER(project_path) = LOWER(?)
              ORDER BY created_at DESC, rowid DESC
              LIMIT ?
            `
          : `
              SELECT id, project_path, agent_name, role, task_summary, created_at
              FROM task_handoff_records
              WHERE project_path = ?
              ORDER BY created_at DESC, rowid DESC
              LIMIT ?
            `;
      return db.prepare(sql).all(normalizedProject, safeLimit) as MemoryTaskRecord[];
    }

    return db
      .prepare(
        `
          SELECT id, project_path, agent_name, role, task_summary, created_at
          FROM task_handoff_records
          ORDER BY created_at DESC, rowid DESC
          LIMIT ?
        `,
      )
      .all(safeLimit) as MemoryTaskRecord[];
  }

  deleteTaskRecord(id: string): boolean {
    const db = this.requireDb();
    const result = db
      .prepare('DELETE FROM task_handoff_records WHERE id = ?')
      .run(id);
    return result.changes > 0;
  }

  buildMemorySummaryExcerpt(projectPath: string, maxChars = 2400): string {
    const safeMax = Math.max(128, Math.floor(maxChars));
    const doc = this.readSharedMemory(projectPath);
    const records = this.listTaskRecords(projectPath, 5);

    if (!doc.exists && records.length === 0) {
      return '';
    }

    const parts: string[] = [];
    if (doc.exists && doc.content.trim()) {
      parts.push(doc.content.trim());
    }
    if (records.length > 0) {
      const recordLines = records.map((r) => {
        const ts = formatIsoShort(r.created_at);
        return `- [${ts}] [${r.agent_name} · ${r.role}] ${r.task_summary}`;
      });
      parts.push(['### 最近任务流转记录 (SQLite)', ...recordLines].join('\n'));
    }

    const combined = parts.join('\n\n');
    if (combined.length <= safeMax) {
      return combined;
    }

    const suffix = '\n... (已按长度上限截断)';
    return `${combined.slice(0, Math.max(0, safeMax - suffix.length))}${suffix}`;
  }

  close(): void {
    if (!this.db) return;
    try {
      this.db.close();
    } finally {
      this.db = null;
    }
  }

  private requireDb(): Database.Database {
    if (!this.db) {
      throw new Error('MemoryStore 数据库已关闭');
    }
    return this.db;
  }
}

export { SECTION_ORDER };
