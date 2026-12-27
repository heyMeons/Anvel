import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type CompositionEvent,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { Check, Image as ImageIcon, Plus } from 'lucide-react';
import { isImeEvent } from './ImeInputs';

export interface MentionRefOption {
  index: number;
  nodeId: string;
  title: string;
  url: string | null;
  assetId: string | null;
  role?: string;
}

export interface PromptMentionInputHandle {
  focus: () => void;
  insertImageRef: (index: number) => void;
}

interface PromptMentionInputProps {
  value: string;
  onValueChange: (next: string) => void;
  refItems: MentionRefOption[];
  placeholder?: string;
  className?: string;
  onKeyDown?: (e: KeyboardEvent<HTMLDivElement>) => void;
  onAddRefImage?: () => void;
}

const REF_TOKEN_RE = /@图([1-9]\d*)/g;
const REF_TOKEN_TEST_RE = /@图[1-9]\d*/;

function cleanRawText(raw: string | null | undefined): string {
  return (raw || '').replace(/\u200B/g, '').replace(/\u00A0/g, ' ');
}

function isBlockElement(el: HTMLElement): boolean {
  return el.tagName === 'DIV' || el.tagName === 'P';
}

function isEmptyLineBlock(el: HTMLElement): boolean {
  if (!isBlockElement(el)) return false;
  let brCount = 0;
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      if (cleanRawText(child.nodeValue).length > 0) return false;
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      const cel = child as HTMLElement;
      if (cel.tagName === 'BR') {
        brCount += 1;
      } else {
        return false;
      }
    }
  }
  return brCount <= 1;
}

function isTrailingSentinelBr(el: HTMLElement, siblingIdx: number, siblings: Node[], insideBlock: boolean): boolean {
  if (el.dataset.sentinel === 'true') return true;
  if (siblingIdx !== siblings.length - 1) return false;
  // A single trailing <br> at the end of a non-empty <div>/<p> block is a browser cursor sentinel
  if (insideBlock && siblingIdx > 0) return true;
  // At root level, a trailing <br> immediately preceded by another <br> is a browser cursor sentinel
  if (
    !insideBlock &&
    siblingIdx > 0 &&
    siblings[siblingIdx - 1].nodeType === Node.ELEMENT_NODE &&
    (siblings[siblingIdx - 1] as HTMLElement).tagName === 'BR'
  ) {
    return true;
  }
  return false;
}

/**
 * Pure helper to swap either a specific occurrence or every occurrence of `@图N` in plain prompt text.
 */
export function replaceRefTokenInPrompt(
  text: string,
  occurrenceIdx: number,
  targetIndex: number,
  replaceAllMatching = false
): string {
  const source = String(text || '');
  const matches = [...source.matchAll(/@图([1-9]\d*)/g)];
  if (occurrenceIdx < 0 || occurrenceIdx >= matches.length) return source;
  const clickedIndex = Number(matches[occurrenceIdx][1]);
  if (clickedIndex === targetIndex) return source;

  let currentOcc = 0;
  return source.replace(/@图([1-9]\d*)/g, (full, numStr) => {
    const idx = currentOcc;
    currentOcc += 1;
    if (replaceAllMatching) {
      return Number(numStr) === clickedIndex ? `@图${targetIndex}` : full;
    }
    return idx === occurrenceIdx ? `@图${targetIndex}` : full;
  });
}

function isOnlyEmptyBrowserSentinel(root: HTMLElement): boolean {
  const children = Array.from(root.childNodes);
  if (children.length === 0) return true;
  if (children.length === 1) {
    const only = children[0];
    if (only.nodeType === Node.TEXT_NODE) {
      return cleanRawText(only.nodeValue).length === 0;
    }
    if (only.nodeType === Node.ELEMENT_NODE) {
      const el = only as HTMLElement;
      if (el.tagName === 'BR') return true;
      if (isEmptyLineBlock(el)) return true;
    }
  }
  return false;
}

function serializeEditorDom(root: HTMLElement): string {
  if (isOnlyEmptyBrowserSentinel(root)) return '';

  let out = '';
  const walk = (node: Node, siblingIdx: number, siblings: Node[], insideBlock: boolean) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += cleanRawText(node.nodeValue);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    if (el.dataset.refToken === 'true') {
      const idx = el.dataset.refIndex;
      if (idx) out += `@图${idx}`;
      return;
    }
    if (el.tagName === 'BR') {
      if (isTrailingSentinelBr(el, siblingIdx, siblings, insideBlock)) return;
      out += '\n';
      return;
    }

    if (isBlockElement(el)) {
      if (siblingIdx > 0) {
        out += '\n';
      }
      if (isEmptyLineBlock(el)) {
        return;
      }
      const children = Array.from(el.childNodes);
      children.forEach((child, i) => walk(child, i, children, true));
      return;
    }

    const children = Array.from(el.childNodes);
    children.forEach((child, i) => walk(child, i, children, insideBlock));
  };

  const rootChildren = Array.from(root.childNodes);
  rootChildren.forEach((child, i) => walk(child, i, rootChildren, false));
  return out;
}

function getPlainTextCaretOffset(root: HTMLElement): number | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.endContainer)) return null;
  if (isOnlyEmptyBrowserSentinel(root)) return 0;

  let offset = 0;
  let found = false;

  const measureSubtree = (node: Node, siblingIdx: number, siblings: Node[], insideBlock: boolean) => {
    if (node.nodeType === Node.TEXT_NODE) {
      offset += cleanRawText(node.nodeValue).length;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    if (el.dataset.refToken === 'true') {
      offset += `@图${el.dataset.refIndex || ''}`.length;
      return;
    }
    if (el.tagName === 'BR') {
      if (!isTrailingSentinelBr(el, siblingIdx, siblings, insideBlock)) {
        offset += 1;
      }
      return;
    }
    if (isBlockElement(el)) {
      if (siblingIdx > 0) offset += 1;
      if (isEmptyLineBlock(el)) return;
      const children = Array.from(el.childNodes);
      children.forEach((c, i) => measureSubtree(c, i, children, true));
      return;
    }
    const children = Array.from(el.childNodes);
    children.forEach((c, i) => measureSubtree(c, i, children, insideBlock));
  };

  const walk = (node: Node, siblingIdx: number, siblings: Node[], insideBlock: boolean) => {
    if (found) return;
    if (node === range.endContainer) {
      if (node.nodeType === Node.TEXT_NODE) {
        offset += cleanRawText((node.nodeValue || '').slice(0, range.endOffset)).length;
        found = true;
        return;
      }
      const nextInsideBlock =
        insideBlock || (node.nodeType === Node.ELEMENT_NODE && isBlockElement(node as HTMLElement));
      if (node.nodeType === Node.ELEMENT_NODE && isBlockElement(node as HTMLElement)) {
        if (siblingIdx > 0) offset += 1;
      }
      const children = Array.from(node.childNodes);
      const limit = Math.min(range.endOffset, children.length);
      for (let i = 0; i < limit; i += 1) {
        measureSubtree(children[i], i, children, nextInsideBlock);
      }
      found = true;
      return;
    }
    if (node.nodeType === Node.TEXT_NODE) {
      offset += cleanRawText(node.nodeValue).length;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    if (el.dataset.refToken === 'true') {
      offset += `@图${el.dataset.refIndex || ''}`.length;
      if (el.contains(range.endContainer)) {
        found = true;
      }
      return;
    }
    if (el.tagName === 'BR') {
      if (!isTrailingSentinelBr(el, siblingIdx, siblings, insideBlock)) {
        offset += 1;
      }
      return;
    }
    if (isBlockElement(el)) {
      if (siblingIdx > 0) offset += 1;
      if (isEmptyLineBlock(el)) {
        if (el.contains(range.endContainer)) {
          found = true;
        }
        return;
      }
      const children = Array.from(el.childNodes);
      for (let i = 0; i < children.length; i += 1) {
        walk(children[i], i, children, true);
        if (found) return;
      }
      return;
    }
    const children = Array.from(el.childNodes);
    for (let i = 0; i < children.length; i += 1) {
      walk(children[i], i, children, insideBlock);
      if (found) return;
    }
  };

  if (root === range.endContainer) {
    const children = Array.from(root.childNodes);
    const limit = Math.min(range.endOffset, children.length);
    for (let i = 0; i < limit; i += 1) {
      measureSubtree(children[i], i, children, false);
    }
    return offset;
  }

  const rootChildren = Array.from(root.childNodes);
  for (let i = 0; i < rootChildren.length; i += 1) {
    walk(rootChildren[i], i, rootChildren, false);
    if (found) break;
  }
  return found ? offset : null;
}

/**
 * Place caret strictly inside a real editable Text node immediately AFTER an inline pill span.
 * In Chromium Blink, setting a collapsed Range at `(parent, indexAfterContentEditableFalse)`
 * adjacent to `display:inline-flex; user-select:none` gets canonicalized backwards to the
 * previous text node's end; placing at offset >= 1 inside a `\u200B`-prefixed Text node right
 * after the pill guarantees Chromium keeps the caret strictly AFTER the pill.
 */
function placeRangeStrictlyAfterPill(range: Range, pill: HTMLElement) {
  const parent = pill.parentNode;
  if (!parent) return;
  const next = pill.nextSibling;
  if (next && next.nodeType === Node.TEXT_NODE) {
    const txt = next as Text;
    const val = txt.nodeValue || '';
    if (val.startsWith('\u200B')) {
      range.setStart(txt, 1);
      range.collapse(true);
      return;
    }
    txt.nodeValue = `\u200B${val}`;
    range.setStart(txt, 1);
    range.collapse(true);
    return;
  }
  const anchor = document.createTextNode('\u200B');
  parent.insertBefore(anchor, next);
  range.setStart(anchor, 1);
  range.collapse(true);
}

function setPlainTextCaretOffset(root: HTMLElement, targetOffset: number) {
  const sel = window.getSelection();
  if (!sel) return;
  const clamped = Math.max(0, targetOffset);
  let remaining = clamped;
  const range = document.createRange();
  let placed = false;

  const placeInList = (children: Node[], insideBlock: boolean) => {
    for (let i = 0; i < children.length; i += 1) {
      if (placed) return;
      const child = children[i];
      if (child.nodeType === Node.TEXT_NODE) {
        const raw = child.nodeValue || '';
        const len = cleanRawText(raw).length;
        if (remaining <= len) {
          let rawIdx = 0;
          let seen = 0;
          while (rawIdx < raw.length && raw[rawIdx] === '\u200B' && remaining === 0) {
            rawIdx += 1;
          }
          while (rawIdx < raw.length && seen < remaining) {
            if (raw[rawIdx] !== '\u200B') seen += 1;
            rawIdx += 1;
          }
          range.setStart(child, rawIdx);
          range.collapse(true);
          placed = true;
          return;
        }
        remaining -= len;
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const el = child as HTMLElement;
        if (el.dataset.refToken === 'true') {
          const len = `@图${el.dataset.refIndex || ''}`.length;
          if (remaining < len) {
            range.setStartBefore(el);
            range.collapse(true);
            placed = true;
            return;
          }
          if (remaining === len) {
            placeRangeStrictlyAfterPill(range, el);
            placed = true;
            return;
          }
          remaining -= len;
        } else if (el.tagName === 'BR') {
          if (isTrailingSentinelBr(el, i, children, insideBlock)) continue;
          if (remaining === 0) {
            range.setStartBefore(el);
            range.collapse(true);
            placed = true;
            return;
          }
          if (remaining === 1) {
            range.setStartAfter(el);
            range.collapse(true);
            placed = true;
            return;
          }
          remaining -= 1;
        } else if (isBlockElement(el)) {
          if (i > 0) {
            if (remaining === 0) {
              range.setStartBefore(el);
              range.collapse(true);
              placed = true;
              return;
            }
            remaining -= 1;
          }
          if (isEmptyLineBlock(el)) {
            if (remaining === 0) {
              range.setStart(el, 0);
              range.collapse(true);
              placed = true;
              return;
            }
          } else {
            placeInList(Array.from(el.childNodes), true);
          }
        } else {
          placeInList(Array.from(el.childNodes), insideBlock);
        }
      }
    }
  };

  placeInList(Array.from(root.childNodes), false);

  if (!placed) {
    const last = root.lastChild;
    if (last && last.nodeType === Node.ELEMENT_NODE && (last as HTMLElement).dataset.refToken === 'true') {
      placeRangeStrictlyAfterPill(range, last as HTMLElement);
    } else {
      range.selectNodeContents(root);
      range.collapse(false);
    }
  }
  sel.removeAllRanges();
  sel.addRange(range);
}

function updateTokenSpanVisual(
  span: HTMLElement,
  indexNum: number,
  occIndex: number,
  refItem: MentionRefOption | undefined,
  activeOcc: number | null
) {
  span.className = `nc-inline-ref-pill${refItem ? '' : ' is-missing'}${
    activeOcc === occIndex ? ' is-open' : ''
  }`;
  span.dataset.refIndex = String(indexNum);
  span.dataset.occ = String(occIndex);
  span.title = refItem
    ? `${refItem.title}（点击快速切换引用图片）`
    : `未绑定 @图${indexNum}（点击切换为已有图片）`;

  const existingImg = span.querySelector<HTMLImageElement>('img.nc-inline-ref-thumb');
  if (refItem?.url) {
    if (existingImg) {
      if (existingImg.getAttribute('src') !== refItem.url) {
        existingImg.src = refItem.url;
      }
    } else {
      const img = document.createElement('img');
      img.className = 'nc-inline-ref-thumb';
      img.src = refItem.url;
      img.alt = '';
      img.draggable = false;
      span.insertBefore(img, span.firstChild);
    }
  } else if (existingImg) {
    existingImg.remove();
  }
}

function createInlineTokenSpan(
  indexNum: number,
  occIndex: number,
  refItem: MentionRefOption | undefined,
  activeOcc: number | null
): HTMLSpanElement {
  const span = document.createElement('span');
  span.contentEditable = 'false';
  span.dataset.refToken = 'true';

  // Keep textContent strictly equal to "@图N" so native copy/cut yields exact plain text
  const label = document.createElement('span');
  label.className = 'nc-inline-ref-text';
  label.textContent = `@图${indexNum}`;
  span.appendChild(label);

  const svgNS = 'http://www.w3.org/2000/svg';
  const chevron = document.createElementNS(svgNS, 'svg');
  chevron.setAttribute('class', 'nc-inline-ref-caret');
  chevron.setAttribute('viewBox', '0 0 12 12');
  chevron.setAttribute('width', '9');
  chevron.setAttribute('height', '9');
  chevron.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(svgNS, 'path');
  path.setAttribute('d', 'M3 4.5L6 7.5L9 4.5');
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.6');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  chevron.appendChild(path);
  span.appendChild(chevron);

  updateTokenSpanVisual(span, indexNum, occIndex, refItem, activeOcc);
  return span;
}

function renderValueIntoEditor(
  root: HTMLElement,
  text: string,
  refMap: Map<number, MentionRefOption>,
  activeOcc: number | null
) {
  const frag = document.createDocumentFragment();
  const src = String(text || '');
  let cursor = 0;
  let occ = 0;

  const appendPlainSegment = (segment: string) => {
    const lines = segment.split('\n');
    lines.forEach((line, idx) => {
      if (line.length > 0) {
        frag.appendChild(document.createTextNode(line));
      }
      if (idx < lines.length - 1) {
        frag.appendChild(document.createElement('br'));
      }
    });
  };

  REF_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = REF_TOKEN_RE.exec(src)) !== null) {
    if (match.index > cursor) {
      appendPlainSegment(src.slice(cursor, match.index));
    }
    const idxNum = Number(match[1]);
    frag.appendChild(createInlineTokenSpan(idxNum, occ, refMap.get(idxNum), activeOcc));
    occ += 1;
    cursor = match.index + match[0].length;
  }

  if (cursor < src.length) {
    appendPlainSegment(src.slice(cursor));
  }

  // Keep trailing explicit newline visually editable in contentEditable
  if (src.endsWith('\n')) {
    const sentinel = document.createElement('br');
    sentinel.dataset.sentinel = 'true';
    frag.appendChild(sentinel);
  }

  root.replaceChildren(frag);
}

/**
 * Check ONLY whether any plain text node contains a raw `@图N` sequence that should be
 * promoted into a clickable pill. Never returns true for ordinary browser line wrappers (`<div>`, `<br>`),
 * so normal typing, Chinese IME commits, and pressing Enter never trigger destructive DOM rebuilds.
 */
function hasRawTokenTextNode(root: HTMLElement): boolean {
  const stack: Node[] = Array.from(root.childNodes);
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.nodeType === Node.TEXT_NODE) {
      if (REF_TOKEN_TEST_RE.test(node.nodeValue || '')) return true;
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as HTMLElement;
      if (el.dataset.refToken === 'true') continue;
      for (const child of Array.from(el.childNodes)) {
        stack.push(child);
      }
    }
  }
  return false;
}

/**
 * Re-index `data-occ` and refresh thumbnail/title metadata on existing pill spans in place,
 * without destroying surrounding text nodes or disturbing the user's selection caret.
 */
function syncExistingPillsInPlace(
  root: HTMLElement,
  refMap: Map<number, MentionRefOption>,
  activeOcc: number | null
) {
  let occ = 0;
  root.querySelectorAll<HTMLElement>('[data-ref-token="true"]').forEach((span) => {
    const idxNum = Number(span.dataset.refIndex);
    if (Number.isFinite(idxNum)) {
      updateTokenSpanVisual(span, idxNum, occ, refMap.get(idxNum), activeOcc);
    }
    occ += 1;
  });
}

/**
 * Surgically replace ONLY text nodes containing raw `@图N` patterns with pill spans in place,
 * leaving every other text node untouched and preserving the exact caret position.
 */
function upgradeRawTokensInPlace(
  root: HTMLElement,
  refMap: Map<number, MentionRefOption>,
  activeOcc: number | null
): boolean {
  const targets: Text[] = [];
  const collect = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      if (REF_TOKEN_TEST_RE.test(node.nodeValue || '')) {
        targets.push(node as Text);
      }
      return;
    }
    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as HTMLElement;
      if (el.dataset.refToken === 'true') return;
      for (const child of Array.from(el.childNodes)) {
        collect(child);
      }
    }
  };
  collect(root);
  if (targets.length === 0) return false;

  const isFocused = document.activeElement === root;
  const savedCaret = isFocused ? getPlainTextCaretOffset(root) : null;

  for (const textNode of targets) {
    const parent = textNode.parentNode;
    if (!parent) continue;
    const raw = textNode.nodeValue || '';
    const frag = document.createDocumentFragment();
    let cursor = 0;
    REF_TOKEN_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = REF_TOKEN_RE.exec(raw)) !== null) {
      if (match.index > cursor) {
        frag.appendChild(document.createTextNode(raw.slice(cursor, match.index)));
      }
      const idxNum = Number(match[1]);
      frag.appendChild(createInlineTokenSpan(idxNum, 0, refMap.get(idxNum), activeOcc));
      cursor = match.index + match[0].length;
    }
    if (cursor < raw.length) {
      frag.appendChild(document.createTextNode(raw.slice(cursor)));
    }
    parent.replaceChild(frag, textNode);
  }

  syncExistingPillsInPlace(root, refMap, activeOcc);

  if (isFocused && savedCaret !== null) {
    const nextLen = serializeEditorDom(root).length;
    setPlainTextCaretOffset(root, Math.min(savedCaret, nextLen));
  }
  return true;
}

/**
 * When caret sits directly after a pill's `\u200B` anchor text node and the user taps Backspace,
 * remove the pill cleanly in one keystroke instead of silently eating the invisible `\u200B`.
 */
function handleBackspaceAfterPill(root: HTMLElement): boolean {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return false;
  const range = sel.getRangeAt(0);
  if (!range.collapsed || !root.contains(range.startContainer)) return false;

  const node = range.startContainer;
  if (node.nodeType !== Node.TEXT_NODE) return false;
  const txt = node as Text;
  const beforeCaret = (txt.nodeValue || '').slice(0, range.startOffset);
  if (beforeCaret.length === 0 || cleanRawText(beforeCaret).length > 0) return false;

  const prev = txt.previousSibling;
  if (!prev || prev.nodeType !== Node.ELEMENT_NODE || (prev as HTMLElement).dataset.refToken !== 'true') {
    return false;
  }

  const afterCaret = (txt.nodeValue || '').slice(range.startOffset);
  const parent = prev.parentNode;
  if (!parent) return false;

  const prevBeforePill = prev.previousSibling;
  prev.remove();
  if (afterCaret.length > 0) {
    txt.nodeValue = afterCaret;
    const nextRange = document.createRange();
    nextRange.setStart(txt, 0);
    nextRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(nextRange);
  } else {
    txt.remove();
    const nextRange = document.createRange();
    if (prevBeforePill && prevBeforePill.nodeType === Node.TEXT_NODE) {
      nextRange.setStart(prevBeforePill, (prevBeforePill.nodeValue || '').length);
    } else if (prevBeforePill) {
      nextRange.setStartAfter(prevBeforePill);
    } else {
      nextRange.setStart(parent, 0);
    }
    nextRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(nextRange);
  }
  return true;
}

interface ActivePopoverState {
  occ: number;
  currentIndex: number;
  left: number;
  top: number;
  placeAbove: boolean;
}

export const PromptMentionInput = forwardRef<PromptMentionInputHandle, PromptMentionInputProps>(
  function PromptMentionInput(
    { value, onValueChange, refItems, placeholder = '', className = '', onKeyDown, onAddRefImage },
    ref
  ) {
    const wrapRef = useRef<HTMLDivElement>(null);
    const editorRef = useRef<HTMLDivElement>(null);
    const popoverRef = useRef<HTMLDivElement>(null);
    const composingRef = useRef(false);
    const lastCaretRef = useRef<number | null>(null);
    const initializedRef = useRef(false);
    const lastPropValueRef = useRef<string | null>(null);
    // Track our own locally emitted values so 1-tick delayed prop echoes (e.g. ReactFlow node `data`
    // arriving one render after Zustand `nodes`) NEVER overwrite the live DOM or reset the caret.
    const pendingEchoesRef = useRef<string[]>([]);
    const pendingTokenUpgradeRafRef = useRef<number>(0);

    const [popover, setPopover] = useState<ActivePopoverState | null>(null);
    const [replaceAll, setReplaceAll] = useState(false);

    const refMap = useMemo(() => {
      const m = new Map<number, MentionRefOption>();
      for (const item of refItems) {
        m.set(item.index, item);
      }
      return m;
    }, [refItems]);

    const refMapRef = useRef(refMap);
    refMapRef.current = refMap;

    const refSignature = useMemo(
      () => refItems.map((r) => `${r.index}:${r.url || ''}:${r.title}`).join('|'),
      [refItems]
    );

    const activeOcc = popover ? popover.occ : null;
    const activeOccRef = useRef(activeOcc);
    activeOccRef.current = activeOcc;

    // Track local empty state immediately so placeholder hides/shows without waiting for prop echo
    const [domEmpty, setDomEmpty] = useState(!value);

    // Count how many times the currently clicked @图N appears in the prompt
    const matchingOccurrenceCount = useMemo(() => {
      if (!popover) return 0;
      let count = 0;
      for (const m of String(value || '').matchAll(/@图([1-9]\d*)/g)) {
        if (Number(m[1]) === popover.currentIndex) count += 1;
      }
      return count;
    }, [value, popover]);

    useEffect(() => {
      return () => {
        if (pendingTokenUpgradeRafRef.current) {
          cancelAnimationFrame(pendingTokenUpgradeRafRef.current);
          pendingTokenUpgradeRafRef.current = 0;
        }
      };
    }, []);

    // Effect 1 (ONLY on `value` changes): synchronize DOM strictly on initial mount or genuine
    // external updates (preset clicks, pill switches, undo/redo, board switches). Never runs when
    // `refItems` or unrelated parent state changes, and suppresses local prop echoes.
    useEffect(() => {
      const el = editorRef.current;
      if (!el) return;

      const isFirstMount = !initializedRef.current;
      if (!isFirstMount && value === lastPropValueRef.current) {
        return;
      }
      lastPropValueRef.current = value;

      if (!isFirstMount) {
        const echoIdx = pendingEchoesRef.current.indexOf(value);
        if (echoIdx !== -1) {
          pendingEchoesRef.current.splice(0, echoIdx + 1);
          return;
        }
      }

      if (composingRef.current) return;

      const currentDomText = serializeEditorDom(el);
      if (isFirstMount || currentDomText !== value) {
        const isFocused = document.activeElement === el;
        const savedCaret = isFocused ? getPlainTextCaretOffset(el) : null;
        renderValueIntoEditor(el, value, refMapRef.current, activeOccRef.current);
        initializedRef.current = true;
        setDomEmpty(!value);
        if (isFocused) {
          const target =
            savedCaret !== null
              ? Math.min(savedCaret, value.length)
              : lastCaretRef.current !== null
                ? Math.min(lastCaretRef.current, value.length)
                : value.length;
          setPlainTextCaretOffset(el, target);
        }
      }
    }, [value]);

    // Effect 2 (ONLY on ref metadata or open-pill state): update existing pill thumbnails, titles,
    // and open highlights in place with zero DOM teardown and zero caret disturbance.
    useEffect(() => {
      const el = editorRef.current;
      if (!el || !initializedRef.current || composingRef.current) return;
      syncExistingPillsInPlace(el, refMap, activeOcc);
    }, [refMap, refSignature, activeOcc]);

    // Dismiss switcher popover on outside pointerdown or Escape
    useEffect(() => {
      if (!popover) return;
      const onPointerDown = (e: MouseEvent) => {
        const target = e.target as HTMLElement | null;
        if (popoverRef.current?.contains(target)) return;
        if (target?.closest?.('[data-ref-token="true"]')) return;
        setPopover(null);
      };
      const onEsc = (e: globalThis.KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setPopover(null);
        }
      };
      window.addEventListener('mousedown', onPointerDown, true);
      window.addEventListener('keydown', onEsc, true);
      return () => {
        window.removeEventListener('mousedown', onPointerDown, true);
        window.removeEventListener('keydown', onEsc, true);
      };
    }, [popover]);

    const rememberCaret = useCallback(() => {
      const el = editorRef.current;
      if (!el || composingRef.current) return;
      const offset = getPlainTextCaretOffset(el);
      if (offset !== null) lastCaretRef.current = offset;
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        focus: () => {
          editorRef.current?.focus();
        },
        insertImageRef: (index: number) => {
          const tag = `@图${index}`;
          const el = editorRef.current;
          const current = el ? serializeEditorDom(el) : value || '';
          const liveCaret = el ? getPlainTextCaretOffset(el) : null;
          const insertAt =
            liveCaret !== null
              ? liveCaret
              : lastCaretRef.current !== null
                ? Math.min(lastCaretRef.current, current.length)
                : current.length;

          const before = current.slice(0, insertAt);
          const after = current.slice(insertAt);
          const sepBefore = before.length > 0 && !/[\s\n]$/.test(before) ? ' ' : '';
          const sepAfter = after.length > 0 && !/^[\s\n]/.test(after) ? ' ' : ' ';
          const next = `${before}${sepBefore}${tag}${sepAfter}${after}`;
          const nextCaret = before.length + sepBefore.length + tag.length + sepAfter.length;
          lastCaretRef.current = nextCaret;
          pendingEchoesRef.current = [];
          onValueChange(next);
          setTimeout(() => {
            const targetEl = editorRef.current;
            if (!targetEl) return;
            targetEl.focus();
            setPlainTextCaretOffset(targetEl, nextCaret);
          }, 0);
        },
      }),
      [value, onValueChange]
    );

    const scheduleTokenUpgradeIfNeeded = useCallback(
      (deferForIme: boolean) => {
        const el = editorRef.current;
        if (!el || composingRef.current) return;
        if (!hasRawTokenTextNode(el)) {
          syncExistingPillsInPlace(el, refMapRef.current, activeOccRef.current);
          return;
        }

        const runUpgrade = () => {
          pendingTokenUpgradeRafRef.current = 0;
          const targetEl = editorRef.current;
          if (!targetEl || composingRef.current) return;
          upgradeRawTokensInPlace(targetEl, refMapRef.current, activeOccRef.current);
          const afterCaret = getPlainTextCaretOffset(targetEl);
          if (afterCaret !== null) lastCaretRef.current = afterCaret;
        };

        if (deferForIme) {
          if (pendingTokenUpgradeRafRef.current) {
            cancelAnimationFrame(pendingTokenUpgradeRafRef.current);
          }
          pendingTokenUpgradeRafRef.current = requestAnimationFrame(runUpgrade);
        } else {
          runUpgrade();
        }
      },
      []
    );

    const flushEditorToState = useCallback(
      (deferTokenUpgrade = false) => {
        const el = editorRef.current;
        if (!el) return;
        const nextText = serializeEditorDom(el);
        setDomEmpty(!nextText);

        const caret = getPlainTextCaretOffset(el);
        if (caret !== null) lastCaretRef.current = caret;

        scheduleTokenUpgradeIfNeeded(deferTokenUpgrade);

        const lastQueued =
          pendingEchoesRef.current.length > 0
            ? pendingEchoesRef.current[pendingEchoesRef.current.length - 1]
            : lastPropValueRef.current;
        if (nextText !== lastQueued) {
          pendingEchoesRef.current.push(nextText);
          if (pendingEchoesRef.current.length > 32) {
            pendingEchoesRef.current.shift();
          }
          onValueChange(nextText);
        }
      },
      [onValueChange, scheduleTokenUpgradeIfNeeded]
    );

    const handleInput = (e: FormEvent<HTMLDivElement>) => {
      if (composingRef.current || isImeEvent(e)) return;
      flushEditorToState(false);
    };

    const handleCompositionStart = () => {
      composingRef.current = true;
      setDomEmpty(false);
      if (pendingTokenUpgradeRafRef.current) {
        cancelAnimationFrame(pendingTokenUpgradeRafRef.current);
        pendingTokenUpgradeRafRef.current = 0;
      }
    };

    const handleCompositionEnd = (_e: CompositionEvent<HTMLDivElement>) => {
      composingRef.current = false;
      // Never mutate DOM synchronously inside compositionend — Chromium finalizes IME selection
      // immediately after this event, so ordinary Chinese text stays completely untouched and
      // only raw `@图N` tokens upgrade on the next animation frame.
      flushEditorToState(true);
    };

    const handlePaste = (e: ClipboardEvent<HTMLDivElement>) => {
      e.preventDefault();
      const plain = e.clipboardData.getData('text/plain');
      if (!plain) return;
      const el = editorRef.current;
      if (!el) return;
      const sel = window.getSelection();
      const normalized = plain.replace(/\r\n?/g, '\n');
      const lines = normalized.split('\n');
      const frag = document.createDocumentFragment();
      let lastInserted: Node | null = null;
      for (let idx = 0; idx < lines.length; idx += 1) {
        const line = lines[idx];
        if (line.length > 0) {
          const tn = document.createTextNode(line);
          frag.appendChild(tn);
          lastInserted = tn;
        }
        if (idx < lines.length - 1) {
          const br = document.createElement('br');
          frag.appendChild(br);
          lastInserted = br;
        }
      }

      if (sel && sel.rangeCount > 0 && el.contains(sel.getRangeAt(0).commonAncestorContainer)) {
        const range = sel.getRangeAt(0);
        range.deleteContents();
        range.insertNode(frag);
      } else {
        el.appendChild(frag);
      }

      if (lastInserted && sel) {
        const nextRange = document.createRange();
        if (lastInserted.nodeType === Node.TEXT_NODE) {
          nextRange.setStart(lastInserted, (lastInserted.nodeValue || '').length);
        } else {
          nextRange.setStartAfter(lastInserted);
        }
        nextRange.collapse(true);
        sel.removeAllRanges();
        sel.addRange(nextRange);
      }
      flushEditorToState(false);
    };

    const handleEditorMouseDown = (e: ReactMouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      const tokenEl = target?.closest?.('[data-ref-token="true"]') as HTMLElement | null;
      if (!tokenEl) return;

      e.preventDefault();
      e.stopPropagation();

      const occ = Number(tokenEl.dataset.occ);
      const currentIndex = Number(tokenEl.dataset.refIndex);
      if (!Number.isFinite(occ) || !Number.isFinite(currentIndex)) return;

      if (popover && popover.occ === occ) {
        setPopover(null);
        return;
      }

      const wrap = wrapRef.current;
      if (!wrap) return;
      const wrapRect = wrap.getBoundingClientRect();
      const tokRect = tokenEl.getBoundingClientRect();
      const scaleX = wrap.offsetWidth > 0 ? wrapRect.width / wrap.offsetWidth : 1;
      const scaleY = wrap.offsetHeight > 0 ? wrapRect.height / wrap.offsetHeight : 1;
      const relLeft = (tokRect.left - wrapRect.left) / (scaleX || 1);
      const relTop = (tokRect.top - wrapRect.top) / (scaleY || 1);
      const relBottom = (tokRect.bottom - wrapRect.top) / (scaleY || 1);
      const clampedLeft = Math.max(0, Math.min(relLeft, Math.max(0, wrap.offsetWidth - 210)));

      setReplaceAll(false);
      setPopover({
        occ,
        currentIndex,
        left: clampedLeft,
        top: relTop > 84 ? relTop - 6 : relBottom + 6,
        placeAbove: relTop > 84,
      });
    };

    const handlePickRef = (nextIndex: number) => {
      if (!popover) return;
      const next = replaceRefTokenInPrompt(value, popover.occ, nextIndex, replaceAll);
      setPopover(null);
      if (next !== value) {
        pendingEchoesRef.current = [];
        onValueChange(next);
      }
    };

    const handleKeyDownInternal = (e: KeyboardEvent<HTMLDivElement>) => {
      if (composingRef.current || isImeEvent(e)) {
        e.stopPropagation();
        return;
      }
      if (popover && e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setPopover(null);
        return;
      }
      if (e.key === 'Backspace' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const el = editorRef.current;
        if (el && handleBackspaceAfterPill(el)) {
          e.preventDefault();
          e.stopPropagation();
          flushEditorToState(false);
          return;
        }
      }
      onKeyDown?.(e);
    };

    return (
      <div ref={wrapRef} className="nc-mention-editor-wrap">
        {domEmpty && placeholder && (
          <div className="nc-mention-placeholder" aria-hidden="true">
            {placeholder}
          </div>
        )}
        <div
          ref={editorRef}
          role="textbox"
          aria-multiline="true"
          aria-label="画面描述提示词"
          contentEditable
          suppressContentEditableWarning
          spellCheck={false}
          className={`${className} nc-mention-editor`}
          onInput={handleInput}
          onCompositionStart={handleCompositionStart}
          onCompositionEnd={handleCompositionEnd}
          onPaste={handlePaste}
          onMouseDown={handleEditorMouseDown}
          onMouseUp={rememberCaret}
          onKeyUp={rememberCaret}
          onKeyDown={handleKeyDownInternal}
        />

        {popover && (
          <div
            ref={popoverRef}
            className={`nc-inline-ref-popover nc-glass nodrag nowheel nopan nokey ${
              popover.placeAbove ? 'is-above' : 'is-below'
            }`}
            role="menu"
            aria-label="切换引用图片"
            style={{ left: popover.left, top: popover.top }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="nc-inline-ref-popover-head">
              <span>切换引用图片</span>
              {matchingOccurrenceCount > 1 && (
                <button
                  type="button"
                  className={`nc-inline-ref-scope-btn ${replaceAll ? 'is-active' : ''}`}
                  data-testid="ref-switch-scope-toggle"
                  onClick={() => setReplaceAll((v) => !v)}
                >
                  {replaceAll
                    ? `替换全部 @图${popover.currentIndex} (${matchingOccurrenceCount})`
                    : '仅换此项'}
                </button>
              )}
            </div>

            {refItems.length === 0 ? (
              <div className="nc-inline-ref-empty">当前节点暂无可切换的参考图</div>
            ) : (
              <div className="nc-inline-ref-list">
                {refItems.map((item) => {
                  const isCurrent = item.index === popover.currentIndex;
                  return (
                    <button
                      key={`${item.nodeId}-${item.assetId || 'none'}-${item.index}`}
                      type="button"
                      role="menuitem"
                      data-switch-ref-index={item.index}
                      className={`nc-inline-ref-option ${isCurrent ? 'is-current' : ''}`}
                      onClick={() => handlePickRef(item.index)}
                    >
                      {item.url ? (
                        <img
                          src={item.url}
                          alt={`图${item.index}`}
                          className="nc-inline-ref-opt-thumb"
                        />
                      ) : (
                        <span className="nc-inline-ref-opt-thumb is-placeholder">
                          <ImageIcon size={12} />
                        </span>
                      )}
                      <span className="nc-inline-ref-opt-meta">
                        <span className="nc-inline-ref-opt-tag">@图{item.index}</span>
                        <span className="nc-inline-ref-opt-title">{item.title}</span>
                      </span>
                      {isCurrent && <Check size={12} className="nc-inline-ref-opt-check" />}
                    </button>
                  );
                })}
              </div>
            )}

            {onAddRefImage && (
              <button
                type="button"
                className="nc-inline-ref-add-btn"
                onClick={() => {
                  setPopover(null);
                  onAddRefImage();
                }}
              >
                <Plus size={11} /> 添加新参考图
              </button>
            )}
          </div>
        )}
      </div>
    );
  }
);
