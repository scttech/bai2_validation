import { RuleConfig, Severity, ValidationConfig } from './types';

export interface RuleProfile {
  /** Label shown in the UI. Defaults to the pattern. */
  name?: string;
  /** Glob matched against the file name (or the full path when it contains a slash). Case-insensitive. */
  pattern: string;
  /**
   * Default true: layer over the base rules (and earlier profiles).
   * False: discard everything applied so far and start from this profile alone.
   */
  inherit?: boolean;
  rules?: RuleConfig;
  severityOverrides?: Record<string, Severity | 'off'>;
}

const cache = new Map<string, RegExp>();

/**
 * Glob support: `*` (anything except a slash), `**` (anything), `?`, and `{a,b}` alternatives.
 * A pattern without a slash is matched against the file name only; one with a slash is matched
 * against the end of the full path (forward slashes), so `payroll/*.ach` and `**\/payroll/*.ach` both work.
 */
export function globToRegExp(glob: string): RegExp {
  const hit = cache.get(glob);
  if (hit) {
    return hit;
  }
  let re = '';
  let depth = 0;
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        re += '.*';
        i++;
        if (glob[i + 1] === '/') {
          i++;
          re += '(?:/)?';
        }
      } else {
        re += '[^/\\\\]*';
      }
    } else if (ch === '?') {
      re += '[^/\\\\]';
    } else if (ch === '{') {
      depth++;
      re += '(?:';
    } else if (ch === '}' && depth > 0) {
      depth--;
      re += ')';
    } else if (ch === ',' && depth > 0) {
      re += '|';
    } else if (ch === '\\' || ch === '/') {
      re += '[/\\\\]';
    } else {
      re += ch.replace(/[.+^$()|[\]]/g, '\\$&');
    }
  }
  while (depth-- > 0) {
    re += ')';
  }
  const hasSlash = /[/\\]/.test(glob);
  const compiled = new RegExp(hasSlash ? `(?:^|[/\\\\])${re}$` : `^${re}$`, 'i');
  cache.set(glob, compiled);
  return compiled;
}

export function matchesProfile(profile: RuleProfile, fileName: string, fullPath: string): boolean {
  const pattern = (profile.pattern ?? '').trim();
  if (!pattern) {
    return false;
  }
  const re = globToRegExp(pattern);
  return re.test(/[/\\]/.test(pattern) ? fullPath : fileName);
}

export interface ResolvedConfig {
  config: ValidationConfig;
  /** Profiles that matched, in the order applied. */
  matched: RuleProfile[];
}

/** Layers every matching profile over the base config. Later profiles win key by key; `inherit: false` starts over. */
export function resolveConfig(base: ValidationConfig, profiles: RuleProfile[] | undefined, fileName: string, fullPath: string = fileName): ResolvedConfig {
  const matched = (profiles ?? []).filter((p) => p && matchesProfile(p, fileName, fullPath));
  if (!matched.length) {
    return { config: base, matched };
  }
  let rules: RuleConfig = { ...base.rules };
  let severityOverrides = { ...base.severityOverrides };
  for (const p of matched) {
    if (p.inherit === false) {
      rules = {};
      severityOverrides = {};
    }
    rules = { ...rules, ...(p.rules ?? {}) };
    severityOverrides = { ...severityOverrides, ...(p.severityOverrides ?? {}) };
  }
  return { config: { rules, severityOverrides }, matched };
}

export function profileLabel(p: RuleProfile): string {
  return p.name?.trim() || p.pattern;
}
