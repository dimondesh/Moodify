import type { ComponentProps, ReactNode } from "react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { cn } from "@/lib/utils";

/** The seek bar's time uses it too: it follows the cursor, Radix can't. */
const TOOLTIP_SURFACE = "rounded-md bg-zinc-800 text-white shadow-lg";

/** Around the app: moving between buttons shows the next tooltip at once. */
function TooltipProvider(
  props: ComponentProps<typeof TooltipPrimitive.Provider>,
) {
  return <TooltipPrimitive.Provider delayDuration={300} {...props} />;
}

/**
 * Tooltip over a button. The button keeps its own aria-label. With a menu or
 * popover button, wrap its trigger and not the whole menu, or hovering the open
 * menu would show the tooltip.
 */
function Tooltip({
  content,
  className,
  side,
  triggerClassName,
  children,
}: {
  content: ReactNode;
  className?: string;
  side?: "top" | "right" | "bottom" | "left";
  /** For the span around the children. */
  triggerClassName?: string;
  children: ReactNode;
}) {
  return (
    <TooltipPrimitive.Root disableHoverableContent>
      <TooltipPrimitive.Trigger
        asChild
        // Only for the keyboard: a closing menu gives focus back to its button.
        onFocus={(e) => {
          if (!e.target.matches(":focus-visible")) e.preventDefault();
        }}
      >
        {/* Disabled buttons get no pointer events, the span around them does. */}
        <span className={cn("inline-flex shrink-0", triggerClassName)}>{children}</span>
      </TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          sideOffset={4}
          collisionPadding={8}
          className={cn(
            TOOLTIP_SURFACE,
            "pointer-events-none z-50 max-w-64 px-2 py-1 text-xs animate-in fade-in-0 duration-100",
            className,
          )}
        >
          {content}
          <TooltipPrimitive.Arrow
            width={10}
            height={5}
            className="fill-zinc-800"
          />
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

export { Tooltip, TooltipProvider, TOOLTIP_SURFACE };
