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
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { Check, Image as ImageIcon, Plus } from 'lucide-react';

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

function serializeEditorDom(root: HTMLElement): string {
  let out = '';
  const walk = (node: Node, isRoot = false) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += (node.nodeValue || '').replace(/\u200B/g, '');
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
      out += '\n';
      return;
    }
    const isBlock = !isRoot && (el.tagName === 'DIV' || el.tagName === 'P');
    if (isBlock && out.length > 0 && !out.endsWith('\n')) {
      out += '\n';
    }
    for (const child of Array.from(el.childNodes)) {
      walk(child, false);
    }
  };
  walk(root, true);
  // Strip single trailing browser sentinel newline caused by contenteditable <br>
  if (out.endsWith('\n') && root.lastChild && (root.lastChild as HTMLElement).tagName === 'BR') {
    const rawWithoutSentinel = out.slice(0, -1);
    if (!rawWithoutSentinel.endsWith('\n')) {
      // keep explicit trailing newline only when user pressed Enter
    }
  }
  return out;
}

function getPlainTextCaretOffset(root: HTMLElement): number | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.endContainer)) return null;

  let offset = 0;
  let found = false;
  const walk = (node: Node) => {
    if (found) return;
    if (node === range.endContainer) {
      if (node.nodeType === Node.TEXT_NODE) {
        offset += (node.nodeValue || '').slice(0, range.endOffset).replace(/\u200B/g, '').length;
        found = true;
        return;
      }
      const children = Array.from(node.childNodes);
      for (let i = 0; i < Math.min(range.endOffset, children.length); i += 1) {
        measureSubtree(children[i]);
      }
      found = true;
      return;
    }
    if (node.nodeType === Node.TEXT_NODE) {
      offset += (node.nodeValue || '').replace(/\u200B/g, '').length;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    if (el.dataset.refToken === 'true') {
      if (el.contains(range.endContainer)) {
        found = true;
        return;
      }
      offset += `@图${el.dataset.refIndex || ''}`.length;
      return;
    }
    if (el.tagName === 'BR') {
      offset += 1;
      return;
    }
    for (const child of Array.from(el.childNodes)) {
      walk(child);
      if (found) return;
    }
  };

  const measureSubtree = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      offset += (node.nodeValue || '').replace(/\u200B/g, '').length;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    if (el.dataset.refToken === 'true') {
      offset += `@图${el.dataset.refIndex || ''}`.length;
      return;
    }
    if (el.tagName === 'BR') {
      offset += 1;
      return;
    }
    for (const child of Array.from(el.childNodes)) {
      measureSubtree(child);
    }
  };

  walk(root);
  return found ? offset : null;
}

function setPlainTextCaretOffset(root: HTMLElement, targetOffset: number) {
  const sel = window.getSelection();
  if (!sel) return;
  const clamped = Math.max(0, targetOffset);
  let remaining = clamped;
  const range = document.createRange();
  let placed = false;

  const children = Array.from(root.childNodes);
  for (let i = 0; i < children.length; i += 1) {
    const child = children[i];
    if (child.nodeType === Node.TEXT_NODE) {
      const len = (child.nodeValue || '').length;
      if (remaining <= len) {
        range.setStart(child, remaining);
        range.collapse(true);
        placed = true;
        break;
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
          break;
        }
        if (remaining === len) {
          range.setStartAfter(el);
          range.collapse(true);
          placed = true;
          break;
        }
        remaining -= len;
      } else if (el.tagName === 'BR') {
        if (remaining <= 1) {
          range.setStartAfter(el);
          range.collapse(true);
          placed = true;
          break;
        }
        remaining -= 1;
      }
    }
  }

  if (!placed) {
    range.selectNodeContents(root);
    range.collapse(false);
  }
  sel.removeAllRanges();
  sel.addRange(range);
}

function createInlineTokenSpan(
  indexNum: number,
  occIndex: number,
  refItem: MentionRefOption | undefined,
  activeOcc: number | null
): HTMLSpanElement {
  const span = document.createElement('span');
  span.className = `nc-inline-ref-pill${refItem ? '' : ' is-missing'}${
    activeOcc === occIndex ? ' is-open' : ''
  }`;
  span.contentEditable = 'false';
  span.dataset.refToken = 'true';
  span.dataset.refIndex = String(indexNum);
  span.dataset.occ = String(occIndex);
  span.title = refItem
    ? `${refItem.title}（点击快速切换引用图片）`
    : `未绑定 @图${indexNum}（点击切换为已有图片）`;

  if (refItem?.url) {
    const img = document.createElement('img');
    img.className = 'nc-inline-ref-thumb';
    img.src = refItem.url;
    img.alt = '';
    img.draggable = false;
    span.appendChild(img);
  }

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

  root.replaceChildren(frag);
}

function hasRawTokenTextNode(root: HTMLElement): boolean {
  for (const child of Array.from(root.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE && /@图[1-9]\d*/.test(child.nodeValue || '')) {
      return true;
    }
    if (
      child.nodeType === Node.ELEMENT_NODE &&
      (child as HTMLElement).dataset.refToken !== 'true' &&
      (child as HTMLElement).tagName !== 'BR'
    ) {
      return true;
    }
  }
  return false;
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
    const lastRenderedValueRef = useRef<string>('');
    const lastRefSigRef = useRef<string>('');

    const [popover, setPopover] = useState<ActivePopoverState | null>(null);
    const [replaceAll, setReplaceAll] = useState(false);

    const refMap = useMemo(() => {
      const m = new Map<number, MentionRefOption>();
      for (const item of refItems) {
        m.set(item.index, item);
      }
      return m;
    }, [refItems]);

    const refSignature = useMemo(
      () => refItems.map((r) => `${r.index}:${r.url || ''}:${r.title}`).join('|'),
      [refItems]
    );

    const activeOcc = popover ? popover.occ : null;

    // Count how many times the currently clicked @图N appears in the prompt
    const matchingOccurrenceCount = useMemo(() => {
      if (!popover) return 0;
      let count = 0;
      for (const m of String(value || '').matchAll(/@图([1-9]\d*)/g)) {
        if (Number(m[1]) === popover.currentIndex) count += 1;
      }
      return count;
    }, [value, popover]);

    // Keep DOM synchronized whenever `value`, `refItems`, or active pill state changes externally
    useEffect(() => {
      const el = editorRef.current;
      if (!el || composingRef.current) return;
      const currentDomText = serializeEditorDom(el);
      const needsRewrite =
        currentDomText !== value ||
        lastRefSigRef.current !== refSignature ||
        lastRenderedValueRef.current !== value;

      if (needsRewrite) {
        const isFocused = document.activeElement === el;
        const savedCaret = isFocused ? getPlainTextCaretOffset(el) : null;
        renderValueIntoEditor(el, value, refMap, activeOcc);
        lastRenderedValueRef.current = value;
        lastRefSigRef.current = refSignature;
        if (isFocused && savedCaret !== null) {
          setPlainTextCaretOffset(el, Math.min(savedCaret, value.length));
        }
      } else {
        // Lightweight active-class sync without disturbing DOM/caret
        el.querySelectorAll<HTMLElement>('[data-ref-token="true"]').forEach((span) => {
          const isMatch = activeOcc !== null && Number(span.dataset.occ) === activeOcc;
          span.classList.toggle('is-open', isMatch);
        });
      }
    }, [value, refMap, refSignature, activeOcc]);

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
      if (!el) return;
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
          const current = value || '';
          const el = editorRef.current;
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

    const flushEditorToState = useCallback(
      (forceNormalize = false) => {
        const el = editorRef.current;
        if (!el) return;
        const nextText = serializeEditorDom(el);
        const caret = getPlainTextCaretOffset(el);
        if (caret !== null) lastCaretRef.current = caret;

        if (forceNormalize || hasRawTokenTextNode(el)) {
          renderValueIntoEditor(el, nextText, refMap, null);
          lastRenderedValueRef.current = nextText;
          if (caret !== null) {
            setPlainTextCaretOffset(el, Math.min(caret, nextText.length));
          }
        } else {
          lastRenderedValueRef.current = nextText;
        }
        if (nextText !== value) {
          onValueChange(nextText);
        }
      },
      [value, onValueChange, refMap]
    );

    const handleInput = () => {
      if (composingRef.current) return;
      flushEditorToState(false);
    };

    const handleCompositionStart = () => {
      composingRef.current = true;
    };

    const handleCompositionEnd = (_e: CompositionEvent<HTMLDivElement>) => {
      composingRef.current = false;
      flushEditorToState(true);
    };

    const handlePaste = (e: ClipboardEvent<HTMLDivElement>) => {
      e.preventDefault();
      const plain = e.clipboardData.getData('text/plain');
      if (!plain) return;
      const el = editorRef.current;
      if (!el) return;
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && el.contains(sel.getRangeAt(0).commonAncestorContainer)) {
        const range = sel.getRangeAt(0);
        range.deleteContents();
        const textNode = document.createTextNode(plain);
        range.insertNode(textNode);
        range.setStartAfter(textNode);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
      } else {
        el.appendChild(document.createTextNode(plain));
      }
      flushEditorToState(true);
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

      // Toggle closed if clicking the same active token
      if (popover && popover.occ === occ) {
        setPopover(null);
        return;
      }

      const wrap = wrapRef.current;
      if (!wrap) return;
      const wrapRect = wrap.getBoundingClientRect();
      const tokRect = tokenEl.getBoundingClientRect();
      // Account for React Flow canvas zoom scale cleanly by computing relative ratios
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
        onValueChange(next);
      }
    };

    const handleKeyDownInternal = (e: KeyboardEvent<HTMLDivElement>) => {
      if (popover && e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setPopover(null);
        return;
      }
      onKeyDown?.(e);
    };

    const isEmpty = !value;

    return (
      <div ref={wrapRef} className="nc-mention-editor-wrap">
        <div
          ref={editorRef}
          role="textbox"
          aria-multiline="true"
          aria-label="画面描述提示词"
          contentEditable
          suppressContentEditableWarning
          spellCheck={false}
          data-placeholder={placeholder}
          className={`${className} nc-mention-editor ${isEmpty ? 'is-empty' : ''}`}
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
