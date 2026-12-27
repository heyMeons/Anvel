import {
  ANTIGRAVITY_CLI_MODELS,
  discoverAgyModels,
  findAgyBinary,
  generateWithAntigravityCli,
  probeAgyVersion,
} from './antigravity-cli.mjs';
import {
  CLAUDE_CLI_MODELS,
  discoverClaudeModels,
  findClaudeBinary,
  probeClaudeVersion,
} from './claude-cli.mjs';
import {
  CODEX_CLI_MODELS,
  discoverCodexModels,
  findCodexBinary,
  generateWithCodexCli,
  probeCodexVersion,
} from './codex-cli.mjs';
import {
  DOUBAO_CLI_MODELS,
  findDoubaoBinary,
  generateWithDoubaoCli,
  probeDoubaoVersion,
} from './doubao-cli.mjs';
import {
  GEMINI_CLI_MODELS,
  discoverGeminiModels,
  findGeminiBinary,
  probeGeminiVersion,
} from './gemini-cli.mjs';
import { PROVIDER_SETUP_META, probeProviderAuth } from './setup-manager.mjs';

const CATALOG_TTL_MS = 3 * 60 * 1000;
let cachedScan = null;
let cachedExpiresAt = 0;
let inflightScan = null;

export const PROVIDER_SPECS = [
  {
    id: 'antigravity-cli',
    name: 'Antigravity CLI',
    shortName: 'AGY',
    command: 'agy',
    description: '调用本机 agy CLI 执行生图、画面分析与画布对话协作。',
    sourceHint: 'agy models',
    capabilities: {
      imageGen: true,
      analysis: true,
      chat: true,
      supportedResolutions: ['1K'],
      resolutionNote: '当前 AGY CLI 内置生图工具原生上限为 1K（约 1024–1344px），已隐藏不支持的 2K/4K',
    },
    findBinary: findAgyBinary,
    probeVersion: probeAgyVersion,
    defaultModels: () => ANTIGRAVITY_CLI_MODELS,
  },
  {
    id: 'codex-cli',
    name: 'Codex CLI',
    shortName: 'Codex',
    command: 'codex',
    description: '调用本机 Codex CLI 执行图像生成、画面分析与画布协作。',
    sourceHint: '~/.codex/models_cache.json',
    capabilities: {
      imageGen: true,
      analysis: true,
      chat: true,
      supportedResolutions: ['1K'],
      resolutionNote: '当前 Codex CLI 订阅通道原生自动归档在 1K–1.5K，已隐藏不支持的 2K/4K',
    },
    findBinary: findCodexBinary,
    probeVersion: probeCodexVersion,
    defaultModels: () => discoverCodexModels(),
  },
  {
    id: 'doubao-cli',
    name: '豆包 CLI',
    shortName: '豆包',
    command: 'doubao',
    description: '免 API Key 调用本机豆包 CLI 内置 Seedream 生图（支持文生图、多图融合改图与透明背景）。',
    sourceHint: 'Seedream 内置引擎',
    capabilities: {
      imageGen: true,
      analysis: false,
      chat: false,
      supportedResolutions: ['1K'],
      resolutionNote: '当前豆包 CLI 内置 Seedream 原生上限约 1.5K（总像素 2.36M，1:1 为 1536×1536、16:9 为 2048×1152），2K/4K 走本地超分',
    },
    findBinary: findDoubaoBinary,
    probeVersion: probeDoubaoVersion,
    defaultModels: () => DOUBAO_CLI_MODELS,
  },
  {
    id: 'claude-cli',
    name: 'Claude Code',
    shortName: 'Claude',
    command: 'claude',
    description: '接入本机 Claude Code CLI 用于画布智能编排、提示词优化与多模态分析。',
    sourceHint: 'claude settings',
    capabilities: { imageGen: false, analysis: true, chat: true, supportedResolutions: [] },
    findBinary: findClaudeBinary,
    probeVersion: probeClaudeVersion,
    defaultModels: () => discoverClaudeModels(),
  },
  {
    id: 'gemini-cli',
    name: 'Gemini CLI',
    shortName: 'Gemini',
    command: 'gemini',
    description: '接入本机 Gemini CLI 用于提示词润色、画布对话协作与辅助分析。',
    sourceHint: 'gemini settings',
    capabilities: { imageGen: false, analysis: true, chat: true, supportedResolutions: [] },
    findBinary: findGeminiBinary,
    probeVersion: probeGeminiVersion,
    defaultModels: () => discoverGeminiModels(),
  },
];

function readIntegrations(configStore) {
  if (!configStore) return {};
  try {
    return configStore.getConfig().cliIntegrations || {};
  } catch {
    return {};
  }
}

function customPathSignature(integrations) {
  return PROVIDER_SPECS.map((s) => `${s.id}:${integrations[s.id]?.customPath || ''}`).join('|');
}

function mergeCatalogWithIntegrations(scan, configStore) {
  const integrations = readIntegrations(configStore);
  return PROVIDER_SPECS.map((spec) => {
    const entry = integrations[spec.id] || { enabled: false, customPath: null, connectedAt: null };
    const scanned = scan?.[spec.id] || {};
    const binaryPath = scanned.binaryPath ?? spec.findBinary(entry.customPath);
    const installed = Boolean(binaryPath);
    const connected = Boolean(entry.enabled && installed);
    const models = Array.isArray(scanned.models) && scanned.models.length > 0
      ? scanned.models
      : spec.defaultModels();
    const setupMeta = PROVIDER_SETUP_META[spec.id] || {
      canAutoInstall: false,
      loginMode: 'terminal',
      installSummary: null,
      loginSummary: null,
      docsUrl: null,
    };

    return {
      id: spec.id,
      name: spec.name,
      shortName: spec.shortName,
      command: spec.command,
      description: spec.description,
      sourceHint: spec.sourceHint,
      capabilities: { ...spec.capabilities },
      installed,
      connected,
      available: connected,
      authenticated: scanned.authenticated ?? null,
      authMessage: scanned.authMessage ?? null,
      setup: { ...setupMeta },
      binaryPath: binaryPath || null,
      customPath: entry.customPath || null,
      connectedAt: entry.connectedAt || null,
      version: scanned.version || null,
      models,
      modelCount: models.length,
    };
  });
}

export async function discoverProviderCatalog({ forceRefresh = false, configStore = null } = {}) {
  const integrations = readIntegrations(configStore);
  const sig = customPathSignature(integrations);
  const now = Date.now();

  if (!forceRefresh && cachedScan && cachedScan.__sig === sig && now < cachedExpiresAt) {
    return mergeCatalogWithIntegrations(cachedScan, configStore);
  }
  if (!forceRefresh && inflightScan) {
    const scan = await inflightScan;
    return mergeCatalogWithIntegrations(scan, configStore);
  }

  inflightScan = (async () => {
    const agyCustom = integrations['antigravity-cli']?.customPath || null;
    const codexCustom = integrations['codex-cli']?.customPath || null;
    const doubaoCustom = integrations['doubao-cli']?.customPath || null;
    const claudeCustom = integrations['claude-cli']?.customPath || null;
    const geminiCustom = integrations['gemini-cli']?.customPath || null;

    const agyBin = findAgyBinary(agyCustom);
    const codexBin = findCodexBinary(codexCustom);
    const doubaoBin = findDoubaoBinary(doubaoCustom);
    const claudeBin = findClaudeBinary(claudeCustom);
    const geminiBin = findGeminiBinary(geminiCustom);

    const [
      agyModels,
      agyVer,
      codexVer,
      doubaoVer,
      claudeVer,
      geminiVer,
      agyAuth,
      codexAuth,
      doubaoAuth,
      claudeAuth,
      geminiAuth,
    ] = await Promise.all([
      agyBin ? discoverAgyModels({ timeoutMs: 10_000, binaryPath: agyBin }) : Promise.resolve(ANTIGRAVITY_CLI_MODELS),
      agyBin ? probeAgyVersion(agyBin) : Promise.resolve(null),
      codexBin ? probeCodexVersion(codexBin) : Promise.resolve(null),
      doubaoBin ? probeDoubaoVersion(doubaoBin) : Promise.resolve(null),
      claudeBin ? probeClaudeVersion(claudeBin) : Promise.resolve(null),
      geminiBin ? probeGeminiVersion(geminiBin) : Promise.resolve(null),
      agyBin ? probeProviderAuth('antigravity-cli', agyBin) : Promise.resolve({ authenticated: false, message: null }),
      codexBin ? probeProviderAuth('codex-cli', codexBin) : Promise.resolve({ authenticated: false, message: null }),
      doubaoBin ? probeProviderAuth('doubao-cli', doubaoBin) : Promise.resolve({ authenticated: false, message: null }),
      claudeBin ? probeProviderAuth('claude-cli', claudeBin) : Promise.resolve({ authenticated: false, message: null }),
      geminiBin ? probeProviderAuth('gemini-cli', geminiBin) : Promise.resolve({ authenticated: false, message: null }),
    ]);

    const scan = {
      __sig: sig,
      'antigravity-cli': {
        binaryPath: agyBin,
        version: agyVer,
        models: agyModels,
        authenticated: agyAuth.authenticated,
        authMessage: agyAuth.message,
      },
      'codex-cli': {
        binaryPath: codexBin,
        version: codexVer,
        models: discoverCodexModels(),
        authenticated: codexAuth.authenticated,
        authMessage: codexAuth.message,
      },
      'doubao-cli': {
        binaryPath: doubaoBin,
        version: doubaoVer,
        models: DOUBAO_CLI_MODELS,
        authenticated: doubaoAuth.authenticated,
        authMessage: doubaoAuth.message,
      },
      'claude-cli': {
        binaryPath: claudeBin,
        version: claudeVer,
        models: discoverClaudeModels(),
        authenticated: claudeAuth.authenticated,
        authMessage: claudeAuth.message,
      },
      'gemini-cli': {
        binaryPath: geminiBin,
        version: geminiVer,
        models: discoverGeminiModels(),
        authenticated: geminiAuth.authenticated,
        authMessage: geminiAuth.message,
      },
    };

    cachedScan = scan;
    cachedExpiresAt = Date.now() + CATALOG_TTL_MS;
    return scan;
  })();

  try {
    const scan = await inflightScan;
    return mergeCatalogWithIntegrations(scan, configStore);
  } finally {
    inflightScan = null;
  }
}

export function getProviderCatalog(configStore = null) {
  return mergeCatalogWithIntegrations(cachedScan, configStore);
}

export async function testProviderConnection(providerId, { customPath = undefined, configStore = null } = {}) {
  const spec = PROVIDER_SPECS.find((s) => s.id === providerId);
  if (!spec) throw new Error(`未知 CLI 提供方: ${providerId}`);

  const integration = configStore?.getCliIntegration(providerId);
  const effectiveCustomPath = customPath !== undefined ? customPath : integration?.customPath || null;
  const startedAt = Date.now();
  const binaryPath = spec.findBinary(effectiveCustomPath);
  if (!binaryPath) {
    return {
      ok: false,
      providerId,
      binaryPath: null,
      version: null,
      latencyMs: Date.now() - startedAt,
      message: `未检测到 ${spec.command} 可执行文件，请先安装或手动指定路径`,
    };
  }

  const [version, auth] = await Promise.all([
    spec.probeVersion(binaryPath),
    probeProviderAuth(providerId, binaryPath),
  ]);
  const latencyMs = Date.now() - startedAt;

  // Update cached scan entry for instant UI feedback
  if (cachedScan) {
    cachedScan[providerId] = {
      ...(cachedScan[providerId] || {}),
      binaryPath,
      version,
      authenticated: auth.authenticated,
      authMessage: auth.message,
    };
  }

  if (auth.authenticated === false) {
    return {
      ok: true,
      authenticated: false,
      providerId,
      binaryPath,
      version,
      latencyMs,
      message: `${version ? `v${version} · ` : ''}${auth.message || '尚未登录，请先完成登录'}`,
    };
  }

  return {
    ok: true,
    authenticated: auth.authenticated,
    providerId,
    binaryPath,
    version,
    latencyMs,
    message: version ? `连接正常 · v${version}（${latencyMs} ms）` : `可执行文件可用（${latencyMs} ms）`,
  };
}

/**
 * Pick the best connected provider for a capability (`imageGen` | `analysis` | `chat`).
 */
export function pickConnectedProvider(catalog, capability, preferredId = null) {
  const list = Array.isArray(catalog) ? catalog : [];
  const matches = (p) => Boolean(p?.connected && p?.installed && p?.capabilities?.[capability]);

  if (preferredId) {
    const exact = list.find((p) => p.id === preferredId && matches(p));
    if (exact) return exact;
  }
  return list.find(matches) || null;
}

const ROLE_MODEL_PRIORITY = {
  chat: [
    /neon-high/i,
    /neon-xhigh/i,
    /carbon-high/i,
    /opus.*high/i,
    /opus/i,
    /gpt-6\.3-astra/i,
    /gpt-6\.2-astra/i,
    /astra/i,
    /2\.5-pro/i,
    /sonnet.*high/i,
    /carbon-medium/i,
  ],
  analysis: [
    /hydrogen-low/i,
    /hydrogen-medium/i,
    /carbon-low/i,
    /helium-low/i,
    /sonnet.*low/i,
    /gpt-6\.1-terra/i,
    /gpt-6\.2-sol/i,
    /gpt-6-luna/i,
    /luna/i,
    /haiku/i,
    /flash/i,
    /\blow\b|-low$/i,
  ],
  imageGen: [
    /seedream_5\.5/i,
    /seedream_5\.0_pro/i,
    /hydrogen-low/i,
    /hydrogen-medium/i,
    /carbon-medium/i,
    /gpt-6\.1-terra/i,
    /gpt-6\.2-sol/i,
    /gpt-6-luna/i,
    /gpt-6\.3-astra/i,
    /sol/i,
    /medium/i,
  ],
};

/**
 * Pick a sensible default model id for a role (`chat` | `analysis` | `imageGen`).
 */
export function pickRecommendedModel(provider, role = 'chat') {
  const models = Array.isArray(provider?.models) ? provider.models : [];
  if (models.length === 0) return '';
  const patterns = ROLE_MODEL_PRIORITY[role] || ROLE_MODEL_PRIORITY.chat;
  for (const pattern of patterns) {
    const matched = models.find((m) => pattern.test(String(m?.id || '')));
    if (matched?.id) return matched.id;
  }
  return models[0]?.id || '';
}

/**
 * Resolve both connected provider and effective model id for a scenario role.
 */
export function resolveRoleModel(catalog, role, { preferredProvider = null, preferredModel = null } = {}) {
  const picked = pickConnectedProvider(catalog, role, preferredProvider || null);
  if (!picked) return { provider: null, model: '' };
  const models = Array.isArray(picked.models) ? picked.models : [];
  const canUsePreferredModel =
    picked.id === preferredProvider &&
    preferredModel &&
    (models.length === 0 || models.some((m) => m.id === preferredModel));
  return {
    provider: picked,
    model: canUsePreferredModel ? preferredModel : pickRecommendedModel(picked, role),
  };
}

export async function runCliProvider(providerId, params) {
  if (providerId === 'antigravity-cli') {
    return generateWithAntigravityCli(params);
  }
  if (providerId === 'codex-cli') {
    return generateWithCodexCli(params);
  }
  if (providerId === 'doubao-cli') {
    return generateWithDoubaoCli(params);
  }
  throw new Error(`该 CLI 暂不支持图像生成: ${providerId}`);
}
