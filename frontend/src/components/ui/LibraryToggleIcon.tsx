import { useEffect, useState } from "react";
import { PlusCircle } from "lucide-react";
import CheckedIcon from "@/components/ui/checkedIcon";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { cn } from "@/lib/utils";

interface LibraryToggleIconProps {
  checked: boolean;
  /** Set once the user clicked: only their own add pops, not data loading. */
  armed: boolean;
  /** Changing it (e.g. next song) swaps the icon without the pop. */
  resetKey?: string;
  className?: string;
  checkedClassName?: string;
  uncheckedClassName?: string;
}

/** "In library" check with the same pop + ripple as a finished download. */
export function LibraryToggleIcon({
  checked,
  armed,
  resetKey,
  className,
  checkedClassName = "text-[#8b5cf6]",
  uncheckedClassName = "text-white/80 group-hover:text-white transition-colors",
}: LibraryToggleIconProps) {
  const reducedMotion = useReducedMotion();
  const [prev, setPrev] = useState({ checked, resetKey });
  const [celebrate, setCelebrate] = useState(false);

  if (prev.checked !== checked || prev.resetKey !== resetKey) {
    setPrev({ checked, resetKey });
    setCelebrate(
      armed && checked && !prev.checked && prev.resetKey === resetKey,
    );
  }

  useEffect(() => {
    if (!celebrate) return;
    const timer = setTimeout(() => setCelebrate(false), 650);
    return () => clearTimeout(timer);
  }, [celebrate]);

  const animate = celebrate && !reducedMotion;

  if (!checked) {
    return <PlusCircle className={cn(className, uncheckedClassName)} />;
  }
  return (
    <span className="relative inline-flex">
      {animate && (
        <span className="absolute inset-0 rounded-full bg-[#8b5cf6] animate-download-ripple pointer-events-none" />
      )}
      <CheckedIcon
        className={cn(
          className,
          checkedClassName,
          animate && "animate-download-pop",
        )}
      />
    </span>
  );
}
