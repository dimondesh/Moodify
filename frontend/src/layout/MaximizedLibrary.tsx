import { useState, type CSSProperties } from "react";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import LeftSidebar from "./LeftSidebar";

/**
 * The library over the left column and the page. It grows out of the column and
 * shrinks back into it, so it stays mounted until the closing animation ends.
 */
export function MaximizedLibrary({
  isOpen,
  sidebarWidth,
  hasRightPanel,
  onClose,
}: {
  isOpen: boolean;
  /** Width of the left column in px. */
  sidebarWidth: number;
  /** Its size comes from --right-panel-share, set where the panel is resized. */
  hasRightPanel: boolean;
  onClose: () => void;
}) {
  const reducedMotion = useReducedMotion();
  const [isMounted, setIsMounted] = useState(isOpen);

  if (isOpen && !isMounted) setIsMounted(true);
  if (!isOpen && isMounted && reducedMotion) setIsMounted(false);
  if (!isOpen && !isMounted) return null;

  return (
    <div
      inert={!isOpen}
      data-state={isOpen ? "open" : "closed"}
      className={
        reducedMotion
          ? "absolute inset-y-0 left-0 z-30"
          : "library-maximize absolute inset-y-0 left-0 z-30"
      }
      style={
        {
          "--sidebar-width": `${sidebarWidth}px`,
          // The panels share the width without the two 1px handles.
          right: hasRightPanel
            ? "calc((100% - 2px) * var(--right-panel-share, 0) + 1px)"
            : 0,
        } as CSSProperties
      }
      onAnimationEnd={(e) => {
        if (e.target === e.currentTarget && !isOpen) setIsMounted(false);
      }}
    >
      <LeftSidebar variant="maximized" onToggleMaximized={onClose} />
    </div>
  );
}
