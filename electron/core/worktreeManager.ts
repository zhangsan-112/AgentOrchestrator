import { randomBytes, randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type {
  DiffFileStatus,
  WorktreeCleanupResult,
  WorktreeDiffFile,
  WorktreeDiffResult,
  WorktreeInfo,
  WorktreeMergeResult,
} from '../../shared/types';
import {
  assertValidCommitRef,
  getFallbackIdentityArgs,
  runGit,
  runGitOrThrow,
  sanitizeGitSlug,
  type GitVersionManager,
} from './gitVersionManager';

const WORKTREES_DIR_NAME = '.worktrees';
const AGENT_BRANCH_PREFIX = 'agent/';
const MAX_UNTRACKED_DIFF_BYTES = 200 * 1024;
const MAX_COMBINED_DIFF_BYTES = 512 * 1024;
const RM_RETRY_ATTEMPTS = 3;
const RM_RETRY_DELAY_MS = 150;

export interface WorktreeManagerOptions {
  gitVersionManager: GitVersionManager;
}

interface ParsedWorktreeEntry {
  worktreePath: string;
  head: string;
  branchName: string;
}

function normalizeFsPath(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isInsideDir(parentDir: string, candidatePath: string): boolean {
  const rel = path.relative(path.resolve(parentDir), path.resolve(candidatePath));
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function cloneWorktreeInfo(info: WorktreeInfo): WorktreeInfo {
  return { ...info };
}

function parseWorktreePorcelain(stdout: string): ParsedWorktreeEntry[] {
  const entries: ParsedWorktreeEntry[] = [];
  const blocks = stdout.split(/\r?\n\r?\n/);

  for (const block of blocks) {
    const lines = block
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;

    let worktreePath = '';
    let head = '';
    let branchName = '';

    for (const line of lines) {
      if (line.startsWith('worktree ')) {
        worktreePath = path.resolve(line.slice('worktree '.length).trim());
      } else if (line.startsWith('HEAD ')) {
        head = line.slice('HEAD '.length).trim();
      } else if (line.startsWith('branch ')) {
        const rawRef = line.slice('branch '.length).trim();
        branchName = rawRef.startsWith('refs/heads/')
          ? rawRef.slice('refs/heads/'.length)
          : rawRef;
      }
    }

    if (worktreePath) {
      entries.push({ worktreePath, head, branchName });
    }
  }

  return entries;
}

function mapGitStatusCode(code: string): DiffFileStatus {
  const upper = code.trim().charAt(0).toUpperCase();
  if (upper === 'A') return 'added';
  if (upper === 'D') return 'deleted';
  if (upper === 'R') return 'renamed';
  return 'modified';
}

function parseNameStatusOutput(
  stdout: string,
): Map<string, DiffFileStatus> {
  const result = new Map<string, DiffFileStatus>();
  for (const rawLine of stdout.split(/\r?\n/)) {
    if (!rawLine.trim()) continue;
    const parts = rawLine.split('\t');
    if (parts.length < 2) continue;
    const status = mapGitStatusCode(parts[0]);
    const filePath = (parts[parts.length - 1] || '').replace(/\\/g, '/').trim();
    if (filePath) {
      result.set(filePath, status);
    }
  }
  return result;
}

function parseNumstatOutput(
  stdout: string,
): Map<string, { additions: number; deletions: number }> {
  const result = new Map<string, { additions: number; deletions: number }>();
  for (const rawLine of stdout.split(/\r?\n/)) {
    if (!rawLine.trim()) continue;
    const parts = rawLine.split('\t');
    if (parts.length < 3) continue;
    const additions = parts[0] === '-' ? 0 : Number.parseInt(parts[0], 10) || 0;
    const deletions = parts[1] === '-' ? 0 : Number.parseInt(parts[1], 10) || 0;
    const filePath = parts.slice(2).join('\t').replace(/\\/g, '/').trim();
    if (filePath) {
      result.set(filePath, { additions, deletions });
    }
  }
  return result;
}

function parsePorcelainStatusPaths(stdout: string): string[] {
  const paths: string[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    if (rawLine.length < 4) continue;
    let filePart = rawLine.slice(3).trim();
    if (!filePart) continue;
    if (filePart.includes(' -> ')) {
      const segments = filePart.split(' -> ');
      filePart = segments[segments.length - 1].trim();
    }
    if (
      filePart.length >= 2 &&
      filePart.startsWith('"') &&
      filePart.endsWith('"')
    ) {
      filePart = filePart.slice(1, -1);
    }
    if (filePart) {
      paths.push(filePart.replace(/\\/g, '/'));
    }
  }
  return paths;
}

function truncateUtf8(
  text: string,
  maxBytes: number,
): { text: string; truncated: boolean } {
  const buf = Buffer.from(text, 'utf8');
  if (buf.length <= maxBytes) {
    return { text, truncated: false };
  }
  return {
    text: buf.subarray(0, maxBytes).toString('utf8'),
    truncated: true,
  };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function removeDirWithRetry(dirPath: string): Promise<void> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= RM_RETRY_ATTEMPTS; attempt++) {
    try {
      await fs.rm(dirPath, { recursive: true, force: true });
      return;
    } catch (error) {
      lastError = error;
      if (attempt < RM_RETRY_ATTEMPTS) {
        await delay(RM_RETRY_DELAY_MS);
      }
    }
  }
  throw lastError;
}

async function ensureWorktreesExcluded(repoRoot: string): Promise<void> {
  const commonRes = await runGit(repoRoot, ['rev-parse', '--git-common-dir']);
  if (commonRes.exitCode !== 0 || !commonRes.stdout.trim()) return;

  const rawCommonDir = commonRes.stdout.trim();
  const commonDir = path.isAbsolute(rawCommonDir)
    ? rawCommonDir
    : path.resolve(repoRoot, rawCommonDir);
  const infoDir = path.join(commonDir, 'info');
  const excludePath = path.join(infoDir, 'exclude');

  await fs.mkdir(infoDir, { recursive: true });
  let existing = '';
  try {
    existing = await fs.readFile(excludePath, 'utf8');
  } catch {
    existing = '';
  }

  const lines = existing.split(/\r?\n/).map((line) => line.trim());
  if (lines.includes(`${WORKTREES_DIR_NAME}/`) || lines.includes(WORKTREES_DIR_NAME)) {
    return;
  }

  const prefix = existing.length === 0 || existing.endsWith('\n') ? '' : '\n';
  await fs.writeFile(
    excludePath,
    `${existing}${prefix}${WORKTREES_DIR_NAME}/\n`,
    'utf8',
  );
}

async function synthesizeUntrackedDiff(
  worktreePath: string,
  relPosixPath: string,
): Promise<{ diffHunk: string; additions: number }> {
  const absPath = path.join(worktreePath, ...relPosixPath.split('/'));
  try {
    const stat = await fs.stat(absPath);
    if (!stat.isFile()) {
      return { diffHunk: '', additions: 0 };
    }
    if (stat.size > MAX_UNTRACKED_DIFF_BYTES) {
      const kb = Math.round(stat.size / 1024);
      return {
        diffHunk: [
          `diff --git a/${relPosixPath} b/${relPosixPath}`,
          'new file mode 100644',
          '--- /dev/null',
          `+++ b/${relPosixPath}`,
          `@@ -0,0 +1,1 @@`,
          `+[大文件 (${kb} KB)，已省略完整文本差异]`,
        ].join('\n'),
        additions: 0,
      };
    }

    const buffer = await fs.readFile(absPath);
    if (buffer.includes(0)) {
      return {
        diffHunk: [
          `diff --git a/${relPosixPath} b/${relPosixPath}`,
          'new file mode 100644',
          '--- /dev/null',
          `+++ b/${relPosixPath}`,
          '@@ -0,0 +1,1 @@',
          '+[二进制文件，已省略文本差异]',
        ].join('\n'),
        additions: 0,
      };
    }

    const content = buffer.toString('utf8');
    if (content.length === 0) {
      return {
        diffHunk: [
          `diff --git a/${relPosixPath} b/${relPosixPath}`,
          'new file mode 100644',
          '--- /dev/null',
          `+++ b/${relPosixPath}`,
        ].join('\n'),
        additions: 0,
      };
    }

    const normalized = content.replace(/\r\n/g, '\n');
    const lines = normalized.endsWith('\n')
      ? normalized.slice(0, -1).split('\n')
      : normalized.split('\n');
    const addedLines = lines.map((line) => `+${line}`);
    const diffHunk = [
      `diff --git a/${relPosixPath} b/${relPosixPath}`,
      'new file mode 100644',
      '--- /dev/null',
      `+++ b/${relPosixPath}`,
      `@@ -0,0 +1,${lines.length} @@`,
      ...addedLines,
    ].join('\n');

    return { diffHunk, additions: lines.length };
  } catch {
    return {
      diffHunk: [
        `diff --git a/${relPosixPath} b/${relPosixPath}`,
        'new file mode 100644',
        '--- /dev/null',
        `+++ b/${relPosixPath}`,
        '@@ -0,0 +1,1 @@',
        '+[无法读取新增文件内容]',
      ].join('\n'),
      additions: 0,
    };
  }
}

export class WorktreeManager {
  private readonly gitVersionManager: GitVersionManager;
  private readonly metadata = new Map<string, WorktreeInfo>();

  constructor(options: WorktreeManagerOptions) {
    this.gitVersionManager = options.gitVersionManager;
  }

  async createWorktree(
    repoPath: string,
    taskId: string,
    agentName: string,
  ): Promise<WorktreeInfo> {
    const status = await this.gitVersionManager.getRepoStatus(repoPath);
    if (!status.isGitRepo || !status.repoRoot) {
      throw new Error(status.error || '当前目录不是有效的 Git 仓库');
    }
    if (!status.hasCommits || !status.headCommit) {
      throw new Error('仓库尚无提交记录，无法创建独立 Worktree');
    }

    const repoRoot = status.repoRoot;
    const baseBranch = status.currentBranch || 'HEAD';
    const baseCommit = status.headCommit;
    const slugTask = sanitizeGitSlug(taskId, 'task');
    const slugAgent = sanitizeGitSlug(agentName, 'agent');
    const baseSlug = `${slugTask}-${slugAgent}`;
    const worktreesRoot = path.join(repoRoot, WORKTREES_DIR_NAME);

    await fs.mkdir(worktreesRoot, { recursive: true });
    await ensureWorktreesExcluded(repoRoot);

    let suffixDir = baseSlug;
    let branchName = `${AGENT_BRANCH_PREFIX}${suffixDir}`;
    let worktreePath = path.join(worktreesRoot, suffixDir);

    for (let attempt = 0; attempt < 5; attempt++) {
      const branchCheck = await runGit(repoRoot, [
        'rev-parse',
        '--verify',
        `refs/heads/${branchName}`,
      ]);
      let dirExists = false;
      try {
        await fs.access(worktreePath);
        dirExists = true;
      } catch {
        dirExists = false;
      }
      if (branchCheck.exitCode !== 0 && !dirExists) break;
      const rand = randomBytes(2).toString('hex');
      suffixDir = `${baseSlug}-${rand}`;
      branchName = `${AGENT_BRANCH_PREFIX}${suffixDir}`;
      worktreePath = path.join(worktreesRoot, suffixDir);
    }

    await runGitOrThrow(
      repoRoot,
      ['worktree', 'add', '-b', branchName, worktreePath, 'HEAD'],
      '创建 Worktree 失败',
    );

    const info: WorktreeInfo = {
      id: randomUUID(),
      repoPath: repoRoot,
      worktreePath: path.resolve(worktreePath),
      branchName,
      baseBranch,
      taskId: taskId.trim() || slugTask,
      agentName: agentName.trim() || slugAgent,
      baseCommit,
      createdAt: new Date().toISOString(),
      changedFileCount: 0,
      status: 'active',
    };

    this.metadata.set(normalizeFsPath(info.worktreePath), info);
    return cloneWorktreeInfo(info);
  }

  async listWorktrees(repoPath: string): Promise<WorktreeInfo[]> {
    const status = await this.gitVersionManager.getRepoStatus(repoPath);
    if (!status.isGitRepo || !status.repoRoot) {
      return [];
    }

    const repoRoot = status.repoRoot;
    const worktreesRoot = path.join(repoRoot, WORKTREES_DIR_NAME);
    const listRes = await runGit(repoRoot, ['worktree', 'list', '--porcelain']);
    if (listRes.exitCode !== 0) {
      return [];
    }

    const entries = parseWorktreePorcelain(listRes.stdout);
    const normalizedRoot = normalizeFsPath(repoRoot);
    const filtered = entries.filter((entry) => {
      if (normalizeFsPath(entry.worktreePath) === normalizedRoot) {
        return false;
      }
      return (
        entry.branchName.startsWith(AGENT_BRANCH_PREFIX) ||
        isInsideDir(worktreesRoot, entry.worktreePath)
      );
    });

    const fallbackBaseBranch = status.currentBranch || 'HEAD';
    const items = await Promise.all(
      filtered.map(async (entry) => {
        const key = normalizeFsPath(entry.worktreePath);
        const existing = this.metadata.get(key);
        const baseBranch = existing?.baseBranch || fallbackBaseBranch;
        const branchName = entry.branchName || existing?.branchName || '';
        const changedFileCount = await this.countChangedFiles(
          entry.worktreePath,
          baseBranch,
        );

        let createdAt = existing?.createdAt;
        if (!createdAt) {
          try {
            const stat = await fs.stat(entry.worktreePath);
            createdAt = stat.birthtime.toISOString();
          } catch {
            createdAt = new Date(0).toISOString();
          }
        }

        const dirName = path.basename(entry.worktreePath);
        const info: WorktreeInfo = {
          id: existing?.id || key,
          repoPath: repoRoot,
          worktreePath: entry.worktreePath,
          branchName,
          baseBranch,
          taskId: existing?.taskId || dirName,
          agentName: existing?.agentName || 'agent',
          baseCommit: existing?.baseCommit || entry.head,
          createdAt,
          changedFileCount,
          status: 'active',
        };
        this.metadata.set(key, info);
        return cloneWorktreeInfo(info);
      }),
    );

    return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getDiff(worktreePath: string): Promise<WorktreeDiffResult> {
    const context = await this.resolveWorktreeContext(worktreePath);
    const { worktreePath: resolvedWt, repoRoot, branchName, baseBranch } =
      context;

    const statusRes = await runGit(resolvedWt, ['status', '--porcelain']);
    const hasUncommittedChanges =
      statusRes.exitCode === 0 && statusRes.stdout.trim().length > 0;

    let commitCountAhead = 0;
    const fileMap = new Map<string, WorktreeDiffFile>();
    const diffSections: string[] = [];

    const hasDistinctBase = Boolean(baseBranch && baseBranch !== 'HEAD');
    if (hasDistinctBase) {
      const safeBase = assertValidCommitRef(baseBranch);
      const countRes = await runGit(resolvedWt, [
        'rev-list',
        '--count',
        `${safeBase}..HEAD`,
      ]);
      if (countRes.exitCode === 0) {
        commitCountAhead = Number.parseInt(countRes.stdout.trim(), 10) || 0;
      }

      if (commitCountAhead > 0) {
        const [nsRes, numRes, diffRes] = await Promise.all([
          runGit(resolvedWt, ['diff', '--name-status', `${safeBase}...HEAD`]),
          runGit(resolvedWt, ['diff', '--numstat', `${safeBase}...HEAD`]),
          runGit(resolvedWt, ['diff', `${safeBase}...HEAD`]),
        ]);

        const statuses =
          nsRes.exitCode === 0 ? parseNameStatusOutput(nsRes.stdout) : new Map();
        const stats =
          numRes.exitCode === 0 ? parseNumstatOutput(numRes.stdout) : new Map();

        for (const [filePath, fileStatus] of statuses) {
          const stat = stats.get(filePath) ?? { additions: 0, deletions: 0 };
          fileMap.set(filePath, {
            path: filePath,
            status: fileStatus,
            additions: stat.additions,
            deletions: stat.deletions,
          });
        }
        if (diffRes.exitCode === 0 && diffRes.stdout.trim()) {
          diffSections.push(diffRes.stdout.trimEnd());
        }
      }
    } else if (repoRoot) {
      const repoStatus = await this.gitVersionManager.getRepoStatus(repoRoot);
      if (repoStatus.headCommit) {
        const countRes = await runGit(resolvedWt, [
          'rev-list',
          '--count',
          `${repoStatus.headCommit}..HEAD`,
        ]);
        if (countRes.exitCode === 0) {
          commitCountAhead = Number.parseInt(countRes.stdout.trim(), 10) || 0;
        }
      }
    }

    const [headNsRes, headNumRes, headDiffRes, untrackedRes] =
      await Promise.all([
        runGit(resolvedWt, ['diff', '--name-status', 'HEAD']),
        runGit(resolvedWt, ['diff', '--numstat', 'HEAD']),
        runGit(resolvedWt, ['diff', 'HEAD']),
        runGit(resolvedWt, ['ls-files', '--others', '--exclude-standard']),
      ]);

    const headStatuses =
      headNsRes.exitCode === 0
        ? parseNameStatusOutput(headNsRes.stdout)
        : new Map<string, DiffFileStatus>();
    const headStats =
      headNumRes.exitCode === 0
        ? parseNumstatOutput(headNumRes.stdout)
        : new Map<string, { additions: number; deletions: number }>();

    for (const [filePath, fileStatus] of headStatuses) {
      const stat = headStats.get(filePath) ?? { additions: 0, deletions: 0 };
      const existing = fileMap.get(filePath);
      if (existing) {
        existing.status =
          existing.status === 'added' && fileStatus === 'modified'
            ? 'added'
            : fileStatus;
        existing.additions = stat.additions || existing.additions;
        existing.deletions = stat.deletions || existing.deletions;
      } else {
        fileMap.set(filePath, {
          path: filePath,
          status: fileStatus,
          additions: stat.additions,
          deletions: stat.deletions,
        });
      }
    }

    if (headDiffRes.exitCode === 0 && headDiffRes.stdout.trim()) {
      diffSections.push(headDiffRes.stdout.trimEnd());
    }

    if (untrackedRes.exitCode === 0 && untrackedRes.stdout.trim()) {
      const untrackedFiles = untrackedRes.stdout
        .split(/\r?\n/)
        .map((f) => f.trim().replace(/\\/g, '/'))
        .filter(Boolean);

      for (const relPath of untrackedFiles) {
        const { diffHunk, additions } = await synthesizeUntrackedDiff(
          resolvedWt,
          relPath,
        );
        fileMap.set(relPath, {
          path: relPath,
          status: 'untracked',
          additions,
          deletions: 0,
        });
        if (diffHunk) {
          diffSections.push(diffHunk);
        }
      }
    }

    const combined = diffSections.join('\n\n');
    const capped = truncateUtf8(combined, MAX_COMBINED_DIFF_BYTES);
    const files = Array.from(fileMap.values()).sort((a, b) =>
      a.path.localeCompare(b.path),
    );

    return {
      worktreePath: resolvedWt,
      branchName,
      baseBranch,
      files,
      diffText: capped.text,
      truncated: capped.truncated,
      hasUncommittedChanges,
      commitCountAhead,
    };
  }

  async mergeWorktree(worktreePath: string): Promise<WorktreeMergeResult> {
    const context = await this.resolveWorktreeContext(worktreePath);
    const { worktreePath: resolvedWt, repoRoot, branchName } = context;

    if (!branchName) {
      throw new Error('无法确定当前 Worktree 对应的分支名称');
    }

    const mainStatus = await this.gitVersionManager.getRepoStatus(repoRoot);
    if (!mainStatus.isGitRepo || !mainStatus.repoRoot) {
      throw new Error(mainStatus.error || '无法定位主仓库');
    }
    const targetBranch = mainStatus.currentBranch || 'HEAD';
    if (targetBranch === 'HEAD') {
      throw new Error('主仓库当前处于游离 HEAD 状态，请先切换到目标分支后再合并');
    }

    // Step 1: Mandatory safety checkpoint before any merge operation.
    const branchSlug = sanitizeGitSlug(
      branchName.replace(/^agent\//, ''),
      'worktree',
    );
    const checkpoint = await this.gitVersionManager.createCheckpoint(
      repoRoot,
      `pre-merge-${branchSlug}`,
    );

    // Step 2: Commit any uncommitted changes inside the worktree first.
    const wtStatus = await runGit(resolvedWt, ['status', '--porcelain']);
    if (wtStatus.exitCode === 0 && wtStatus.stdout.trim().length > 0) {
      await runGitOrThrow(resolvedWt, ['add', '-A'], '暂存 Worktree 改动失败');
      const wtIdArgs = await getFallbackIdentityArgs(resolvedWt);
      await runGitOrThrow(
        resolvedWt,
        [
          ...wtIdArgs,
          'commit',
          '-m',
          `chore(worktree): auto-commit changes on ${branchName}`,
        ],
        '自动提交 Worktree 改动失败',
      );
    }

    // Step 3: Require clean main working tree.
    const mainDirty = await runGit(repoRoot, ['status', '--porcelain']);
    if (mainDirty.exitCode === 0 && mainDirty.stdout.trim().length > 0) {
      throw new Error(
        '主仓库存在未提交改动，请先提交或暂存后再合并 Worktree',
      );
    }

    // Step 4: Ensure branch has commits ahead of HEAD.
    const safeBranch = assertValidCommitRef(branchName);
    const aheadRes = await runGitOrThrow(
      repoRoot,
      ['rev-list', '--count', `HEAD..${safeBranch}`],
      '检查待合并提交数失败',
    );
    const aheadCount = Number.parseInt(aheadRes.trim(), 10) || 0;
    if (aheadCount === 0) {
      return {
        merged: false,
        conflict: false,
        targetBranch,
        checkpoint,
        cleanedUp: false,
        message: '该 Worktree 暂无可合并的代码变更',
      };
    }

    // Step 5: Perform --no-ff merge in main repo.
    const mainIdArgs = await getFallbackIdentityArgs(repoRoot);
    const mergeRes = await runGit(repoRoot, [
      ...mainIdArgs,
      'merge',
      '--no-ff',
      safeBranch,
      '-m',
      `Merge branch '${safeBranch}' into ${targetBranch}`,
    ]);
    if (mergeRes.exitCode !== 0) {
      await runGit(repoRoot, ['merge', '--abort']);
      return {
        merged: false,
        conflict: true,
        targetBranch,
        checkpoint,
        cleanedUp: false,
        message: `合并发生冲突，已自动中止合并并保留 Worktree，快照已保存：${checkpoint.tagName}`,
      };
    }

    // Step 6: Record merged commit and clean up worktree & agent branch.
    const mergedCommit = (
      await runGitOrThrow(repoRoot, ['rev-parse', 'HEAD'], '读取合并提交失败')
    ).trim();
    await this.cleanupWorktree(resolvedWt);

    return {
      merged: true,
      conflict: false,
      targetBranch,
      mergedCommit,
      checkpoint,
      cleanedUp: true,
      message: `已将 ${branchName} 合并到 ${targetBranch}，并已自动清理 Worktree`,
    };
  }

  async cleanupWorktree(worktreePath: string): Promise<WorktreeCleanupResult> {
    const context = await this.resolveWorktreeContext(worktreePath);
    const { worktreePath: resolvedWt, repoRoot, branchName } = context;

    if (normalizeFsPath(resolvedWt) === normalizeFsPath(repoRoot)) {
      throw new Error('安全保护：禁止清理主仓库根目录');
    }

    await runGit(repoRoot, ['worktree', 'remove', '--force', resolvedWt]);

    let stillExists = false;
    try {
      await fs.access(resolvedWt);
      stillExists = true;
    } catch {
      stillExists = false;
    }

    const worktreesRoot = path.join(repoRoot, WORKTREES_DIR_NAME);
    if (stillExists && isInsideDir(worktreesRoot, resolvedWt)) {
      await runGit(repoRoot, ['worktree', 'prune']);
      await removeDirWithRetry(resolvedWt);
    }

    let deletedBranch: string | null = null;
    if (branchName && branchName.startsWith(AGENT_BRANCH_PREFIX)) {
      const safeBranch = assertValidCommitRef(branchName);
      const delRes = await runGit(repoRoot, ['branch', '-D', safeBranch]);
      if (delRes.exitCode === 0) {
        deletedBranch = branchName;
      }
    }

    this.metadata.delete(normalizeFsPath(resolvedWt));

    return {
      removed: true,
      worktreePath: resolvedWt,
      deletedBranch,
    };
  }

  private async countChangedFiles(
    worktreePath: string,
    baseBranch: string,
  ): Promise<number> {
    const changed = new Set<string>();
    const statusRes = await runGit(worktreePath, ['status', '--porcelain']);
    if (statusRes.exitCode === 0 && statusRes.stdout.trim()) {
      for (const p of parsePorcelainStatusPaths(statusRes.stdout)) {
        changed.add(p);
      }
    }

    if (baseBranch && baseBranch !== 'HEAD') {
      try {
        const safeBase = assertValidCommitRef(baseBranch);
        const diffRes = await runGit(worktreePath, [
          'diff',
          '--name-only',
          `${safeBase}...HEAD`,
        ]);
        if (diffRes.exitCode === 0 && diffRes.stdout.trim()) {
          for (const rawLine of diffRes.stdout.split(/\r?\n/)) {
            const p = rawLine.trim().replace(/\\/g, '/');
            if (p) changed.add(p);
          }
        }
      } catch {
        // Ignore invalid baseBranch during listing count.
      }
    }

    return changed.size;
  }

  private async resolveWorktreeContext(worktreePath: string): Promise<{
    worktreePath: string;
    repoRoot: string;
    branchName: string;
    baseBranch: string;
  }> {
    const resolvedWt = path.resolve(worktreePath);
    const key = normalizeFsPath(resolvedWt);
    const existing = this.metadata.get(key);

    if (existing) {
      let branchName = existing.branchName;
      if (!branchName) {
        const brRes = await runGit(resolvedWt, [
          'rev-parse',
          '--abbrev-ref',
          'HEAD',
        ]);
        if (brRes.exitCode === 0) branchName = brRes.stdout.trim();
      }
      return {
        worktreePath: resolvedWt,
        repoRoot: existing.repoPath,
        branchName,
        baseBranch: existing.baseBranch,
      };
    }

    const listRes = await runGit(resolvedWt, ['worktree', 'list', '--porcelain']);
    if (listRes.exitCode !== 0 || !listRes.stdout.trim()) {
      throw new Error(`无法读取 Worktree 信息：${resolvedWt}`);
    }

    const entries = parseWorktreePorcelain(listRes.stdout);
    if (entries.length === 0) {
      throw new Error(`未找到对应的 Git 仓库：${resolvedWt}`);
    }

    const mainEntry = entries[0];
    const currentEntry = entries.find(
      (entry) => normalizeFsPath(entry.worktreePath) === key,
    );

    let branchName = currentEntry?.branchName || '';
    if (!branchName) {
      const brRes = await runGit(resolvedWt, [
        'rev-parse',
        '--abbrev-ref',
        'HEAD',
      ]);
      if (brRes.exitCode === 0 && brRes.stdout.trim() !== 'HEAD') {
        branchName = brRes.stdout.trim();
      }
    }

    const baseBranch = mainEntry.branchName || 'HEAD';
    return {
      worktreePath: resolvedWt,
      repoRoot: mainEntry.worktreePath,
      branchName,
      baseBranch,
    };
  }
}
