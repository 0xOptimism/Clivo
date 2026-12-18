import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  shell,
  dialog,
  nativeTheme,
  safeStorage,
  protocol,
  net,
  Tray,
  nativeImage,
} from 'electron';
import { dirname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdir, writeFile, chmod, unlink, copyFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { z } from 'zod';
import { libraryPath } from './libraryPath';
import { createDatabaseService, type DatabaseService } from './db-client';
import { requester, resolveDestination, inspectSource, deliver } from './notion';
import {
  MAX_BYTES,
  notionConfigSchema,
  HOST_NAME,
  webUrl,
  type NotionConfig,
  type AppState,
  type ChangeEvent,
} from './shared';

declare const MELIE_EXTENSION_ID: string;

protocol.registerSchemesAsPrivileged([
  { scheme: 'melie', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);
app.setName('Melie');
const override = process.env.MELIE_DATA_DIR || process.env.CLIVO_DATA_DIR;
const database = libraryPath(app.getPath('appData'), override);
app.setPath('userData', dirname(database));
const isolated = !!override;
// An already-installed helper can still request a quiet launch with the original flag.
const isBackground = (argv: string[]) =>
  argv.includes('--melie-background') || argv.includes('--clivo-background');
const backgroundLaunch = isBackground(process.argv);
const socketPath = join(
  tmpdir(),
  `clivo-${process.getuid?.() ?? 'user'}${isolated ? '-test' : ''}.sock`,
);
let store: DatabaseService;
let win: BrowserWindow | null = null;
let quitting = false;
let busy = false;
let tray: Tray;
const root = app.getAppPath();
const extensionPath = join(root, 'extension');
const hostFile = join(
  homedir(),
  'Library/Application Support/Google/Chrome/NativeMessagingHosts',
  HOST_NAME + '.json',
);
const changed = (event: ChangeEvent = { domain: 'all' }) =>
  win && !win.isDestroyed() && win.webContents.send('melie:changed', event);
async function secret() {
  const value = await store.get('notionSecret', '');
  if (!value) throw new Error('Connect Notion first.');
  return (await safeStorage.decryptStringAsync(Buffer.from(value, 'base64'))).result;
}
async function state(): Promise<AppState> {
  return {
    ...(await store.metadata()),
    dataPath: app.getPath('userData'),
    bridgeInstalled: existsSync(hostFile),
    version: app.getVersion(),
  };
}
async function workQueue() {
  if (busy) return;
  busy = true;
  try {
    const token = await secret();
    while (await store.get('notionSecret', '')) {
      const job = await store.nextQueued();
      if (!job) break;
      await deliver(store, job.id, requester(token));
      changed({ domain: 'exports' });
    }
  } catch {
    /* Secret unavailable: retain the durable queue until the user reconnects. */
  } finally {
    busy = false;
  }
}
async function call(operation: string, payload: Record<string, unknown> = {}) {
  switch (operation) {
    case 'app.info':
      return state();
    case 'capture.list':
      return store.capturePage(payload ?? {});
    case 'capture.get':
      return store.captureDetail(z.string().uuid().parse(payload?.id));
    case 'capture.related':
      return store.relatedCaptures(z.string().uuid().parse(payload?.id));
    case 'export.list':
      return store.exportPage(payload ?? {});
    case 'capture.create': {
      const result = await store.create(payload);
      changed({ domain: 'library', captureId: result.capture.id });
      return result.capture;
    }
    case 'capture.update': {
      const result = await store.update(payload);
      changed({ domain: 'library', captureId: result.id });
      return result;
    }
    case 'capture.flag': {
      const p = z
        .object({
          id: z.string().uuid(),
          field: z.enum(['starred', 'archived']),
          value: z.boolean(),
        })
        .strict()
        .parse(payload);
      const result = await store.flag(p.id, p.field, p.value);
      changed({ domain: 'library', captureId: p.id });
      return result;
    }
    case 'archive.snapshot':
      return store.archiveSnapshot();
    case 'archive.delete': {
      const count = await store.deleteArchived(payload);
      changed({ domain: 'library' });
      return count;
    }
    case 'collection.create': {
      const id = await store.addCollection(z.string().max(80).parse(payload?.name));
      changed({ domain: 'library' });
      return id;
    }
    case 'open.url': {
      const url = webUrl.parse(payload?.url);
      await shell.openExternal(url);
      return true;
    }
    case 'reveal.data':
      shell.showItemInFolder(database);
      return true;
    case 'reveal.extension':
      shell.showItemInFolder(join(extensionPath, 'manifest.json'));
      return true;
    case 'theme': {
      const theme = z.enum(['system', 'dark', 'light']).parse(payload?.theme);
      await store.set('theme', theme);
      nativeTheme.themeSource = theme;
      changed({ domain: 'settings' });
      return true;
    }
    case 'notion.sources': {
      const token = z.string().trim().min(10).max(1000).parse(payload?.token);
      return resolveDestination(requester(token), z.string().max(2048).parse(payload?.database));
    }
    case 'notion.inspect': {
      const token = z.string().trim().min(10).max(1000).parse(payload?.token);
      return inspectSource(requester(token), z.string().uuid().parse(payload?.dataSourceId));
    }
    case 'notion.save': {
      const token = z.string().trim().min(10).max(1000).parse(payload?.token);
      const config = notionConfigSchema.parse(payload?.config);
      const ids = Object.values(config.mapping).filter(Boolean);
      if (new Set(ids).size !== ids.length)
        throw new Error('Map each field to a different Notion property.');
      const live = await inspectSource(requester(token), config.dataSourceId);
      const required: [keyof typeof config.mapping, string][] = [
        ['title', 'title'],
        ['exportId', 'rich_text'],
        ['url', 'url'],
        ['date', 'date'],
        ['collection', 'rich_text'],
      ];
      for (const [key, type] of required)
        if (
          config.mapping[key] &&
          !live.properties.some((p) => p.id === config.mapping[key] && p.type === type)
        )
          throw new Error('The property mapping is no longer valid. Test the connection again.');
      if (!(await safeStorage.isAsyncEncryptionAvailable()))
        throw new Error('macOS Keychain is unavailable. Your token was not saved.');
      const encrypted = await safeStorage.encryptStringAsync(token);
      await store.set('notionSecret', encrypted.toString('base64'));
      await store.set('notionConfig', config);
      changed({ domain: 'settings' });
      void workQueue();
      return true;
    }
    case 'notion.disconnect': {
      if (busy)
        throw new Error('Wait for the current delivery check to finish before disconnecting.');
      await store.set('notionSecret', '');
      await store.set('notionConfig', null);
      changed({ domain: 'settings' });
      return true;
    }
    case 'export.send': {
      const p = z
        .object({ id: z.string().uuid(), revision: z.number().int().positive() })
        .strict()
        .parse(payload);
      const config = await store.get<NotionConfig | null>('notionConfig', null);
      if (!config || !(await store.get('notionSecret', '')))
        throw new Error('Choose a Notion destination in Connections first.');
      const job = await store.enqueue(p.id, p.revision, config);
      changed({ domain: 'exports', captureId: p.id });
      void workQueue();
      return { id: job.id, state: job.state };
    }
    case 'export.check': {
      const id = z.string().uuid().parse(payload?.id);
      if (busy) throw new Error('A delivery check is already in progress.');
      busy = true;
      try {
        await deliver(store, id, requester(await secret()));
      } finally {
        busy = false;
        changed({ domain: 'exports' });
        void workQueue();
      }
      return { id };
    }
    case 'bridge.install': {
      if (isolated) throw new Error('Bridge installation is disabled in a test library.');
      const helper = join(root, 'native', 'melie-host');
      if (!existsSync(helper))
        throw new Error('Build the native helper before installing the bridge.');
      const dir = join(app.getPath('userData'), 'native');
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const installed = join(dir, 'melie-host');
      await copyFile(helper, installed);
      await chmod(installed, 0o700);
      if (app.isPackaged)
        await writeFile(
          join(dir, 'launch.json'),
          JSON.stringify({ bundlePath: resolve(process.execPath, '../../..') }),
          { mode: 0o600 },
        );
      const manifest = {
        name: HOST_NAME,
        description: 'Melie local capture bridge',
        path: installed,
        type: 'stdio',
        allowed_origins: [`chrome-extension://${MELIE_EXTENSION_ID}/`],
      };
      const dirs = [
        join(homedir(), 'Library/Application Support/Google/Chrome/NativeMessagingHosts'),
        join(
          homedir(),
          'Library/Application Support/BraveSoftware/Brave-Browser/NativeMessagingHosts',
        ),
      ];
      for (const d of dirs) {
        await mkdir(d, { recursive: true });
        await writeFile(join(d, HOST_NAME + '.json'), JSON.stringify(manifest, null, 2), {
          mode: 0o600,
        });
      }
      changed({ domain: 'settings' });
      return true;
    }
    case 'library.backup': {
      const result = await dialog.showSaveDialog(win!, {
        title: 'Back up Melie',
        defaultPath: 'melie-backup.sqlite',
        filters: [{ name: 'SQLite backup', extensions: ['sqlite'] }],
      });
      if (result.canceled || !result.filePath) return false;
      return store.backup(result.filePath);
    }
    case 'library.export': {
      const result = await dialog.showSaveDialog(win!, {
        title: 'Export your library',
        defaultPath: 'melie-library.json',
        filters: [{ name: 'Melie library', extensions: ['json'] }],
      });
      if (result.canceled || !result.filePath) return false;
      return store.exportFile(result.filePath);
    }
    case 'library.restore': {
      const result = await dialog.showOpenDialog(win!, {
        title: 'Restore an exported Melie library into this empty library',
        properties: ['openFile'],
        filters: [{ name: 'Melie library', extensions: ['json'] }],
      });
      if (result.canceled) return false;
      await store.restoreFile(result.filePaths[0]);
      changed({ domain: 'all' });
      return true;
    }
    default:
      throw new Error('Unknown Melie operation.');
  }
}
function createWindow() {
  void app.dock?.show();
  if (win && !win.isDestroyed()) {
    win.show();
    win.focus();
    return;
  }
  win = new BrowserWindow({
    title: 'Melie',
    width: 1380,
    height: 900,
    minWidth: 880,
    minHeight: 620,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#191c29' : '#fffcf5',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 20, y: 27 },
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  const current = win;
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('will-prevent-unload', (event) => {
    const choice = dialog.showMessageBoxSync(current, {
      type: 'question',
      buttons: ['Keep editing', 'Discard changes'],
      defaultId: 0,
      cancelId: 0,
      message: 'You have an unsaved note.',
      detail: 'Save the note before quitting, or discard these edits.',
    });
    if (choice === 1) event.preventDefault();
    else quitting = false;
  });
  win.on('close', (event) => {
    if (!quitting) {
      event.preventDefault();
      current.hide();
    }
  });
  win.on('closed', () => {
    win = null;
  });
  void win.loadURL('melie://app/index.html');
}
async function startSocket() {
  // app.requestSingleInstanceLock guards this user's endpoint before removing a stale socket.
  await unlink(socketPath).catch(() => {});
  const server = createServer((socket) => {
    socket.setTimeout(6000, () => socket.destroy());
    let buffer = Buffer.alloc(0);
    let handled = false;
    socket.on('error', () => {});
    socket.on('data', async (chunk) => {
      if (handled) return;
      buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
      if (buffer.length > MAX_BYTES) {
        handled = true;
        socket.end(JSON.stringify({ ok: false, error: 'Capture is too large.' }) + '\n');
        return;
      }
      const end = buffer.indexOf(10);
      if (end < 0) return;
      handled = true;
      try {
        const p = JSON.parse(buffer.subarray(0, end).toString());
        if (p.version !== 1) throw new Error('Update the Melie extension.');
        let data: unknown;
        let captureId: string | undefined;
        if (p.operation === 'capture') {
          const result = await store.browserCreate(p.payload, p.receiptToken, p.queuedAt);
          captureId = result.capture.id;
          data = result;
        } else if (p.operation === 'annotate') {
          const result = await store.browserAnnotate(p.payload);
          captureId = result.id;
          data = result;
        } else if (p.operation === 'context') data = await store.browserContext(p.payload);
        else if (p.operation === 'collections') data = await store.collections();
        else if (p.operation === 'status')
          data = {
            version: 1,
            ready: true,
            background: !win || !win.isVisible(),
            ...(isolated ? { testPid: process.pid } : {}),
          };
        else if (p.operation === 'open') {
          createWindow();
          app.focus();
          data = { opened: true };
        } else throw new Error('This operation is not available to the browser.');
        socket.end(JSON.stringify({ ok: true, data }) + '\n');
        if (captureId) changed({ domain: 'library', captureId });
      } catch (error) {
        socket.end(
          JSON.stringify({
            ok: false,
            error: error instanceof Error ? error.message : 'Invalid message.',
          }) + '\n',
        );
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, () => resolve());
  });
  await chmod(socketPath, 0o600);
  app.on('will-quit', () => {
    server.close();
    void unlink(socketPath).catch(() => {});
  });
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_event, argv) => {
    if (!isBackground(argv)) createWindow();
  });
  app.on('before-quit', () => {
    quitting = true;
  });
  app
    .whenReady()
    .then(async () => {
      await mkdir(app.getPath('userData'), { recursive: true, mode: 0o700 });
      store = createDatabaseService(database);
      await store.ready;
      nativeTheme.themeSource = await store.get('theme', 'system');
      const renderRoot = resolve(root, 'dist/renderer');
      protocol.handle('melie', (request) => {
        const u = new URL(request.url);
        const relative = decodeURIComponent(u.pathname).replace(/^\//, '') || 'index.html';
        const file = resolve(renderRoot, relative);
        if (u.host !== 'app' || !file.startsWith(renderRoot + sep))
          return new Response('Not found', { status: 404 });
        return net.fetch(pathToFileURL(file).toString());
      });
      ipcMain.handle('melie:call', async (event, operation, payload) => {
        if (
          !win ||
          event.sender !== win.webContents ||
          event.senderFrame !== win.webContents.mainFrame
        )
          return { ok: false, error: 'Access denied.' };
        try {
          if (Buffer.byteLength(JSON.stringify(payload ?? {})) > MAX_BYTES)
            throw new Error('This request is too large.');
          return { ok: true, data: await call(operation, payload) };
        } catch (error) {
          return {
            ok: false,
            error:
              error instanceof z.ZodError
                ? error.issues.map((x) => x.message).join(' ')
                : error instanceof Error
                  ? error.message
                  : 'The operation could not be completed.',
          };
        }
      });
      Menu.setApplicationMenu(
        Menu.buildFromTemplate([
          {
            label: 'Melie',
            submenu: [
              { role: 'about' },
              { type: 'separator' },
              {
                label: 'Settings…',
                accelerator: 'CmdOrCtrl+,',
                click: () => {
                  createWindow();
                  win?.webContents.send('melie:navigate', 'settings');
                },
              },
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { type: 'separator' },
              { role: 'quit' },
            ],
          },
          { role: 'editMenu' },
          { role: 'viewMenu' },
          { role: 'windowMenu' },
        ]),
      );
      const brand = join(__dirname, 'renderer', 'brand');
      const icon = nativeImage.createFromPath(join(brand, 'mark.png'));
      tray = new Tray(icon.resize({ width: 18, height: 18 }));
      if (!app.isPackaged) app.dock?.setIcon(join(brand, 'icon.png'));
      tray.setToolTip('Melie');
      tray.setContextMenu(
        Menu.buildFromTemplate([
          { label: 'Open Melie', click: createWindow },
          { label: 'Quit Melie', click: () => app.quit() },
        ]),
      );
      await startSocket();
      if (backgroundLaunch) app.dock?.hide();
      else createWindow();
      void workQueue();
      app.on('activate', () => {
        if (!backgroundLaunch || win) createWindow();
      });
      let closed = false;
      app.on('will-quit', (event) => {
        if (closed) return;
        event.preventDefault();
        void store.close().finally(() => {
          closed = true;
          app.quit();
        });
      });
    })
    .catch((error) => {
      dialog.showErrorBox('Melie could not start', error.message);
      app.quit();
    });
}
