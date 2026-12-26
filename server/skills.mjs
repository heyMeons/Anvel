import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const IS_WIN = process.platform === 'win32';

const BUILTIN_SKILL_IDS = new Set([
  'gpt-demaze-local',
  'banana-color-fix',
  'gpt-clean-redraw',
]);

function isDirectorySafe(dirPath) {
  if (!dirPath || typeof dirPath !== 'string') return false;
  try {
    return fs.existsSync(dirPath) && fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function isFileSafe(filePath) {
  if (!filePath || typeof filePath !== 'string') return false;
  try {
    return fs.existsSync(filePath) && fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

/**
 * Candidate directories where local Agent Skills (SKILL.md) may be installed.
 */
export function resolveSkillSearchDirs(workspaceDir = '') {
  const candidates = [];
  const envDir = process.env.MEON_SKILLS_DIR?.trim();
  if (envDir) {
    for (const part of envDir.split(path.delimiter)) {
      if (part.trim()) candidates.push(path.resolve(part.trim()));
    }
  }
  if (workspaceDir) {
    candidates.push(path.join(path.resolve(workspaceDir), 'skills'));
  }
  // Sibling skills/ folder (e.g. redskill default workspace root)
  candidates.push(path.resolve(PROJECT_ROOT, '..', 'skills'));
  candidates.push(path.join(PROJECT_ROOT, 'skills'));
  const home = os.homedir();
  candidates.push(
    path.join(home, '.gemini', 'config', 'skills'),
    path.join(home, '.codex', 'skills'),
    path.join(home, '.claude', 'skills')
  );

  const seen = new Set();
  const existing = [];
  for (const dir of candidates) {
    const norm = IS_WIN ? dir.toLowerCase() : dir;
    if (seen.has(norm)) continue;
    seen.add(norm);
    if (isDirectorySafe(dir)) {
      existing.push(dir);
    }
  }
  return existing;
}

/**
 * Parse lightweight YAML frontmatter from a SKILL.md file.
 */
export function parseSkillFrontmatter(markdown) {
  const raw = String(markdown || '');
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) {
    return { meta: {}, body: raw.trim() };
  }
  const meta = {};
  const lines = match[1].split(/\r?\n/);
  for (const line of lines) {
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1].trim();
    let val = kv[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    meta[key] = val;
  }
  return { meta, body: match[2].trim() };
}

/**
 * Locate the installed `repair-ai-image-quality` / `ebzzhu6666` pixel-repair toolkit on disk.
 */
export function findRepairToolkitDir(searchDirs) {
  for (const root of searchDirs) {
    let entries = [];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const skillDir = path.join(root, entry.name);
      const demazePy = path.join(skillDir, 'scripts', 'gpt_demaze.py');
      const colorPy = path.join(skillDir, 'scripts', 'color_match.py');
      const runner = path.join(skillDir, 'scripts', IS_WIN ? 'run.ps1' : 'run.sh');
      if (isFileSafe(demazePy) && isFileSafe(colorPy) && isFileSafe(runner)) {
        return skillDir;
      }
    }
  }
  return null;
}

function buildBuiltinCatalog(repairToolkitDir) {
  const repairInstalled = Boolean(repairToolkitDir);
  return [
    {
      id: 'gpt-demaze-local',
      name: 'GPT 迷宫纹去噪',
      shortName: 'GPT 去噪',
      description:
        '像素级去除 ChatGPT / GPT Image 特有的 4–10px 迷宫纹、蚯蚓纹噪点与 2×2 网格，仅作用于亮度通道，完整保留五官、文字、轮廓与原色。',
      category: 'repair',
      mode: 'local-script',
      source: 'builtin',
      installed: repairInstalled,
      installHint: 'redskill install ebzzhu6666',
      skillDir: repairToolkitDir,
      tags: ['GPT 噪点', '像素级零漂移', '支持前后对比'],
      paramsSchema: [
        {
          key: 'strength',
          label: '去噪强度',
          type: 'range',
          default: 60,
          min: 20,
          max: 100,
          step: 5,
        },
        {
          key: 'force',
          label: '强制处理',
          type: 'toggle',
          default: true,
        },
      ],
    },
    {
      id: 'gpt-clean-redraw',
      name: 'GPT 去噪洗图',
      shortName: '指令洗图',
      description:
        '零本地环境依赖的指令级洗图 Skill：按 3 档细节保留策略清理 GPT 闪光噪点、微碎颗粒与过锐化边缘，默认优先跨模型清洗避免同款噪点复发。',
      category: 'enhance',
      mode: 'prompt',
      source: 'builtin',
      installed: true,
      installHint: null,
      skillDir: null,
      tags: ['零依赖内置', '跨模型洗图', '支持前后对比'],
      paramsSchema: [
        {
          key: 'detailLevel',
          label: '细节保留',
          type: 'select',
          default: '2',
          options: [
            { value: '1', label: '极简干净' },
            { value: '2', label: '均衡去噪' },
            { value: '3', label: '保留质感' },
          ],
        },
        {
          key: 'preferCrossModel',
          label: '优先跨模型',
          type: 'toggle',
          default: true,
        },
      ],
    },
    {
      id: 'banana-color-fix',
      name: 'Banana 偏粉校色',
      shortName: '偏粉校色',
      description:
        '像素级修复 Nano Banana / Gemini 多轮改图累积的偏粉、偏洋红与色温漂移：自动对齐底图未改区域并还原自然中性色调，保留有意改色。',
      category: 'repair',
      mode: 'local-script',
      source: 'builtin',
      installed: repairInstalled,
      installHint: 'redskill install ebzzhu6666',
      skillDir: repairToolkitDir,
      tags: ['Banana 偏色', '需底图对照', '支持前后对比'],
      paramsSchema: [
        {
          key: 'colorStrength',
          label: '校色力度',
          type: 'range',
          default: 100,
          min: 30,
          max: 100,
          step: 10,
        },
        {
          key: 'forceColor',
          label: '强力校色',
          type: 'toggle',
          default: false,
        },
      ],
    },
  ];
}

function scanLocalMarkdownSkills(searchDirs, repairToolkitDir) {
  const items = [];
  const seenIds = new Set(BUILTIN_SKILL_IDS);
  const repairNorm = repairToolkitDir
    ? IS_WIN
      ? repairToolkitDir.toLowerCase()
      : repairToolkitDir
    : '';

  for (const root of searchDirs) {
    let entries = [];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const skillDir = path.join(root, entry.name);
      const normDir = IS_WIN ? skillDir.toLowerCase() : skillDir;
      if (repairNorm && normDir === repairNorm) continue;

      const skillMd = path.join(skillDir, 'SKILL.md');
      if (!isFileSafe(skillMd)) continue;

      try {
        const content = fs.readFileSync(skillMd, 'utf8');
        const { meta } = parseSkillFrontmatter(content);
        const slug = String(meta.name || entry.name)
          .trim()
          .replace(/[^A-Za-z0-9_-]+/g, '-')
          .toLowerCase();
        const id = `local:${slug || entry.name}`;
        if (seenIds.has(id)) continue;
        seenIds.add(id);

        const title = String(meta.name || entry.name).trim();
        const desc = String(meta.description || '本机已安装的 Agent Skill（SKILL.md）').trim();
        items.push({
          id,
          name: title,
          shortName: title.length > 12 ? `${title.slice(0, 12)}…` : title,
          description: desc.slice(0, 180),
          category: 'local',
          mode: 'prompt',
          source: 'local',
          installed: true,
          installHint: null,
          skillDir,
          tags: ['本地 SKILL.md', '支持前后对比'],
          paramsSchema: [],
        });
      } catch {
        // Skip unreadable skill files
      }
    }
  }
  return items;
}

/**
 * Return the merged Skill Store catalog (built-in + locally discovered SKILL.md skills).
 */
export function discoverSkillCatalog({ workspaceDir = '' } = {}) {
  const searchDirs = resolveSkillSearchDirs(workspaceDir);
  const repairToolkitDir = findRepairToolkitDir(searchDirs);
  const builtins = buildBuiltinCatalog(repairToolkitDir);
  const locals = scanLocalMarkdownSkills(searchDirs, repairToolkitDir);
  return {
    skills: [...builtins, ...locals],
    scannedDirs: searchDirs,
    repairToolkitDir,
  };
}

export function findSkillInCatalog(skillId, { workspaceDir = '' } = {}) {
  const { skills } = discoverSkillCatalog({ workspaceDir });
  return skills.find((s) => s.id === skillId) || null;
}

/**
 * Compile prompt-mode Skill instructions into positive & negative prompt augmentation.
 */
export function buildPromptSkillDirectives(skillItem, params = {}, userPrompt = '') {
  if (!skillItem) {
    return { prompt: userPrompt, negativePrompt: '', preferCrossModel: false };
  }

  if (skillItem.id === 'gpt-clean-redraw') {
    const level = String(params?.detailLevel || '2');
    const preferCrossModel = params?.preferCrossModel !== false;
    let clause = '';
    if (level === '1') {
      clause =
        'Clean up and denoise @图1 at detail_level 1 (Clean Simplified): preserve exact composition, subject identity, pose, lighting, and color palette, while strongly eliminating GPT diagonal maze noise, tiny speckles, glitter-like bright dots, oversharpening halos, and busy micro-shading. Render skin, fabric, gradients, and flat backgrounds with clean, smooth, natural surfaces.';
    } else if (level === '3') {
      clause =
        'Clean up and denoise @图1 at detail_level 3 (Rich Detail): strictly preserve original composition, fine authentic material texture, subject identity, text, and lighting, while selectively removing only artificial GPT labyrinth/maze artifacts, random bright pixel specks, and harsh oversharpened micro-grain.';
    } else {
      clause =
        'Clean up and denoise @图1 at detail_level 2 (Balanced Detail): preserve original composition, subject identity, atmosphere, material feel, and scene layout, while removing GPT maze/worm micro-texture noise, tiny bright speckles, over-busy micro-contrast, and muddy shadows. Keep natural texture readable with smooth tonal transitions and clean edges.';
    }
    const extra = String(userPrompt || '').trim();
    const prompt = extra ? `${clause}\nAdditional user guidance: ${extra}` : clause;
    const negativePrompt =
      'maze noise, worm artifacts, diagonal crosshatch, glitter speckles, oversharpened halos, artificial film grain, muddy shadows, blotchy flat backgrounds';
    return { prompt, negativePrompt, preferCrossModel };
  }

  // Generic local SKILL.md prompt injection
  if (skillItem.skillDir && isFileSafe(path.join(skillItem.skillDir, 'SKILL.md'))) {
    const raw = fs.readFileSync(path.join(skillItem.skillDir, 'SKILL.md'), 'utf8');
    const { body } = parseSkillFrontmatter(raw);
    const trimmedGuide = body.slice(0, 2600);
    const extra = String(userPrompt || '').trim();
    const prompt = [
      `Apply the following local Skill "${skillItem.name}" to the reference image (@图1) while faithfully preserving the core subject and composition unless the skill instructs otherwise:`,
      trimmedGuide,
      extra ? `User request: ${extra}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    return { prompt, negativePrompt: '', preferCrossModel: false };
  }

  return { prompt: userPrompt, negativePrompt: '', preferCrossModel: false };
}

function spawnScript(command, args, { cwd, env, signal, timeoutMs = 180_000, onProgress } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, ...env },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const finish = (fn, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      fn(val);
    };

    const killChild = () => {
      try {
        if (IS_WIN && child.pid) {
          spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
            stdio: 'ignore',
            windowsHide: true,
          });
        } else {
          child.kill('SIGTERM');
        }
      } catch {
        // ignore
      }
    };

    const onAbort = () => {
      killChild();
      finish(reject, new Error('Skill 任务已取消'));
    };
    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const timer = setTimeout(() => {
      killChild();
      finish(reject, new Error('本地 Skill 执行超时'));
    }, timeoutMs);
    timer.unref?.();

    child.stdout?.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      stderr += text;
      const line = text.trim().split(/\r?\n/).pop();
      if (line && typeof onProgress === 'function') {
        onProgress(line.slice(0, 80));
      }
    });
    child.on('error', (err) => finish(reject, err));
    child.on('close', (code) => {
      if (code === 0) {
        finish(resolve, { stdout, stderr });
      } else {
        const tail = (stderr || stdout).trim().slice(-400);
        finish(
          reject,
          new Error(`本地 Skill 执行失败 (exit ${code})${tail ? `: ${tail}` : ''}`)
        );
      }
    });
  });
}

function parseLastJsonObject(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
}

/**
 * Execute a local pixel-repair Skill (`gpt-demaze-local` or `banana-color-fix`) deterministically.
 */
export async function runLocalPixelSkill(
  skillSpec,
  { inputPath, basePath = null, jobDir, workspaceDir = '', signal, onProgress }
) {
  const catalogItem = findSkillInCatalog(skillSpec.skillId, { workspaceDir });
  const toolkitDir = skillSpec.skillDir || catalogItem?.skillDir || null;
  if (!toolkitDir || !isDirectorySafe(toolkitDir)) {
    throw new Error(
      `尚未安装本地像素修复工具包（请运行 redskill install ebzzhu6666，或改用内置的「GPT 去噪洗图」Skill）`
    );
  }
  if (!inputPath || !isFileSafe(inputPath)) {
    throw new Error('缺少待处理的原图文件，请先上传或生成一张图片');
  }

  fs.mkdirSync(jobDir, { recursive: true });
  const ext = path.extname(inputPath).toLowerCase();
  const safeExt = ['.png', '.jpg', '.jpeg', '.webp'].includes(ext) ? ext : '.png';
  const outPath = path.join(jobDir, `skill-output${safeExt}`);
  const params = skillSpec.params || {};

  const scriptsDir = path.join(toolkitDir, 'scripts');
  const runnerCmd = IS_WIN ? 'powershell.exe' : 'bash';
  const runnerPrefix = IS_WIN
    ? ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(scriptsDir, 'run.ps1')]
    : [path.join(scriptsDir, 'run.sh')];

  if (skillSpec.skillId === 'gpt-demaze-local') {
    const strength = Math.min(100, Math.max(0, Number(params.strength ?? 60)));
    const force = params.force !== false;
    const args = [
      ...runnerPrefix,
      'demaze',
      inputPath,
      outPath,
      '--strength',
      String(strength),
      '--model',
      'gpt',
    ];
    if (force) args.push('--force');

    onProgress?.('正在本地检测并消除 GPT 迷宫纹噪点…');
    const { stdout } = await spawnScript(runnerCmd, args, {
      cwd: toolkitDir,
      signal,
      onProgress,
    });

    if (!isFileSafe(outPath)) {
      throw new Error('GPT 迷宫纹去噪脚本未产出结果图');
    }
    const metrics = parseLastJsonObject(stdout) || {};
    const summaryParts = [];
    if (metrics.action) summaryParts.push(`动作: ${metrics.action}`);
    if (typeof metrics.maze_bump_before === 'number' && typeof metrics.maze_bump_after === 'number') {
      summaryParts.push(`迷宫纹凸起 ${metrics.maze_bump_before}→${metrics.maze_bump_after}`);
    }
    if (typeof metrics.edge_preservation === 'number') {
      summaryParts.push(`边缘保持 ${(metrics.edge_preservation * 100).toFixed(1)}%`);
    }
    if (typeof metrics.seconds === 'number') {
      summaryParts.push(`耗时 ${metrics.seconds}s`);
    }

    return {
      filePath: outPath,
      modelLabel: `GPT 迷宫纹去噪 · 强度 ${strength}`,
      summary: summaryParts.join(' · ') || 'GPT 迷宫纹像素级去噪完成',
      metrics,
    };
  }

  if (skillSpec.skillId === 'banana-color-fix') {
    const refBase = basePath && isFileSafe(basePath) ? basePath : null;
    if (!refBase) {
      throw new Error(
        '「Banana 偏粉校色」需要原始底图做色彩锚点：请在已有原图+改图多版本的节点上运行，或从上游接入原图节点'
      );
    }
    const colorStrength = Math.min(100, Math.max(0, Number(params.colorStrength ?? 100)));
    const forceColor = Boolean(params.forceColor);
    const args = [
      ...runnerPrefix,
      'color',
      refBase,
      inputPath,
      outPath,
      '--color-strength',
      String(colorStrength),
    ];
    if (forceColor) args.push('--force-color');

    onProgress?.('正在对齐底图并校正 Banana 偏粉偏色…');
    const { stdout } = await spawnScript(runnerCmd, args, {
      cwd: toolkitDir,
      signal,
      onProgress,
    });

    if (!isFileSafe(outPath)) {
      throw new Error('Banana 偏粉校色脚本未产出结果图');
    }
    const metrics = parseLastJsonObject(stdout) || {};
    const summaryParts = [];
    if (metrics.action) summaryParts.push(`动作: ${metrics.action}`);
    if (typeof metrics.deltaE00_before === 'number' && typeof metrics.deltaE00_after === 'number') {
      summaryParts.push(`色差 ΔE00 ${metrics.deltaE00_before.toFixed(2)}→${metrics.deltaE00_after.toFixed(2)}`);
    }
    return {
      filePath: outPath,
      modelLabel: `Banana 偏粉校色 · 力度 ${colorStrength}`,
      summary: summaryParts.join(' · ') || 'Banana 偏色像素级校正完成',
      metrics,
    };
  }

  throw new Error(`不支持的本地脚本 Skill: ${skillSpec.skillId}`);
}
