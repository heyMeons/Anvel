import type { DevRuntimeInfo, ServiceStatus, UpdateState } from '../types';

export interface PrepareCloseReport {
  ok: boolean;
  flushed: boolean;
  saveError?: string | null;
  activeJobs: number;
  activeAnalyses: number;
  chatStreaming: boolean;
  activeBoardName?: string | null;
}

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
  syncWorkspaceDir: (dirPath: string) => Promise<DevRuntimeInfo>;
  saveImage: (
    url: string,
    suggestedName?: string
  ) => Promise<{ saved: boolean; canceled?: boolean; filePath?: string; error?: string }>;
  reloadWindow: () => Promise<DevRuntimeInfo>;
  onLiveReload: (callback: (info: { source: string; path: string }) => void) => () => void;
  onServerChanged: (callback: (info: { file: string }) => void) => () => void;
  onPrepareClose?: (callback: () => Promise<PrepareCloseReport> | PrepareCloseReport) => () => void;
  pickDirectory: (options?: { title?: string; defaultPath?: string }) => Promise<string | null>;
  pickFile: (options?: { title?: string; defaultPath?: string }) => Promise<string | null>;
  openPathInOs: (targetPath: string) => Promise<string>;

  getUpdateState?: () => Promise<UpdateState>;
  checkForUpdates?: (options?: { manual?: boolean }) => Promise<UpdateState>;
  downloadAndInstallUpdate?: (options?: {
    autoRestart?: boolean;
  }) => Promise<{ state: UpdateState; restarted?: boolean; deferred?: boolean; reason?: string }>;
  cancelUpdateDownload?: () => Promise<UpdateState>;
  restartToApplyUpdate?: () => Promise<{ restarted: boolean; canceled?: boolean }>;
  setUpdateSource?: (source: string | null) => Promise<UpdateState>;
  openUpdateReleaseUrl?: (url?: string) => Promise<{ opened: boolean; url?: string }>;
  onUpdateState?: (callback: (state: UpdateState) => void) => () => void;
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

  private formatFetchError(err: unknown): Error {
    const raw = err instanceof Error ? err.message : String(err);
    const isNetwork =
      err instanceof TypeError ||
      /failed to fetch|networkerror|load failed|fetch failed|econnrefused/i.test(raw);
    if (isNetwork) {
      if (!this.isElectron) {
        return new Error(
          '当前为网页预览模式，无法拉起后台进程，请打开 Anvel 桌面端或先运行 npm run server'
        );
      }
      return new Error('无法连接到本地服务，请尝试重启服务');
    }
    return err instanceof Error ? err : new Error(raw);
  }

  private async safeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    try {
      return await fetch(input, init);
    } catch (err) {
      throw this.formatFetchError(err);
    }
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
      throw new Error(
        '当前为网页预览模式，无法拉起后台进程，请打开 Anvel 桌面端或先运行 npm run server'
      );
    }
    const res = await this.safeFetch(`${boot.httpOrigin}/api/health`);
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
      if (!status?.canceled) {
        this.setConnection('', '');
      }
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
      if (!status?.canceled && status.running && status.httpOrigin && status.token) {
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

  async syncWorkspaceDir(dirPath: string): Promise<DevRuntimeInfo | null> {
    if (!window.meonDesktop?.syncWorkspaceDir) return null;
    return window.meonDesktop.syncWorkspaceDir(dirPath);
  }

  async saveImage(
    url: string,
    suggestedName?: string
  ): Promise<{ saved: boolean; canceled?: boolean; filePath?: string; error?: string }> {
    const safeName = (suggestedName || 'anvel.png').trim() || 'anvel.png';
    if (window.meonDesktop?.saveImage) {
      return window.meonDesktop.saveImage(url, safeName);
    }
    try {
      const downloadUrl = new URL(url, window.location.href);
      downloadUrl.searchParams.set('download', '1');
      downloadUrl.searchParams.set('name', safeName);
      const res = await this.safeFetch(downloadUrl.toString());
      if (!res.ok) {
        const data = await res.json().catch(() => ({ error: res.statusText }));
        return { saved: false, error: data?.error || res.statusText || '下载图片失败' };
      }
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objUrl;
      link.download = safeName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 1500);
      return { saved: true };
    } catch (err) {
      return { saved: false, error: this.formatFetchError(err).message };
    }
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

  onPrepareClose(cb: () => Promise<PrepareCloseReport> | PrepareCloseReport): () => void {
    return window.meonDesktop?.onPrepareClose?.(cb) || (() => {});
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

  async getUpdateState(): Promise<UpdateState | null> {
    if (!window.meonDesktop?.getUpdateState) return null;
    return window.meonDesktop.getUpdateState();
  }

  async checkForUpdates(options?: { manual?: boolean }): Promise<UpdateState | null> {
    if (!window.meonDesktop?.checkForUpdates) return null;
    return window.meonDesktop.checkForUpdates(options);
  }

  async downloadAndInstallUpdate(options?: {
    autoRestart?: boolean;
  }): Promise<{ state: UpdateState; restarted?: boolean; deferred?: boolean; reason?: string } | null> {
    if (!window.meonDesktop?.downloadAndInstallUpdate) return null;
    return window.meonDesktop.downloadAndInstallUpdate(options);
  }

  async cancelUpdateDownload(): Promise<UpdateState | null> {
    if (!window.meonDesktop?.cancelUpdateDownload) return null;
    return window.meonDesktop.cancelUpdateDownload();
  }

  async restartToApplyUpdate(): Promise<{ restarted: boolean; canceled?: boolean }> {
    if (!window.meonDesktop?.restartToApplyUpdate) return { restarted: false };
    return window.meonDesktop.restartToApplyUpdate();
  }

  async setUpdateSource(source: string | null): Promise<UpdateState | null> {
    if (!window.meonDesktop?.setUpdateSource) return null;
    return window.meonDesktop.setUpdateSource(source);
  }

  async openUpdateReleaseUrl(url?: string): Promise<void> {
    if (window.meonDesktop?.openUpdateReleaseUrl) {
      await window.meonDesktop.openUpdateReleaseUrl(url);
      return;
    }
    if (url && /^https?:\/\//i.test(url)) {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  }

  async openExternalUrl(url: string): Promise<void> {
    if (!url || !/^https?:\/\//i.test(url)) return;
    await this.openUpdateReleaseUrl(url);
  }

  onUpdateState(cb: (state: UpdateState) => void): () => void {
    return window.meonDesktop?.onUpdateState?.(cb) || (() => {});
  }

  async request<T>(method: 'GET' | 'POST', pathname: string, body?: Record<string, unknown>): Promise<T> {
    if (!this.origin || !this.token) {
      throw new Error('本地服务尚未启动');
    }
    const url = `${this.origin}${pathname}`;
    const res = await this.safeFetch(url, {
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

  async uploadImage(file: File, boardPath: string): Promise<{
    assetId: string;
    file: string;
    url: string;
    filename: string;
    filePath?: string;
    mimeType?: string;
    size?: number;
  }> {
    if (!this.origin || !this.token) {
      throw new Error('本地服务尚未启动');
    }
    const url = `${this.origin}/api/board/upload?board=${encodeURIComponent(boardPath)}&token=${encodeURIComponent(this.token)}`;
    const res = await this.safeFetch(url, {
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
    return data as {
      assetId: string;
      file: string;
      url: string;
      filename: string;
      filePath?: string;
      mimeType?: string;
      size?: number;
    };
  }
}

export const desktopClient = new DesktopClient();
