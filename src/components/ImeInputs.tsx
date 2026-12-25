import {
  forwardRef,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  type ChangeEvent,
  type CompositionEvent,
  type FocusEvent,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type TextareaHTMLAttributes,
} from 'react';

export function isImeEvent(e: {
  nativeEvent?: Event & { isComposing?: boolean; keyCode?: number };
  isComposing?: boolean;
  keyCode?: number;
}): boolean {
  const native = e.nativeEvent;
  return Boolean(
    e.isComposing ||
      native?.isComposing ||
      e.keyCode === 229 ||
      native?.keyCode === 229
  );
}

interface ImeInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'defaultValue' | 'onChange'> {
  value: string;
  onValueChange: (nextValue: string) => void;
}

/**
 * Windows TSF / Chinese IME-safe single-line input.
 * Keeps the DOM element uncontrolled during active IME composition so parent store / ReactFlow
 * re-renders never interrupt preedit buffers or cause duplicate letters on Windows Chromium.
 */
export const ImeInput = forwardRef<HTMLInputElement, ImeInputProps>(function ImeInput(
  {
    value,
    onValueChange,
    onCompositionStart,
    onCompositionEnd,
    onBlur,
    onKeyDown,
    ...rest
  },
  forwardedRef
) {
  const innerRef = useRef<HTMLInputElement | null>(null);
  const composingRef = useRef(false);
  const lastCommittedRef = useRef(value);

  useImperativeHandle(forwardedRef, () => innerRef.current as HTMLInputElement);

  useLayoutEffect(() => {
    const el = innerRef.current;
    if (!el || composingRef.current) return;
    if (el.value !== value) {
      el.value = value;
    }
    lastCommittedRef.current = value;
  }, [value]);

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (composingRef.current || isImeEvent(e)) return;
    const next = e.target.value;
    lastCommittedRef.current = next;
    onValueChange(next);
  };

  const handleCompositionStart = (e: CompositionEvent<HTMLInputElement>) => {
    composingRef.current = true;
    onCompositionStart?.(e);
  };

  const handleCompositionEnd = (e: CompositionEvent<HTMLInputElement>) => {
    composingRef.current = false;
    const next = e.currentTarget.value;
    if (next !== lastCommittedRef.current) {
      lastCommittedRef.current = next;
      onValueChange(next);
    }
    onCompositionEnd?.(e);
  };

  const handleBlur = (e: FocusEvent<HTMLInputElement>) => {
    if (composingRef.current) {
      composingRef.current = false;
    }
    const next = e.currentTarget.value;
    if (next !== lastCommittedRef.current) {
      lastCommittedRef.current = next;
      onValueChange(next);
    }
    onBlur?.(e);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (composingRef.current || isImeEvent(e)) {
      e.stopPropagation();
      return;
    }
    onKeyDown?.(e);
  };

  return (
    <input
      ref={innerRef}
      defaultValue={value}
      onChange={handleChange}
      onCompositionStart={handleCompositionStart}
      onCompositionEnd={handleCompositionEnd}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
      {...rest}
    />
  );
});

interface ImeTextareaProps
  extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'defaultValue' | 'onChange'> {
  value: string;
  onValueChange: (nextValue: string) => void;
}

/**
 * Windows TSF / Chinese IME-safe textarea.
 * Defers React/Zustand synchronization until IME composition finishes so Chromium on Windows
 * never splits or duplicates pinyin characters inside ReactFlow nodes.
 */
export const ImeTextarea = forwardRef<HTMLTextAreaElement, ImeTextareaProps>(function ImeTextarea(
  {
    value,
    onValueChange,
    onCompositionStart,
    onCompositionEnd,
    onBlur,
    onKeyDown,
    ...rest
  },
  forwardedRef
) {
  const innerRef = useRef<HTMLTextAreaElement | null>(null);
  const composingRef = useRef(false);
  const lastCommittedRef = useRef(value);

  useImperativeHandle(forwardedRef, () => innerRef.current as HTMLTextAreaElement);

  useLayoutEffect(() => {
    const el = innerRef.current;
    if (!el || composingRef.current) return;
    if (el.value !== value) {
      el.value = value;
    }
    lastCommittedRef.current = value;
  }, [value]);

  const handleChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    if (composingRef.current || isImeEvent(e)) return;
    const next = e.target.value;
    lastCommittedRef.current = next;
    onValueChange(next);
  };

  const handleCompositionStart = (e: CompositionEvent<HTMLTextAreaElement>) => {
    composingRef.current = true;
    onCompositionStart?.(e);
  };

  const handleCompositionEnd = (e: CompositionEvent<HTMLTextAreaElement>) => {
    composingRef.current = false;
    const next = e.currentTarget.value;
    if (next !== lastCommittedRef.current) {
      lastCommittedRef.current = next;
      onValueChange(next);
    }
    onCompositionEnd?.(e);
  };

  const handleBlur = (e: FocusEvent<HTMLTextAreaElement>) => {
    if (composingRef.current) {
      composingRef.current = false;
    }
    const next = e.currentTarget.value;
    if (next !== lastCommittedRef.current) {
      lastCommittedRef.current = next;
      onValueChange(next);
    }
    onBlur?.(e);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (composingRef.current || isImeEvent(e)) {
      e.stopPropagation();
      return;
    }
    onKeyDown?.(e);
  };

  return (
    <textarea
      ref={innerRef}
      defaultValue={value}
      onChange={handleChange}
      onCompositionStart={handleCompositionStart}
      onCompositionEnd={handleCompositionEnd}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
      {...rest}
    />
  );
});
