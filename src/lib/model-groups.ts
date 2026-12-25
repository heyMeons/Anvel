import type { ModelRole, ProviderModelOption } from '../types';

export type EffortKey = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface ModelTierOption {
  id: string;
  label: string;
  effortKey: EffortKey | null;
  effortLabel: string;
  description?: string;
}

export interface ModelGroup {
  key: string;
  label: string;
  hasEfforts: boolean;
  tiers: ModelTierOption[];
  description?: string;
}

const EFFORT_RANK: Record<EffortKey, number> = {
  low: 0,
  medium: 1,
  high: 2,
  xhigh: 3,
  max: 4,
};

const EFFORT_DISPLAY: Record<EffortKey, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'XHigh',
  max: 'Max',
};

const FAMILY_ORDER = [
  'gemini neon',
  'gemini 4 neon',
  'gemini carbon',
  'gemini 4 carbon',
  'gemini hydrogen',
  'gemini 4 hydrogen',
  'gemini helium',
  'claude opus 5.5',
  'claude sonnet 5.5',
  'orchestrator (neon)',
  'orchestrator (carbon)',
];

function parseVariant(model: ProviderModelOption): {
  baseLabel: string;
  effortKey: EffortKey | null;
} {
  const rawLabel = String(model.label || model.id || '').trim();
  const rawId = String(model.id || '').trim();

  const labelMatch = rawLabel.match(/^(.*?)\s*\((low|medium|high|xhigh|max)\)\s*$/i);
  if (labelMatch && labelMatch[1].trim()) {
    return {
      baseLabel: labelMatch[1].trim(),
      effortKey: labelMatch[2].toLowerCase() as EffortKey,
    };
  }

  const idMatch = rawId.match(/^(.+?)-(low|medium|high|xhigh|max)$/i);
  if (idMatch) {
    const cleanedLabel = rawLabel
      .replace(/\s+(low|medium|high|xhigh|max)\s*$/i, '')
      .trim();
    return {
      baseLabel: cleanedLabel || idMatch[1],
      effortKey: idMatch[2].toLowerCase() as EffortKey,
    };
  }

  return {
    baseLabel: rawLabel || rawId,
    effortKey: null,
  };
}

/**
 * Group models sharing a base model name into `{ label, tiers }` so users pick
 * the base model first and adjust its reasoning effort via a dedicated toggle.
 */
export function groupProviderModels(models: ProviderModelOption[]): ModelGroup[] {
  const list = Array.isArray(models) ? models : [];
  const byKey = new Map<string, ModelGroup>();

  for (const m of list) {
    const { baseLabel, effortKey } = parseVariant(m);
    const key = effortKey ? `fam:${baseLabel.toLowerCase()}` : `single:${m.id}`;
    const existing = byKey.get(key);
    const tier: ModelTierOption = {
      id: m.id,
      label: m.label,
      effortKey,
      effortLabel: effortKey ? EFFORT_DISPLAY[effortKey] : '',
      description: m.description,
    };
    if (existing) {
      if (!existing.tiers.some((t) => t.id === tier.id)) {
        existing.tiers.push(tier);
      }
      if (!existing.description && m.description) {
        existing.description = m.description;
      }
    } else {
      byKey.set(key, {
        key,
        label: baseLabel,
        hasEfforts: false,
        tiers: [tier],
        description: m.description,
      });
    }
  }

  const groups = Array.from(byKey.values()).map((g) => {
    const sortedTiers = [...g.tiers].sort((a, b) => {
      const ra = a.effortKey ? EFFORT_RANK[a.effortKey] : -1;
      const rb = b.effortKey ? EFFORT_RANK[b.effortKey] : -1;
      if (ra !== rb) return ra - rb;
      return a.label.localeCompare(b.label);
    });
    const hasEfforts = sortedTiers.length > 1 && sortedTiers.every((t) => Boolean(t.effortKey));
    return {
      ...g,
      // If only 1 variant existed in an effort family, preserve its exact original label
      label: hasEfforts ? g.label : sortedTiers[0]?.label || g.label,
      hasEfforts,
      tiers: sortedTiers,
    };
  });

  // Only re-sort when models contain effort families (e.g. AGY); keep provider-priority order for Codex/Claude/Gemini
  const hasAnyEffortFamily = groups.some((g) => g.hasEfforts);
  if (!hasAnyEffortFamily) return groups;

  const familyRank = (label: string) => {
    const idx = FAMILY_ORDER.indexOf(label.toLowerCase());
    return idx >= 0 ? idx : 500;
  };
  return groups.sort((a, b) => {
    const ra = familyRank(a.label);
    const rb = familyRank(b.label);
    if (ra !== rb) return ra - rb;
    return a.label.localeCompare(b.label);
  });
}

export function findModelGroupSelection(
  groups: ModelGroup[],
  modelId: string | null | undefined
): { group: ModelGroup; tier: ModelTierOption } | null {
  if (!modelId) return null;
  for (const group of groups) {
    const tier = group.tiers.find((t) => t.id === modelId);
    if (tier) return { group, tier };
  }
  return null;
}

export function pickTierForGroup(
  group: ModelGroup,
  preferredEffort?: EffortKey | null,
  role?: ModelRole
): ModelTierOption {
  if (preferredEffort) {
    const exact = group.tiers.find((t) => t.effortKey === preferredEffort);
    if (exact) return exact;
  }
  const order: EffortKey[] =
    role === 'chat'
      ? ['high', 'medium', 'xhigh', 'low', 'max']
      : role === 'analysis'
        ? ['low', 'medium', 'high', 'xhigh', 'max']
        : ['medium', 'high', 'low', 'xhigh', 'max'];
  for (const key of order) {
    const match = group.tiers.find((t) => t.effortKey === key);
    if (match) return match;
  }
  return group.tiers[0];
}
