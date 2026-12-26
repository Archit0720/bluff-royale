import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';

export default function DraggableChatLauncher({
  storageKey,
  className,
  children,
}: {
  storageKey: string;
  className: string;
  children: ReactNode;
}) {
  const [verticalPosition, setVerticalPosition] = useState<number | null>(() => {
    try {
      const saved = Number(localStorage.getItem(storageKey));
      return Number.isFinite(saved) && saved >= 0.05 && saved <= 0.95 ? saved : null;
    } catch {
      return null;
    }
  });
  const drag = useRef<{ pointerId: number; offset: number; origin: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const clickReset = useRef<number | null>(null);

  useEffect(() => () => {
    if (clickReset.current !== null) window.clearTimeout(clickReset.current);
  }, []);

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    const target = event.target;
    if (!(target instanceof Element) || !target.closest('[data-chat-drag-handle]')) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (clickReset.current !== null) window.clearTimeout(clickReset.current);
    suppressClick.current = false;
    const rect = event.currentTarget.getBoundingClientRect();
    drag.current = {
      pointerId: event.pointerId,
      offset: event.clientY - (rect.top + rect.height / 2),
      origin: event.clientY,
      moved: false,
    };
    const handle = target.closest<HTMLElement>('[data-chat-drag-handle]');
    if (handle?.setPointerCapture) handle.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    if (Math.abs(event.clientY - active.origin) > 5) active.moved = true;
    if (!active.moved) return;
    const position = Math.min(0.95, Math.max(0.05, (event.clientY - active.offset) / window.innerHeight));
    setVerticalPosition(position);
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    drag.current = null;
    suppressClick.current = active.moved;
    if (active.moved) {
      clickReset.current = window.setTimeout(() => {
        suppressClick.current = false;
        clickReset.current = null;
      }, 250);
    }
    if (active.moved) {
      const position = Math.min(0.95, Math.max(0.05, (event.clientY - active.offset) / window.innerHeight));
      setVerticalPosition(position);
      try {
        localStorage.setItem(storageKey, String(position));
      } catch {
        // The launcher remains movable when storage is unavailable.
      }
    }
  }

  return (
    <div
      className={className}
      style={verticalPosition === null ? undefined : { top: `${verticalPosition * 100}%`, transform: 'translateY(-50%)' }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onClickCapture={(event) => {
        if (!suppressClick.current) return;
        suppressClick.current = false;
        if (clickReset.current !== null) window.clearTimeout(clickReset.current);
        clickReset.current = null;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      {children}
    </div>
  );
}
