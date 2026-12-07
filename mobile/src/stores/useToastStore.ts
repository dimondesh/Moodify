import { create } from 'zustand';

export type ToastKind = 'info' | 'error';

export interface ToastItem {
  id: number;
  message: string;
  kind: ToastKind;
}

interface ToastStore {
  toasts: ToastItem[];
  show: (message: string, kind?: ToastKind) => void;
  dismiss: (id: number) => void;
}

const DURATION_MS = 3000;
let nextId = 1;

/** Minimal toasts (the web uses react-hot-toast); rendered by <Toaster />. */
export const useToastStore = create<ToastStore>()((set, get) => ({
  toasts: [],
  show: (message, kind = 'info') => {
    // Same message already on screen (e.g. repeated play taps): don't stack it.
    if (get().toasts.some((t) => t.message === message)) return;
    const id = nextId++;
    set((s) => ({ toasts: [...s.toasts.slice(-2), { id, message, kind }] }));
    setTimeout(() => get().dismiss(id), DURATION_MS);
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

export const toast = {
  show: (message: string) => useToastStore.getState().show(message, 'info'),
  error: (message: string) => useToastStore.getState().show(message, 'error'),
};
