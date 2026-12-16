import { create } from 'zustand';

export type ToastKind = 'info' | 'error';

export interface ToastItem {
  id: number;
  message: string;
  kind: ToastKind;
  action?: ToastAction;
}

export interface ToastAction {
  label: string;
  run: () => void;
}

interface ToastStore {
  toasts: ToastItem[];
  show: (message: string, kind?: ToastKind, action?: ToastAction) => void;
  dismiss: (id: number) => void;
}

const DURATION_MS = 3000;
/** Longer when there is something to tap. */
const ACTION_DURATION_MS = 6000;
let nextId = 1;

/** Minimal toasts (the web uses react-hot-toast); rendered by <Toaster />. */
export const useToastStore = create<ToastStore>()((set, get) => ({
  toasts: [],
  show: (message, kind = 'info', action) => {
    // Same message already on screen (e.g. repeated play taps): don't stack it.
    // One with an action replaces it instead, so the action is the latest one.
    if (!action && get().toasts.some((t) => t.message === message)) return;
    const id = nextId++;
    set((s) => ({
      toasts: [...s.toasts.filter((t) => t.message !== message).slice(-2), { id, message, kind, action }],
    }));
    setTimeout(() => get().dismiss(id), action ? ACTION_DURATION_MS : DURATION_MS);
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

export const toast = {
  show: (message: string, action?: ToastAction) =>
    useToastStore.getState().show(message, 'info', action),
  error: (message: string) => useToastStore.getState().show(message, 'error'),
};
