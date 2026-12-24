import { Ellipsis } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { BlockAction } from "./BlockActions";

const VIEWPORT_MARGIN_PX = 8;
const GAP_PX = 4;

/** The "⋯" button for the actions a calendar block has no room for, and the menu it opens. */
export function BlockActionsMenu({ blockLabel, actions }: { blockLabel: string; actions: BlockAction[] }) {
  const [open, setOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const closeToButton = () => {
    setOpen(false);
    toggleRef.current?.focus({ preventScroll: true });
  };

  // Under the button, or over it when there is no room below; always within the window.
  useLayoutEffect(() => {
    const toggle = toggleRef.current;
    const menu = menuRef.current;
    if (!open || !toggle || !menu) return;
    const button = toggle.getBoundingClientRect();
    const { width, height } = menu.getBoundingClientRect();
    const below = button.bottom + GAP_PX;
    const fitsBelow = below + height <= window.innerHeight - VIEWPORT_MARGIN_PX;
    menu.style.top = `${Math.max(VIEWPORT_MARGIN_PX, fitsBelow ? below : button.top - GAP_PX - height)}px`;
    menu.style.left = `${Math.max(VIEWPORT_MARGIN_PX, button.right - width)}px`;
    menu.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !toggleRef.current?.contains(target)) close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeToButton();
    };
    // Captured, because the calendar's own buttons stop their pointer events from bubbling this far.
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    // The menu is fixed to the window, so it would be left behind by its block.
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  return (
    <>
      <button
        type="button"
        ref={toggleRef}
        className="calendar-icon-btn"
        aria-label={`More actions for ${blockLabel}`}
        title="More actions"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={() => setOpen((current) => !current)}
      >
        <Ellipsis size={16} aria-hidden="true" />
      </button>
      {open
        && createPortal(
          // Outside the block, which clips what overflows it. React still bubbles these events to the calendar, so they stop here.
          <div
            ref={menuRef}
            id={menuId}
            className="calendar-actions-menu"
            role="group"
            aria-label={`Actions for ${blockLabel}`}
            onPointerDown={(event) => event.stopPropagation()}
            onPointerMove={(event) => event.stopPropagation()}
          >
            {actions.map((action) => (
              <button
                key={action.id}
                type="button"
                disabled={action.disabled}
                aria-label={action.menuAriaLabel}
                onClick={() => {
                  closeToButton();
                  void action.run();
                }}
              >
                {action.icon}
                <span>{action.menuLabel}</span>
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
