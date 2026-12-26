import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type {
  GitCheckpoint,
  GitCloneResult,
  GitCommitItem,
  GitHistorySnapshot,
  GitHubCliStatus,
  GitHubRepoItem,
  GitRemoteInfo,
  GitRepoStatus,
  GitRestoreFileResult,
  GitRollbackResult,
  RollbackMode,
} from '../../shared/types';

export interface GitCommandResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

const DEFAULT_GIT_TIMEOUT_MS = 15000;
const MAX_GIT_BUFFER_BYTES = 8 * 1024 * 1024;
const CHECKPOINT_TAG_PREFIX = 'orchestrator/cp-';
const BACKUP_BRANCH_PREFIX = 'backup/before-reset-';
const FIELD_SEPARATOR = '\x1f';
const SAFE_COMMIT_REF_RE = /^[A-Za-z0-9._/-]+$/;
const WINDOWS_DRIVE_RE = /^[A-Za-z]:/;

export async function runGit(
  cwd: string,
  args: string[],
  timeoutMs = DEFAULT_GIT_TIMEOUT_MS,
): Promise<GitCommandResult> {
  return new Promise<GitCommandResult>((resolve) => {
    execFile(
      'git',
      args,
      {
        cwd,
        timeout: timeoutMs,
        windowsHide: true,
        encoding: 'utf8',
        maxBuffer: MAX_GIT_BUFFER_BYTES,
        shell: false,
      },
      (error, stdout, stderr) => {
        const out = typeof stdout === 'string' ? stdout : '';
        const err = typeof stderr === 'string' ? stderr : '';
        if (!error) {
          resolve({ stdout: out, stderr: err, exitCode: 0 });
          return;
        }
        const execError = error as NodeJS.ErrnoException & { code?: number | string };
        const exitCode =
          typeof execError.code === 'number' ? execError.code : -1;
        resolve({
          stdout: out,
          stderr: err || error.message,
          exitCode,
        });
      },
    );
  });
}

export async function runGitOrThrow(
  cwd: string,
  args: string[],
  errorMessagePrefix?: string,
  timeoutMs = DEFAULT_GIT_TIMEOUT_MS,
): Promise<string> {
  const result = await runGit(cwd, args, timeoutMs);
  if (result.exitCode !== 0) {
    const detail =
      result.stderr.trim() || result.stdout.trim() || `exit code ${result.exitCode}`;
    throw new Error(
      errorMessagePrefix ? `${errorMessagePrefix}：${detail}` : detail,
    );
  }
  return result.stdout;
}

export function sanitizeGitSlug(input: string, fallback: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/^-+|-+$/g, '');
  return cleaned || fallback;
}

export function formatGitTimestamp(date: Date = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

export function assertValidCommitRef(ref: string): string {
  const trimmed = ref.trim();
  if (!trimmed) {
    throw new Error('无效的 Git 提交引用：引用不能为空');
  }
  if (trimmed.startsWith('-')) {
    throw new Error(`无效的 Git 提交引用：不允许以 "-" 开头 (${trimmed})`);
  }
  if (
    /\s/.test(trimmed) ||
    trimmed.includes('..') ||
    trimmed.includes('@{') ||
    trimmed.includes('//') ||
    trimmed.startsWith('/') ||
    trimmed.endsWith('/') ||
    trimmed.endsWith('.') ||
    trimmed.endsWith('.lock') ||
    !SAFE_COMMIT_REF_RE.test(trimmed)
  ) {
    throw new Error(`无效的 Git 提交引用：包含非法字符或格式 (${trimmed})`);
  }
  return trimmed;
}

export function normalizeRelativeRepoFile(
  repoRoot: string,
  filePath: string,
): string {
  const trimmed = filePath.trim();
  if (!trimmed) {
    throw new Error('文件路径不能为空');
  }
  if (trimmed.includes('\0')) {
    throw new Error('文件路径包含非法空字节');
  }
  if (
    trimmed.startsWith('/') ||
    trimmed.startsWith('\\') ||
    WINDOWS_DRIVE_RE.test(trimmed) ||
    path.isAbsolute(trimmed)
  ) {
    throw new Error(`仅允许仓库内的相对文件路径：${filePath}`);
  }

  const resolvedRoot = path.resolve(repoRoot);
  const resolvedTarget = path.resolve(resolvedRoot, trimmed);
  const relative = path.relative(resolvedRoot, resolvedTarget);

  if (
    !relative ||
    relative === '.' ||
    relative.startsWith('..') ||
    path.isAbsolute(relative)
  ) {
    throw new Error(`文件路径越界，禁止访问仓库根目录之外的路径：${filePath}`);
  }

  return relative.split(path.sep).join('/');
}

export async function getFallbackIdentityArgs(
  repoRoot: string,
): Promise<string[]> {
  const [nameRes, emailRes] = await Promise.all([
    runGit(repoRoot, ['config', '--get', 'user.name']),
    runGit(repoRoot, ['config', '--get', 'user.email']),
  ]);

  const args: string[] = [];
  if (nameRes.exitCode !== 0 || !nameRes.stdout.trim()) {
    args.push('-c', 'user.name=Agent Orchestrator');
  }
  if (emailRes.exitCode !== 0 || !emailRes.stdout.trim()) {
    args.push('-c', 'user.email=orchestrator@local');
  }
  return args;
}

function parseCheckpointLabel(tagName: string): string {
  const withoutPrefix = tagName.startsWith(CHECKPOINT_TAG_PREFIX)
    ? tagName.slice(CHECKPOINT_TAG_PREFIX.length)
    : tagName;
  const withoutTimestamp = withoutPrefix.replace(/^\d{8}-\d{6}-/, '');
  return withoutTimestamp || withoutPrefix || 'snapshot';
}

export class GitVersionManager {
  async getRepoStatus(repoPath: string): Promise<GitRepoStatus> {
    const trimmed = repoPath?.trim();
    if (!trimmed) {
      return {
        isGitRepo: false,
        repoRoot: null,
        currentBranch: null,
        headCommit: null,
        hasCommits: false,
        isDirty: false,
        error: '仓库路径为空',
      };
    }

    const resolvedInput = path.resolve(trimmed);
    try {
      const stat = await fs.stat(resolvedInput);
      if (!stat.isDirectory()) {
        return {
          isGitRepo: false,
          repoRoot: null,
          currentBranch: null,
          headCommit: null,
          hasCommits: false,
          isDirty: false,
          error: '指定路径不是目录',
        };
      }
    } catch {
      return {
        isGitRepo: false,
        repoRoot: null,
        currentBranch: null,
        headCommit: null,
        hasCommits: false,
        isDirty: false,
        error: '指定目录不存在或无法访问',
      };
    }

    const topRes = await runGit(resolvedInput, ['rev-parse', '--show-toplevel']);
    if (topRes.exitCode !== 0 || !topRes.stdout.trim()) {
      return {
        isGitRepo: false,
        repoRoot: null,
        currentBranch: null,
        headCommit: null,
        hasCommits: false,
        isDirty: false,
        error: topRes.stderr.trim() || '当前目录不是 Git 仓库',
      };
    }

    const repoRoot = path.resolve(topRes.stdout.trim());
    const [headRes, branchRes, statusRes] = await Promise.all([
      runGit(repoRoot, ['rev-parse', '--verify', 'HEAD']),
      runGit(repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD']),
      runGit(repoRoot, ['status', '--porcelain']),
    ]);

    const hasCommits = headRes.exitCode === 0 && Boolean(headRes.stdout.trim());
    const headCommit = hasCommits ? headRes.stdout.trim() : null;

    let currentBranch: string | null =
      branchRes.exitCode === 0 && branchRes.stdout.trim()
        ? branchRes.stdout.trim()
        : null;
    if (!currentBranch && !hasCommits) {
      const symRes = await runGit(repoRoot, ['symbolic-ref', '--short', 'HEAD']);
      if (symRes.exitCode === 0 && symRes.stdout.trim()) {
        currentBranch = symRes.stdout.trim();
      }
    }

    const isDirty =
      statusRes.exitCode === 0 && statusRes.stdout.trim().length > 0;

    return {
      isGitRepo: true,
      repoRoot,
      currentBranch,
      headCommit,
      hasCommits,
      isDirty,
    };
  }

  async createCheckpoint(
    repoPath: string,
    label: string,
  ): Promise<GitCheckpoint> {
    const status = await this.getRepoStatus(repoPath);
    if (!status.isGitRepo || !status.repoRoot) {
      throw new Error(status.error || '当前目录不是有效的 Git 仓库');
    }
    if (!status.hasCommits || !status.headCommit) {
      throw new Error('仓库尚无任何提交记录，无法创建快照标签');
    }

    const repoRoot = status.repoRoot;
    const baseTag = `${CHECKPOINT_TAG_PREFIX}${formatGitTimestamp()}-${sanitizeGitSlug(label, 'snapshot')}`;
    let tagName = baseTag;

    for (let attempt = 0; attempt < 5; attempt++) {
      const checkRes = await runGit(repoRoot, [
        'rev-parse',
        '--verify',
        `refs/tags/${tagName}`,
      ]);
      if (checkRes.exitCode !== 0) break;
      tagName = `${baseTag}-${randomBytes(2).toString('hex')}`;
    }

    await runGitOrThrow(
      repoRoot,
      ['tag', tagName, 'HEAD'],
      '创建快照标签失败',
    );

    const statusRes = await runGit(repoRoot, ['status', '--porcelain']);
    const hadUncommittedChanges =
      statusRes.exitCode === 0 && statusRes.stdout.trim().length > 0;

    return {
      tagName,
      commitHash: status.headCommit,
      shortHash: status.headCommit.slice(0, 7),
      label: label.trim() || 'snapshot',
      createdAt: new Date().toISOString(),
      hadUncommittedChanges,
    };
  }

  async getCommitHistory(
    repoPath: string,
    limit = 30,
  ): Promise<GitHistorySnapshot> {
    const status = await this.getRepoStatus(repoPath);
    if (!status.isGitRepo || !status.repoRoot) {
      throw new Error(status.error || '当前目录不是有效的 Git 仓库');
    }

    const repoRoot = status.repoRoot;
    if (!status.hasCommits || !status.headCommit) {
      return {
        repoRoot,
        currentBranch: status.currentBranch || 'HEAD',
        headCommit: '',
        commits: [],
        checkpoints: [],
        backupBranches: [],
      };
    }

    const safeLimit = Math.max(
      1,
      Math.min(200, Math.floor(Number.isFinite(limit) ? limit : 30)),
    );

    const [logRes, tagRes, backupRes] = await Promise.all([
      runGitOrThrow(
        repoRoot,
        [
          'log',
          '-n',
          String(safeLimit),
          `--format=%H${FIELD_SEPARATOR}%h${FIELD_SEPARATOR}%s${FIELD_SEPARATOR}%an${FIELD_SEPARATOR}%aI${FIELD_SEPARATOR}%D`,
        ],
        '读取提交历史失败',
      ),
      runGit(repoRoot, [
        'for-each-ref',
        `refs/tags/${CHECKPOINT_TAG_PREFIX}*`,
        '--sort=-creatordate',
        `--format=%(refname:short)${FIELD_SEPARATOR}%(*objectname)${FIELD_SEPARATOR}%(objectname)${FIELD_SEPARATOR}%(creatordate:iso-strict)`,
      ]),
      runGit(repoRoot, [
        'for-each-ref',
        `refs/heads/${BACKUP_BRANCH_PREFIX}*`,
        '--sort=-committerdate',
        '--format=%(refname:short)',
      ]),
    ]);

    const checkpoints: GitCheckpoint[] = [];
    const checkpointsByCommit = new Map<string, string[]>();

    if (tagRes.exitCode === 0 && tagRes.stdout.trim()) {
      for (const line of tagRes.stdout.split(/\r?\n/)) {
        if (!line.trim()) continue;
        const [tagName, peeledHash, objectHash, createdAt] =
          line.split(FIELD_SEPARATOR);
        if (!tagName) continue;
        const commitHash = (peeledHash || objectHash || '').trim();
        if (!commitHash) continue;

        checkpoints.push({
          tagName,
          commitHash,
          shortHash: commitHash.slice(0, 7),
          label: parseCheckpointLabel(tagName),
          createdAt: createdAt?.trim() || '',
          hadUncommittedChanges: false,
        });

        const existing = checkpointsByCommit.get(commitHash) ?? [];
        existing.push(tagName);
        checkpointsByCommit.set(commitHash, existing);
      }
    }

    const commits: GitCommitItem[] = [];
    if (logRes.trim()) {
      for (const line of logRes.split(/\r?\n/)) {
        if (!line.trim()) continue;
        const [hash, shortHash, subject, author, date, rawRefs] =
          line.split(FIELD_SEPARATOR);
        if (!hash) continue;

        const refs = rawRefs
          ? rawRefs
              .split(',')
              .map((r) => r.trim())
              .filter(Boolean)
          : [];
        const matchedCheckpoints = checkpointsByCommit.get(hash) ?? [];

        commits.push({
          hash,
          shortHash: shortHash || hash.slice(0, 7),
          subject: subject ?? '',
          author: author ?? '',
          date: date ?? '',
          refs,
          checkpoints: matchedCheckpoints,
          isCheckpoint: matchedCheckpoints.length > 0,
          isHead: hash === status.headCommit,
        });
      }
    }

    const backupBranches =
      backupRes.exitCode === 0 && backupRes.stdout.trim()
        ? backupRes.stdout
            .split(/\r?\n/)
            .map((b) => b.trim())
            .filter(Boolean)
        : [];

    return {
      repoRoot,
      currentBranch: status.currentBranch || 'HEAD',
      headCommit: status.headCommit,
      commits,
      checkpoints,
      backupBranches,
    };
  }

  async getCommitFiles(
    repoPath: string,
    commitHash: string,
  ): Promise<string[]> {
    const status = await this.getRepoStatus(repoPath);
    if (!status.isGitRepo || !status.repoRoot) {
      throw new Error(status.error || '当前目录不是有效的 Git 仓库');
    }

    const safeRef = assertValidCommitRef(commitHash);
    const fullHash = (
      await runGitOrThrow(
        status.repoRoot,
        ['rev-parse', '--verify', `${safeRef}^{commit}`],
        '无法解析目标提交',
      )
    ).trim();

    const filesOutput = await runGitOrThrow(
      status.repoRoot,
      ['diff-tree', '--no-commit-id', '--name-only', '-r', '--root', fullHash],
      '获取提交文件列表失败',
    );

    return filesOutput
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  }

  async rollbackToCommit(
    repoPath: string,
    commitHash: string,
    mode: RollbackMode,
  ): Promise<GitRollbackResult> {
    const status = await this.getRepoStatus(repoPath);
    if (!status.isGitRepo || !status.repoRoot) {
      throw new Error(status.error || '当前目录不是有效的 Git 仓库');
    }
    if (!status.hasCommits || !status.headCommit) {
      throw new Error('仓库尚无提交记录，无法执行回退');
    }

    const repoRoot = status.repoRoot;
    const safeRef = assertValidCommitRef(commitHash);
    const targetFullHash = (
      await runGitOrThrow(
        repoRoot,
        ['rev-parse', '--verify', `${safeRef}^{commit}`],
        '无法解析目标提交',
      )
    ).trim();
    const headHash = status.headCommit;
    const shortHash = targetFullHash.slice(0, 7);

    if (mode === 'revert') {
      const dirtyRes = await runGit(repoRoot, ['status', '--porcelain']);
      if (dirtyRes.exitCode === 0 && dirtyRes.stdout.trim().length > 0) {
        throw new Error(
          '当前工作区存在未提交改动，请先提交或清理后再执行温和回退 (Revert)',
        );
      }

      const idArgs = await getFallbackIdentityArgs(repoRoot);

      if (targetFullHash === headHash) {
        const revRes = await runGit(repoRoot, [
          ...idArgs,
          'revert',
          '--no-edit',
          'HEAD',
        ]);
        if (revRes.exitCode !== 0) {
          await runGit(repoRoot, ['revert', '--abort']);
          throw new Error(
            `温和回退 (Revert) 失败，已自动中止：${revRes.stderr.trim() || revRes.stdout.trim()}`,
          );
        }
      } else {
        const ancestorRes = await runGit(repoRoot, [
          'merge-base',
          '--is-ancestor',
          targetFullHash,
          'HEAD',
        ]);

        if (ancestorRes.exitCode === 0) {
          const revertRangeRes = await runGit(repoRoot, [
            'revert',
            '--no-commit',
            `${targetFullHash}..HEAD`,
          ]);
          if (revertRangeRes.exitCode !== 0) {
            await runGit(repoRoot, ['revert', '--abort']);
            throw new Error(
              `温和回退 (Revert) 发生冲突，已自动中止：${revertRangeRes.stderr.trim() || revertRangeRes.stdout.trim()}`,
            );
          }

          const commitRes = await runGit(repoRoot, [
            ...idArgs,
            'commit',
            '-m',
            `revert: rollback to ${shortHash}`,
          ]);
          if (commitRes.exitCode !== 0) {
            await runGit(repoRoot, ['revert', '--abort']);
            throw new Error(
              `提交 Revert 结果失败，已自动中止：${commitRes.stderr.trim() || commitRes.stdout.trim()}`,
            );
          }
        } else {
          const revRes = await runGit(repoRoot, [
            ...idArgs,
            'revert',
            '--no-edit',
            targetFullHash,
          ]);
          if (revRes.exitCode !== 0) {
            await runGit(repoRoot, ['revert', '--abort']);
            throw new Error(
              `温和回退 (Revert) 发生冲突，已自动中止：${revRes.stderr.trim() || revRes.stdout.trim()}`,
            );
          }
        }
      }

      const newHeadCommit = (
        await runGitOrThrow(repoRoot, ['rev-parse', 'HEAD'], '读取新 HEAD 失败')
      ).trim();

      return {
        mode: 'revert',
        targetCommit: targetFullHash,
        newHeadCommit,
        message: `已通过 Revert 温和回退至 ${shortHash}`,
      };
    }

    if (mode === 'hard') {
      const baseBackup = `${BACKUP_BRANCH_PREFIX}${formatGitTimestamp()}`;
      let backupBranch = baseBackup;
      for (let attempt = 0; attempt < 5; attempt++) {
        const checkRes = await runGit(repoRoot, [
          'rev-parse',
          '--verify',
          `refs/heads/${backupBranch}`,
        ]);
        if (checkRes.exitCode !== 0) break;
        backupBranch = `${baseBackup}-${randomBytes(2).toString('hex')}`;
      }

      await runGitOrThrow(
        repoRoot,
        ['branch', backupBranch, 'HEAD'],
        '创建强制回退安全备份分支失败',
      );

      await runGitOrThrow(
        repoRoot,
        ['rev-parse', '--verify', `refs/heads/${backupBranch}`],
        '安全备份分支校验失败，已终止强制回退',
      );

      await runGitOrThrow(
        repoRoot,
        ['reset', '--hard', targetFullHash],
        '强制回退 (reset --hard) 失败',
      );

      return {
        mode: 'hard',
        targetCommit: targetFullHash,
        newHeadCommit: targetFullHash,
        backupBranch,
        message: `已强制回退至 ${shortHash}，原状态已备份至分支 ${backupBranch}`,
      };
    }

    throw new Error(`不支持的回退模式：${String(mode)}`);
  }

  async restoreSingleFile(
    repoPath: string,
    commitHash: string,
    filePath: string,
  ): Promise<GitRestoreFileResult> {
    const status = await this.getRepoStatus(repoPath);
    if (!status.isGitRepo || !status.repoRoot) {
      throw new Error(status.error || '当前目录不是有效的 Git 仓库');
    }

    const repoRoot = status.repoRoot;
    const safeRef = assertValidCommitRef(commitHash);
    const fullHash = (
      await runGitOrThrow(
        repoRoot,
        ['rev-parse', '--verify', `${safeRef}^{commit}`],
        '无法解析目标提交',
      )
    ).trim();

    const posixPath = normalizeRelativeRepoFile(repoRoot, filePath);

    const existsRes = await runGit(repoRoot, [
      'cat-file',
      '-e',
      `${fullHash}:${posixPath}`,
    ]);
    if (existsRes.exitCode !== 0) {
      throw new Error(
        `提交 ${fullHash.slice(0, 7)} 中不存在文件：${posixPath}`,
      );
    }

    await runGitOrThrow(
      repoRoot,
      ['checkout', fullHash, '--', posixPath],
      `恢复文件 ${posixPath} 失败`,
    );

    return {
      commitHash: fullHash,
      filePath: posixPath,
      restoredAt: new Date().toISOString(),
    };
  }

  async getRemoteInfo(repoPath: string): Promise<GitRemoteInfo> {
    const status = await this.getRepoStatus(repoPath);
    if (!status.isGitRepo || !status.repoRoot) {
      return {
        hasOrigin: false,
        originUrl: null,
        browserUrl: null,
        isGitHub: false,
        branch: '',
      };
    }

    const remoteRes = await runGit(status.repoRoot, [
      'remote',
      'get-url',
      'origin',
    ]);
    const originUrl =
      remoteRes.exitCode === 0 ? remoteRes.stdout.trim() || null : null;
    const browserUrl = originUrl ? toGitHubBrowserUrl(originUrl) : null;

    return {
      hasOrigin: Boolean(originUrl),
      originUrl,
      browserUrl,
      isGitHub: Boolean(browserUrl),
      branch: status.currentBranch || 'main',
    };
  }

  async bindGitHubRemote(
    repoPath: string,
    githubUrl: string,
  ): Promise<GitRemoteInfo> {
    const normalized = normalizeGitHubRepoUrl(githubUrl);
    const resolvedDir = path.resolve(repoPath);
    await fs.mkdir(resolvedDir, { recursive: true });

    const status = await this.getRepoStatus(resolvedDir);
    let repoRoot = status.repoRoot;
    if (!status.isGitRepo || !repoRoot) {
      await runGitOrThrow(resolvedDir, ['init', '-b', 'main'], '初始化 Git 仓库失败');
      repoRoot = resolvedDir;
    }

    const existing = await runGit(repoRoot, ['remote', 'get-url', 'origin']);
    if (existing.exitCode === 0) {
      await runGitOrThrow(
        repoRoot,
        ['remote', 'set-url', 'origin', '--', normalized.cloneUrl],
        '更新 origin 远程地址失败',
      );
    } else {
      await runGitOrThrow(
        repoRoot,
        ['remote', 'add', 'origin', '--', normalized.cloneUrl],
        '绑定 GitHub origin 远程地址失败',
      );
    }

    return this.getRemoteInfo(repoRoot);
  }

  async cloneGitHubRepo(
    githubUrl: string,
    parentDir: string,
  ): Promise<GitCloneResult> {
    const normalized = normalizeGitHubRepoUrl(githubUrl);
    const resolvedParent = path.resolve(parentDir);
    await fs.mkdir(resolvedParent, { recursive: true });

    const targetDir = path.join(resolvedParent, normalized.repoName);
    let targetExists = false;
    try {
      await fs.access(targetDir);
      targetExists = true;
    } catch {
      targetExists = false;
    }

    if (targetExists) {
      const existingStatus = await this.getRepoStatus(targetDir);
      if (existingStatus.isGitRepo) {
        const remote = await this.getRemoteInfo(targetDir);
        if (
          remote.originUrl &&
          toGitHubBrowserUrl(remote.originUrl)?.toLowerCase() ===
            normalized.browserUrl.toLowerCase()
        ) {
          return {
            repoPath: existingStatus.repoRoot || targetDir,
            remoteUrl: remote.originUrl,
            browserUrl: normalized.browserUrl,
            branch: existingStatus.currentBranch || 'main',
            alreadyExisted: true,
          };
        }
      }
      throw new Error(
        `目标目录已存在且不是同一 GitHub 仓库：${targetDir}，请换一个父目录后重试`,
      );
    }

    await new Promise<void>((resolve, reject) => {
      const slug = `${normalized.owner}/${normalized.repoName}`;
      const attemptGitClone = () => {
        execFile(
          'git',
          ['clone', '--', normalized.cloneUrl, targetDir],
          {
            cwd: resolvedParent,
            timeout: 120_000,
            maxBuffer: MAX_GIT_BUFFER_BYTES,
            windowsHide: true,
            encoding: 'utf8',
          },
          (error, _stdout, stderr) => {
            if (error) {
              const detail =
                typeof stderr === 'string' && stderr.trim()
                  ? stderr.trim().slice(0, 300)
                  : error.message;
              reject(new Error(`克隆 GitHub 仓库失败：${detail}`));
              return;
            }
            resolve();
          },
        );
      };

      // Prefer official `gh repo clone` for seamless private repo auth, falling back to `git clone`.
      execFile(
        'gh',
        ['repo', 'clone', slug, targetDir],
        {
          cwd: resolvedParent,
          timeout: 120_000,
          maxBuffer: MAX_GIT_BUFFER_BYTES,
          windowsHide: true,
          encoding: 'utf8',
        },
        (ghErr) => {
          if (!ghErr) {
            resolve();
            return;
          }
          attemptGitClone();
        },
      );
    });

    const clonedStatus = await this.getRepoStatus(targetDir);
    return {
      repoPath: clonedStatus.repoRoot || targetDir,
      remoteUrl: normalized.cloneUrl,
      browserUrl: normalized.browserUrl,
      branch: clonedStatus.currentBranch || 'main',
      alreadyExisted: false,
    };
  }

  async getGitHubCliStatus(): Promise<GitHubCliStatus> {
    return new Promise<GitHubCliStatus>((resolve) => {
      execFile(
        'gh',
        ['auth', 'status'],
        {
          timeout: 10_000,
          windowsHide: true,
          encoding: 'utf8',
        },
        (error, stdout, stderr) => {
          const combined = `${stdout ?? ''}\n${stderr ?? ''}`;
          if (error && (error as NodeJS.ErrnoException).code === 'ENOENT') {
            resolve({
              installed: false,
              loggedIn: false,
              account: null,
              error: '未检测到 GitHub CLI (gh)',
            });
            return;
          }
          const acctMatch = /Logged in to github\.com(?:\s+account|\s+as)\s+([A-Za-z0-9-]+)/i.exec(
            combined,
          );
          const loggedIn = Boolean(acctMatch) || (!error && /github\.com/i.test(combined));
          resolve({
            installed: true,
            loggedIn,
            account: acctMatch ? acctMatch[1] : null,
            error: loggedIn ? undefined : 'GitHub CLI 尚未登录，请在终端执行 gh auth login',
          });
        },
      );
    });
  }

  async listGitHubRepos(limit = 30): Promise<GitHubRepoItem[]> {
    const safeLimit = Math.max(
      1,
      Math.min(100, Math.floor(Number.isFinite(limit) ? limit : 30)),
    );
    return new Promise<GitHubRepoItem[]>((resolve, reject) => {
      execFile(
        'gh',
        [
          'repo',
          'list',
          '--limit',
          String(safeLimit),
          '--json',
          'nameWithOwner,url,description,isPrivate,updatedAt,defaultBranchRef',
        ],
        {
          timeout: 20_000,
          maxBuffer: 2 * 1024 * 1024,
          windowsHide: true,
          encoding: 'utf8',
        },
        (error, stdout, stderr) => {
          if (error) {
            const detail =
              typeof stderr === 'string' && stderr.trim()
                ? stderr.trim().slice(0, 200)
                : error.message;
            reject(new Error(`读取 GitHub 仓库列表失败：${detail}`));
            return;
          }
          try {
            const parsed = JSON.parse(stdout || '[]') as Array<{
              nameWithOwner?: string;
              url?: string;
              description?: string | null;
              isPrivate?: boolean;
              updatedAt?: string;
              defaultBranchRef?: { name?: string } | null;
            }>;
            const items: GitHubRepoItem[] = parsed
              .filter((r) => typeof r.nameWithOwner === 'string' && r.nameWithOwner)
              .map((r) => ({
                nameWithOwner: r.nameWithOwner!,
                url: r.url || `https://github.com/${r.nameWithOwner}`,
                description: r.description ?? '',
                isPrivate: Boolean(r.isPrivate),
                updatedAt: r.updatedAt ?? '',
                defaultBranch: r.defaultBranchRef?.name || 'main',
              }));
            resolve(items);
          } catch (parseErr) {
            reject(
              new Error(
                `解析 GitHub 仓库列表失败：${parseErr instanceof Error ? parseErr.message : String(parseErr)}`,
              ),
            );
          }
        },
      );
    });
  }
}

const GITHUB_SLUG_RE = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/;

function toGitHubBrowserUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const sshMatch = /^git@github\.com:([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/i.exec(
    trimmed,
  );
  if (sshMatch) {
    return `https://github.com/${sshMatch[1]}/${sshMatch[2]}`;
  }

  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === 'https:' &&
      parsed.hostname.toLowerCase() === 'github.com'
    ) {
      const parts = parsed.pathname.replace(/^\/+|\/+$/g, '').split('/');
      if (parts.length >= 2) {
        const owner = parts[0];
        const repo = parts[1].replace(/\.git$/i, '');
        if (owner && repo) {
          return `https://github.com/${owner}/${repo}`;
        }
      }
    }
  } catch {
    return null;
  }

  return null;
}

export function normalizeGitHubRepoUrl(rawInput: string): {
  owner: string;
  repoName: string;
  cloneUrl: string;
  browserUrl: string;
} {
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.startsWith('-')) {
    throw new Error('请输入有效的 GitHub 仓库地址（如 https://github.com/owner/repo 或 owner/repo）');
  }

  const slugMatch = GITHUB_SLUG_RE.exec(trimmed);
  if (slugMatch) {
    const owner = slugMatch[1];
    const repoName = slugMatch[2].replace(/\.git$/i, '');
    return {
      owner,
      repoName,
      cloneUrl: `https://github.com/${owner}/${repoName}.git`,
      browserUrl: `https://github.com/${owner}/${repoName}`,
    };
  }

  const sshMatch = /^git@github\.com:([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/i.exec(
    trimmed,
  );
  if (sshMatch) {
    const owner = sshMatch[1];
    const repoName = sshMatch[2];
    return {
      owner,
      repoName,
      cloneUrl: `git@github.com:${owner}/${repoName}.git`,
      browserUrl: `https://github.com/${owner}/${repoName}`,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('GitHub 仓库地址格式无效，请使用 https://github.com/owner/repo 或 owner/repo');
  }

  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'github.com') {
    throw new Error('仅支持直连官方 HTTPS / SSH 的 GitHub 仓库（github.com）');
  }

  const segments = parsed.pathname.replace(/^\/+|\/+$/g, '').split('/');
  if (segments.length < 2) {
    throw new Error('GitHub 仓库地址缺少 owner/repo 路径');
  }
  const owner = segments[0];
  const repoName = segments[1].replace(/\.git$/i, '');
  if (!GITHUB_SLUG_RE.test(`${owner}/${repoName}`)) {
    throw new Error('GitHub 仓库名称包含非法字符');
  }

  return {
    owner,
    repoName,
    cloneUrl: `https://github.com/${owner}/${repoName}.git`,
    browserUrl: `https://github.com/${owner}/${repoName}`,
  };
}
