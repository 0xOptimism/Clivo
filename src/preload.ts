import { contextBridge, ipcRenderer } from 'electron';
import type { ApiResult } from './shared';
contextBridge.exposeInMainWorld('melie', {
  async call(operation: string, payload?: unknown) {
    const result = (await ipcRenderer.invoke('melie:call', operation, payload)) as ApiResult;
    if (!result.ok) throw new Error(result.error);
    return result.data;
  },
  onNavigate(callback: (view: string) => void) {
    const handler = (_event: unknown, view: string) => callback(view);
    ipcRenderer.on('melie:navigate', handler);
    return () => ipcRenderer.removeListener('melie:navigate', handler);
  },
  onChange(callback: (event: unknown) => void) {
    const handler = (_event: unknown, event: unknown) => callback(event);
    ipcRenderer.on('melie:changed', handler);
    return () => ipcRenderer.removeListener('melie:changed', handler);
  },
});
