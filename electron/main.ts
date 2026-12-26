import { app, BrowserWindow, safeStorage, session, shell } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { AgentRegistry } from './core/agentRegistry';
import { EnvDetector } from './core/envDetector';
import { GitVersionManager } from './core/gitVersionManager';
import { MemoryStore } from './core/memoryStore';
import {
  EncryptedSecretStore,
  type SecretCipher,
} from './core/personAgentAdapter';
import { PersonAgentCoordinator } from './core/personAgentCoordinator';
import { PtyManager } from './core/ptyManager';
import { QuotaMonitor } from './core/quotaMonitor';
import { SessionRouter } from './core/sessionRouter';
import { SwarmOrchestrator } from './core/swarmOrchestrator';
import { WorktreeManager } from './core/worktreeManager';
import { registerIpcHandlers } from './ipc/handlers';

let mainWindow: BrowserWindow | null = null;
let unregisterIpc: (() => void) | null = null;
let sessionRouter: SessionRouter | null = null;
let swarmOrchestrator: SwarmOrchestrator | null = null;
let memoryStore: MemoryStore | null = null;
let quotaMonitor: QuotaMonitor | null = null;
let detachQuota: (() => void) | null = null;
let secretStore: EncryptedSecretStore | null = null;

const electronSafeStorageCipher: SecretCipher = {
  isAvailable: () => safeStorage.isEncryptionAvailable(),
  encrypt: (plainText: string) => safeStorage.encryptString(plainText),
  decrypt: (encrypted: Buffer) => safeStorage.decryptString(encrypted),
};

const envDetector = new EnvDetector();
const gitVersionManager = new GitVersionManager();
const worktreeManager = new WorktreeManager({ gitVersionManager });
const ptyManager = new PtyManager();
ptyManager.setWorktreeManager(worktreeManager);
let coordinator = new PersonAgentCoordinator({ envDetector });

function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function isPathInside(candidate: string, baseDir: string): boolean {
  const normCandidate = path.resolve(candidate).toLowerCase();
  const normBase = path.resolve(baseDir).toLowerCase();
  if (normCandidate === normBase) return true;
  const withSep = normBase.endsWith(path.sep) ? normBase : normBase + path.sep;
  return normCandidate.startsWith(withSep);
}

function resolveDefaultCwd(): string {
  const cwd = process.cwd();
  if (!app.isPackaged) {
    return cwd;
  }
  const guardedDirs = [
    path.dirname(process.execPath),
    process.resourcesPath,
    process.env.WINDIR,
  ].filter((d): d is string => Boolean(d));
  if (guardedDirs.some((dir) => isPathInside(cwd, dir))) {
    try {
      return app.getPath('documents');
    } catch {
      try {
        return app.getPath('home');
      } catch {
        return cwd;
      }
    }
  }
  return cwd;
}

function resolveAppIcon(): string | undefined {
  const candidates = [
    path.resolve(__dirname, '../../../build/icon.ico'),
    path.resolve(__dirname, '../../../build/icon.png'),
    path.resolve(__dirname, '../../../dist/icon.png'),
    path.resolve(__dirname, '../../../public/icon.png'),
  ];
  return candidates.find((p) => fs.existsSync(p));
}

function isAllowedWebBridgeUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'gemini.google.com' ||
      host === 'chatgpt.com' ||
      host === 'chat.openai.com' ||
      host === 'challenges.cloudflare.com' ||
      host === 'oaistatic.com' ||
      host === 'oaiusercontent.com' ||
      host.endsWith('.google.com') ||
      host.endsWith('.gstatic.com') ||
      host.endsWith('.googleusercontent.com') ||
      host.endsWith('.openai.com') ||
      host.endsWith('.oaistatic.com') ||
      host.endsWith('.oaiusercontent.com') ||
      host.endsWith('.auth0.com') ||
      host.endsWith('.chatgpt.com')
    );
  } catch {
    return false;
  }
}

function createWindow(): void {
  const windowIcon = resolveAppIcon();
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    autoHideMenuBar: true,
    backgroundColor: '#F4F6F9',
    title: 'Agent Orchestrator',
    ...(windowIcon ? { icon: windowIcon } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
    },
  });

  // Strict zero-script anti-ban guard for embedded Gemini / ChatGPT web bridge views.
  mainWindow.webContents.on(
    'will-attach-webview',
    (event, webPreferences, params) => {
      if (!isAllowedWebBridgeUrl(params.src || '')) {
        event.preventDefault();
        return;
      }
      delete webPreferences.preload;
      delete (webPreferences as { preloadURL?: string }).preloadURL;
      webPreferences.nodeIntegration = false;
      webPreferences.nodeIntegrationInSubFrames = false;
      webPreferences.contextIsolation = true;
      webPreferences.sandbox = true;
      webPreferences.webSecurity = true;
      params.partition = 'persist:web-bridge';
    },
  );

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  if (process.env.VITE_DEV_SERVER_URL || process.env.NODE_ENV === 'development') {
    const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173';
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(
      path.resolve(__dirname, '../../../dist/index.html'),
    );
  }
}

app.on('web-contents-created', (_event, contents) => {
  if (contents.getType() !== 'webview') return;
  contents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });
  contents.on('will-navigate', (navEvent, navUrl) => {
    if (!isAllowedWebBridgeUrl(navUrl)) {
      navEvent.preventDefault();
      if (isSafeExternalUrl(navUrl)) {
        void shell.openExternal(navUrl);
      }
    }
  });
});

app.whenReady().then(() => {
  // Allow microphone permission strictly for the main app renderer (never for embedded webviews).
  session.defaultSession.setPermissionRequestHandler(
    (webContents, permission, callback) => {
      if (
        permission === 'media' &&
        mainWindow &&
        webContents.id === mainWindow.webContents.id
      ) {
        callback(true);
        return;
      }
      callback(false);
    },
  );

  const registryPath = path.join(
    app.getPath('userData'),
    'agents-registry.json',
  );
  const memoryDbPath = path.join(
    app.getPath('userData'),
    'orchestrator-memory.db',
  );
  memoryStore = new MemoryStore(memoryDbPath);
  const mcpServerScriptPath = path.resolve(__dirname, 'mcp', 'memoryServer.js');
  const secretsPath = path.join(
    app.getPath('userData'),
    'person-agent-secrets.enc.json',
  );
  secretStore = new EncryptedSecretStore(
    secretsPath,
    electronSafeStorageCipher,
  );
  coordinator = new PersonAgentCoordinator({ envDetector, secretStore });
  const agentRegistry = new AgentRegistry(registryPath);
  const auditDbPath = path.join(
    app.getPath('userData'),
    'orchestrator-audit.db',
  );
  quotaMonitor = new QuotaMonitor({
    dbPath: auditDbPath,
    agentRegistry,
    envDetector,
  });
  detachQuota = quotaMonitor.attachToPtyManager(ptyManager);
  const defaultCwd = resolveDefaultCwd();
  const chatSessionPath = path.join(
    app.getPath('userData'),
    'chat-session.json',
  );
  sessionRouter = new SessionRouter({
    envDetector,
    agentRegistry,
    ptyManager,
    coordinator,
    defaultCwd,
    gitVersionManager,
    worktreeManager,
    memoryStore,
    quotaMonitor,
    sessionStorePath: chatSessionPath,
  });
  swarmOrchestrator = new SwarmOrchestrator({
    envDetector,
    agentRegistry,
    ptyManager,
    coordinator,
    defaultCwd,
    gitVersionManager,
    worktreeManager,
    memoryStore,
    quotaMonitor,
  });

  const bridgeImagesDir = path.join(app.getPath('userData'), 'bridge-images');
  unregisterIpc = registerIpcHandlers({
    envDetector,
    agentRegistry,
    ptyManager,
    sessionRouter,
    swarmOrchestrator,
    gitVersionManager,
    worktreeManager,
    memoryStore,
    quotaMonitor,
    secretStore,
    mcpServerScriptPath,
    getMainWindow: () => mainWindow,
    defaultCwd,
    bridgeImagesDir,
  });

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', () => {
  swarmOrchestrator?.dispose();
  swarmOrchestrator = null;
  sessionRouter?.dispose();
  sessionRouter = null;
  ptyManager.killAll();
  detachQuota?.();
  detachQuota = null;
  quotaMonitor?.close();
  quotaMonitor = null;
  memoryStore?.close();
  memoryStore = null;
  unregisterIpc?.();
  unregisterIpc = null;
});

app.on('window-all-closed', () => {
  ptyManager.killAll();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
