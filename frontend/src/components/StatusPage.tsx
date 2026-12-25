import type { LucideIcon } from "lucide-react";

/** A whole page that only says why there is nothing to show: 401, 404. */
export function StatusPage({
  icon: Icon,
  code,
  title,
  description,
  children,
}: {
  icon: LucideIcon;
  code: number;
  title: string;
  description: string;
  /** The ways out, as buttons. */
  children: React.ReactNode;
}) {
  return (
    <div className="flex h-full min-h-[70vh] items-center justify-center bg-neutral-900">
      <div className="space-y-8 px-4 text-center">
        <div className="flex animate-bounce justify-center">
          <Icon className="h-24 w-24 text-violet-500" />
        </div>
        <div className="space-y-4">
          <h1 className="text-7xl font-bold text-white">{code}</h1>
          <h2 className="text-2xl font-semibold text-white">{title}</h2>
          <p className="mx-auto max-w-md text-neutral-400">{description}</p>
        </div>
        <div className="mt-8 flex flex-col items-center justify-center gap-4 sm:flex-row">
          {children}
        </div>
      </div>
    </div>
  );
}
