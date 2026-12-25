import type { DevRuntimeInfo, ServiceStatus } from '../types';

export interface MeonDesktopBridge {
  platform: string;
  getServiceStatus: () => Promise<ServiceStatus>;
  startService: () => Promise<ServiceStatus>;
  stopService: () => Promise<ServiceStatus>;
  restartService: () => Promise<ServiceStatus>;
  getFullscreen: () => Promise<boolean>;
  toggleFullscreen: () => Promise<boolean>;
  onFullscreenChanged: (callback: (isFullscreen: boolean) => void) => () => void;
  getDevRuntimeInfo: () => Promise<DevRuntimeInfo>;
  setDevSourceDir: (dirPath: string | null) => Promise<DevRuntimeInfo>;
  reloadWindow: () => Promise<DevRuntimeInfo>;
  onLiveReload: (callback: (info: { source: string; path: string }) => void) => () => void;
  onServerChanged: (callback: (info: { file: string }) => void) => () => void;
  pickDirectory: (options?: { title?: string; defaultPath?: string }) => Promise<string | null>;
  pickFile: (options?: { title?: string; defaultPath?: string }) => Promise<string | null>;
  openPathInOs: (targetPath: string) => Promise<string>;
}

declare global {
  interface Window {
    meonDesktop?: MeonDesktopBridge;
    __MEON_CANVAS_BOOT__?: {
      httpOrigin: string;
      token: string;
      workspaceDir: string;
    };
  }
}

class DesktopClient {
  private origin = '';
  private token = '';
  private webRunning = false;

  get isElectron(): boolean {
    return Boolean(window.meonDesktop);
  }

  get platform(): string {
    return window.meonDesktop?.platform || (navigator.userAgent.includes('Win') ? 'win32' : 'darwin');
  }

  get httpOrigin(): string {
    return this.origin;
  }

  get authToken(): string {
    return this.token;
  }

  setConnection(origin: string, token: string) {
    this.origin = origin;
    this.token = token;
  }

  async getServiceStatus(): Promise<ServiceStatus> {
    if (window.meonDesktop) {
      const status = await window.meonDesktop.getServiceStatus();
      if (status.running && status.httpOrigin && status.token) {
        this.setConnection(status.httpOrigin, status.token);
      }
      return status;
    }

    // Standalone web preview / QA mode: honor boot injection but keep Launcher visible until user clicks start
    const boot = window.__MEON_CANVAS_BOOT__;
    if (boot && this.webRunning) {
      this.setConnection(boot.httpOrigin, boot.token);
      return {
        running: true,
        httpOrigin: boot.httpOrigin,
        token: boot.token,
        port: null,
        workspaceDir: boot.workspaceDir,
        serverSource: 'local-source',
      };
    }

    return {
      running: false,
      httpOrigin: null,
      token: null,
      port: null,
      workspaceDir: boot?.workspaceDir || null,
      serverSource: 'bundled',
    };
  }

  async startService(): Promise<ServiceStatus> {
    if (window.meonDesktop) {
      const status = await window.meonDesktop.startService();
      if (status.running && status.httpOrigin && status.token) {
        this.setConnection(status.httpOrigin, status.token);
      }
      return status;
    }

    const boot = window.__MEON_CANVAS_BOOT__;
    if (!boot) {
      throw new Error('未检测到桌面外壳或本地服务启动参数');
    }
    const res = await fetch(`${boot.httpOrigin}/api/health`);
    if (!res.ok) throw new Error('本地服务健康检查失败');
    this.webRunning = true;
    this.setConnection(boot.httpOrigin, boot.token);
    return {
      running: true,
      httpOrigin: boot.httpOrigin,
      token: boot.token,
      port: null,
      workspaceDir: boot.workspaceDir,
      serverSource: 'local-source',
    };
  }

  async stopService(): Promise<ServiceStatus> {
    if (window.meonDesktop) {
      const status = await window.meonDesktop.stopService();
      this.setConnection('', '');
      return status;
    }
    this.webRunning = false;
    this.setConnection('', '');
    return {
      running: false,
      httpOrigin: null,
      token: null,
      port: null,
      workspaceDir: window.__MEON_CANVAS_BOOT__?.workspaceDir || null,
    };
  }

  async restartService(): Promise<ServiceStatus> {
    if (window.meonDesktop) {
      const status = await window.meonDesktop.restartService();
      if (status.running && status.httpOrigin && status.token) {
        this.setConnection(status.httpOrigin, status.token);
      }
      return status;
    }
    return this.startService();
  }

  async getFullscreen(): Promise<boolean> {
    if (window.meonDesktop) return window.meonDesktop.getFullscreen();
    return Boolean(document.fullscreenElement);
  }

  async toggleFullscreen(): Promise<boolean> {
    if (window.meonDesktop) return window.meonDesktop.toggleFullscreen();
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
      return false;
    }
    await document.documentElement.requestFullscreen?.().catch(() => {});
    return Boolean(document.fullscreenElement);
  }

  onFullscreenChanged(cb: (isFullscreen: boolean) => void): () => void {
    if (window.meonDesktop) {
      return window.meonDesktop.onFullscreenChanged(cb);
    }
    const handler = () => cb(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', handler);
    return () => document.removeEventListener('fullscreenchange', handler);
  }

  async getDevRuntimeInfo(): Promise<DevRuntimeInfo | null> {
    if (!window.meonDesktop) return null;
    return window.meonDesktop.getDevRuntimeInfo();
  }

  async setDevSourceDir(dirPath: string | null): Promise<DevRuntimeInfo | null> {
    if (!window.meonDesktop) return null;
    return window.meonDesktop.setDevSourceDir(dirPath);
  }

  async reloadWindow(): Promise<void> {
    if (window.meonDesktop) {
      await window.meonDesktop.reloadWindow();
      return;
    }
    window.location.reload();
  }

  onLiveReload(cb: (info: { source: string; path: string }) => void): () => void {
    return window.meonDesktop?.onLiveReload(cb) || (() => {});
  }

  onServerChanged(cb: (info: { file: string }) => void): () => void {
    return window.meonDesktop?.onServerChanged(cb) || (() => {});
  }

  async pickDirectory(options?: { title?: string; defaultPath?: string }): Promise<string | null> {
    if (!window.meonDesktop) return null;
    return window.meonDesktop.pickDirectory(options);
  }

  async pickFile(options?: { title?: string; defaultPath?: string }): Promise<string | null> {
    if (!window.meonDesktop) return null;
    return window.meonDesktop.pickFile(options);
  }

  async openPathInOs(targetPath: string): Promise<string> {
    if (!window.meonDesktop) return '';
    return window.meonDesktop.openPathInOs(targetPath);
  }

  async request<T>(method: 'GET' | 'POST', pathname: string, body?: Record<string, unknown>): Promise<T> {
    if (!this.origin || !this.token) {
      throw new Error('本地服务尚未启动');
    }
    const url = `${this.origin}${pathname}`;
    const res = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Canvas-Token': this.token,
      },
      body: method === 'POST' ? JSON.stringify(body || {}) : undefined,
    });
    const data = await res.json().catch(() => ({ error: res.statusText }));
    if (!res.ok) {
      throw new Error(data?.error || res.statusText || '请求失败');
    }
    return data as T;
  }

  async uploadImage(file: File, projectId: string): Promise<{
    assetId: string;
    url: string;
    filename: string;
  }> {
    if (!this.origin || !this.token) {
      throw new Error('本地服务尚未启动');
    }
    const url = `${this.origin}/api/assets/upload?token=${encodeURIComponent(this.token)}&projectId=${encodeURIComponent(projectId)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': file.type || 'image/png',
        'X-File-Name': encodeURIComponent(file.name || 'image.png'),
      },
      body: file,
    });
    const data = await res.json().catch(() => ({ error: res.statusText }));
    if (!res.ok) {
      throw new Error(data?.error || res.statusText || '上传失败');
    }
    return data as { assetId: string; url: string; filename: string };
  }
}

export const desktopClient = new DesktopClient();
