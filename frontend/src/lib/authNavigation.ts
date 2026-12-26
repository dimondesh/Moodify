import type { AuthUser } from "@/stores/useAuthStore";
import { pendingInvite } from "@/lib/pendingInvite";

export function getPostAuthPath(
  user: Pick<AuthUser, "requiresOnboarding"> | null,
): string {
  if (user?.requiresOnboarding) return "/onboarding";
  return pendingInvite() ?? "/";
}
