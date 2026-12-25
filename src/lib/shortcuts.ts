import { desktopClient } from './desktop-client';

export type ShortcutToken = 'mod' | 'alt' | 'option' | 'shift' | 'backspace' | (string & {});

export function isWindowsPlatform(): boolean {
  return desktopClient.platform === 'win32';
}

export function formatShortcutToken(token: ShortcutToken): string {
  const isWin = isWindowsPlatform();
  if (token === 'mod') return isWin ? 'Ctrl' : '⌘';
  if (token === 'alt') return isWin ? 'Alt' : '⌥';
  if (token === 'option') return isWin ? 'Alt' : 'Option';
  if (token === 'shift') return isWin ? 'Shift' : '⇧';
  if (token === 'backspace') return isWin ? 'Del' : '⌫';
  return token;
}

export function formatShortcutKeys(tokens: ShortcutToken[]): string[] {
  return tokens.map(formatShortcutToken);
}

export function formatShortcut(tokens: ShortcutToken[], separator?: string): string {
  const parts = formatShortcutKeys(tokens);
  if (separator !== undefined) return parts.join(separator);
  return isWindowsPlatform() ? parts.join('+') : parts.join('');
}
