import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
  type McpUiHostContext,
} from '@modelcontextprotocol/ext-apps';
import type { BootstrapPayload } from '../types';

declare global {
  interface Window {
    __NODE_CANVAS_DEV__?: {
      httpOrigin: string;
      token: string;
    };
  }
}

export interface HostCapabilitiesInfo {
  isEmbedded: boolean;
  canSendMessage: boolean;
  canUpdateContext: boolean;
  theme: 'light' | 'dark';
}

class McpBridge {
  private app: App | null = null;
  private connected = false;
  private isDevStandalone = false;
  private devConfig: { httpOrigin: string; token: string } | null = null;
  private capabilities: HostCapabilitiesInfo = {
    isEmbedded: false,
    canSendMessage: false,
    canUpdateContext: false,
    theme: 'dark',
  };

  private onBootstrapCallback: ((payload: BootstrapPayload) => void) | null = null;
  private onCapabilityChangeCallback: ((caps: HostCapabilitiesInfo) => void) | null = null;

  onBootstrap(cb: (payload: BootstrapPayload) => void) {
    this.onBootstrapCallback = cb;
  }

  onCapabilityChange(cb: (caps: HostCapabilitiesInfo) => void) {
    this.onCapabilityChangeCallback = cb;
  }

  getCapabilities(): HostCapabilitiesInfo {
    return this.capabilities;
  }

  private applyHostCtx(ctx?: McpUiHostContext | null) {
    if (!ctx) return;
    if (ctx.theme === 'dark' || ctx.theme === 'light') {
      applyDocumentTheme(ctx.theme);
      document.documentElement.setAttribute('data-theme', ctx.theme);
      this.capabilities = { ...this.capabilities, theme: ctx.theme };
      this.onCapabilityChangeCallback?.(this.capabilities);
    }
    if (ctx.styles?.variables) {
      applyHostStyleVariables(ctx.styles.variables);
    }
  }

  async init(): Promise<BootstrapPayload | null> {
    if (window.parent === window && window.__NODE_CANVAS_DEV__) {
      this.isDevStandalone = true;
      this.devConfig = window.__NODE_CANVAS_DEV__;
      const theme: 'light' | 'dark' = 'dark';
      document.documentElement.setAttribute('data-theme', theme);
      this.capabilities = {
        isEmbedded: false,
        canSendMessage: false,
        canUpdateContext: false,
        theme,
      };
      this.onCapabilityChangeCallback?.(this.capabilities);
      const data = await this.devFetch<BootstrapPayload>('bootstrap', {});
      this.onBootstrapCallback?.(data);
      return data;
    }

    const app = new App({ name: 'NodeCanvas', version: '1.0.0' }, {}, { autoResize: false });
    this.app = app;

    let initialResultPayload: BootstrapPayload | null = null;

    // Register all lifecycle handlers BEFORE connect()
    app.ontoolinput = () => {
      // Loading handled by store
    };

    app.ontoolresult = (result) => {
      const payload = result?.structuredContent as BootstrapPayload | undefined;
      if (payload && payload.httpOrigin && payload.canvas) {
        initialResultPayload = payload;
        this.onBootstrapCallback?.(payload);
      }
    };

    app.ontoolcancelled = () => {
      // ignore
    };

    app.onhostcontextchanged = (ctx) => {
      this.applyHostCtx(ctx);
    };

    await app.connect();
    this.connected = true;

    const hostCaps = app.getHostCapabilities();
    const hostCtx = app.getHostContext();
    const theme: 'light' | 'dark' = 'dark';
    document.documentElement.setAttribute('data-theme', theme);
    this.capabilities = {
      isEmbedded: true,
      canSendMessage: Boolean(hostCaps?.message),
      canUpdateContext: Boolean(hostCaps?.updateModelContext),
      theme,
    };
    if (hostCtx?.styles?.variables) {
      applyHostStyleVariables(hostCtx.styles.variables);
    }
    this.onCapabilityChangeCallback?.(this.capabilities);

    if (!initialResultPayload) {
      try {
        const payload = await this.callTool<BootstrapPayload>('app_get_bootstrap', {});
        if (payload && payload.httpOrigin && payload.canvas) {
          this.onBootstrapCallback?.(payload);
          return payload;
        }
      } catch {
        // wait for ontoolresult
      }
    }

    return initialResultPayload;
  }

  private async devFetch<T>(action: string, body: Record<string, unknown>): Promise<T> {
    if (!this.devConfig) throw new Error('Not in standalone dev mode');
    const res = await fetch(
      `${this.devConfig.httpOrigin}/api/dev/${action}?token=${encodeURIComponent(this.devConfig.token)}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Canvas-Token': this.devConfig.token,
        },
        body: JSON.stringify(body),
      }
    );
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(err.error || res.statusText);
    }
    return res.json() as Promise<T>;
  }

  async callTool<T = Record<string, unknown>>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    if (this.isDevStandalone) {
      const map: Record<string, string> = {
        app_get_bootstrap: 'bootstrap',
        app_save_graph: 'canvas/save',
        app_create_canvas: 'canvas/create',
        app_rename_canvas: 'canvas/rename',
        app_delete_canvas: 'canvas/delete',
        app_run_nodes: 'run',
        app_cancel_job: 'cancel',
        app_analyze_image: 'analyze',
        app_chat_get: 'chat/get',
        app_chat_send: 'chat/send',
        app_chat_stop: 'chat/stop',
        app_chat_reset: 'chat/reset',
        app_refresh_providers: 'providers/refresh',
      };
      const devAction = map[name];
      if (!devAction) throw new Error(`Standalone preview does not support tool: ${name}`);
      return this.devFetch<T>(devAction, args);
    }

    if (!this.app || !this.connected) {
      throw new Error('MCP App 尚未连接');
    }
    const res = await this.app.callServerTool({ name, arguments: args });
    if (res.isError) {
      const msg =
        res.content?.find((c) => c.type === 'text')?.text || `Tool ${name} failed`;
      throw new Error(msg);
    }
    return (res.structuredContent || {}) as T;
  }

  async sendChatMessage(text: string): Promise<boolean> {
    if (!this.app || !this.capabilities.canSendMessage) return false;
    await this.app.sendMessage({
      role: 'user',
      content: [{ type: 'text', text }],
    });
    return true;
  }

  async updateContextPill(label: string, text: string): Promise<boolean> {
    if (!this.app || !this.capabilities.canUpdateContext) return false;
    await this.app.updateModelContext({
      content: [
        {
          type: 'text',
          text,
          _meta: {
            'com.google.antigravity/ui': { label },
          },
        } as unknown as { type: 'text'; text: string },
      ],
    });
    return true;
  }

  async clearContextPill(): Promise<void> {
    if (!this.app || !this.capabilities.canUpdateContext) return;
    await this.app.updateModelContext({ content: [] });
  }
}

export const mcpBridge = new McpBridge();
