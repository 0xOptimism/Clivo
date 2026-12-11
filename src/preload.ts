import { contextBridge, ipcRenderer } from 'electron';
import type { ApiResult } from './shared';
contextBridge.exposeInMainWorld('clivo', {
  async call(operation: string, payload?: unknown) {
    const result = (await ipcRenderer.invoke('clivo:call', operation, payload)) as ApiResult;
    if (!result.ok) throw new Error(result.error);
    return result.data;
  },
  onNavigate(callback: (view: string) => void) {
    const handler = (_event: unknown, view: string) => callback(view);
    ipcRenderer.on('clivo:navigate', handler);
    return () => ipcRenderer.removeListener('clivo:navigate', handler);
  },
  onChange(callback: (event: unknown) => void) {
    const handler = (_event: unknown, event: unknown) => callback(event);
    ipcRenderer.on('clivo:changed', handler);
    return () => ipcRenderer.removeListener('clivo:changed', handler);
  },
});
