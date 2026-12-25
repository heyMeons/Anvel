import {
  ANTIGRAVITY_CLI_MODELS,
  discoverAgyModels,
  findAgyBinary,
  generateWithAntigravityCli,
  probeAgyVersion,
} from './antigravity-cli.mjs';
import {
  CODEX_CLI_MODELS,
  discoverCodexModels,
  findCodexBinary,
  generateWithCodexCli,
  probeCodexVersion,
} from './codex-cli.mjs';

const CATALOG_TTL_MS = 5 * 60 * 1000;
let cachedCatalog = null;
let cachedExpiresAt = 0;
let inflightDiscovery = null;

function buildCatalog(agyModels, codexModels, versions = {}) {
  const agyBin = findAgyBinary();
  const codexBin = findCodexBinary();

  return [
    {
      id: 'antigravity-chat',
      name: 'Antigravity 对话生图',
      description: '侧边栏模式推荐：直接委派给当前对话 Agent 的内置生图能力，零额外进程，可边聊边改。',
      available: true,
      version: 'MCP',
      sourceHint: 'Host MCP Bridge',
      mode: 'chat',
      models: [{ id: 'builtin', label: '内置 Image Generator' }],
      modelCount: 1,
    },
    {
      id: 'antigravity-cli',
      name: 'Antigravity 后台 CLI',
      description: '通过本地 agy CLI 后台异步调用内置生图（全屏与侧边栏均可批量并发）。',
      available: Boolean(agyBin),
      binaryPath: agyBin,
      version: versions.agy || null,
      sourceHint: 'agy models',
      mode: 'cli',
      models: agyModels,
      modelCount: agyModels.length,
    },
    {
      id: 'codex-cli',
      name: 'Codex CLI 生图',
      description: '调用本地 Codex CLI 的 image_generation 工具生图与改图。',
      available: Boolean(codexBin),
      binaryPath: codexBin,
      version: versions.codex || null,
      sourceHint: '~/.codex/models_cache.json',
      mode: 'cli',
      models: codexModels,
      modelCount: codexModels.length,
    },
  ];
}

export async function discoverProviderCatalog({ forceRefresh = false } = {}) {
  const now = Date.now();
  if (!forceRefresh && cachedCatalog && now < cachedExpiresAt) {
    return cachedCatalog;
  }
  if (!forceRefresh && inflightDiscovery) {
    return inflightDiscovery;
  }

  inflightDiscovery = (async () => {
    const [agyModels, codexModels, agyVersion, codexVersion] = await Promise.all([
      discoverAgyModels({ timeoutMs: 10_000 }),
      Promise.resolve(discoverCodexModels()),
      probeAgyVersion(),
      probeCodexVersion(),
    ]);
    cachedCatalog = buildCatalog(agyModels, codexModels, {
      agy: agyVersion,
      codex: codexVersion,
    });
    cachedExpiresAt = Date.now() + CATALOG_TTL_MS;
    return cachedCatalog;
  })();

  try {
    return await inflightDiscovery;
  } finally {
    inflightDiscovery = null;
  }
}

export function getProviderCatalog() {
  if (cachedCatalog) return cachedCatalog;
  return buildCatalog(ANTIGRAVITY_CLI_MODELS, CODEX_CLI_MODELS);
}

export async function runCliProvider(providerId, params) {
  if (providerId === 'antigravity-cli') {
    return generateWithAntigravityCli(params);
  }
  if (providerId === 'codex-cli') {
    return generateWithCodexCli(params);
  }
  throw new Error(`Unsupported CLI provider: ${providerId}`);
}
