import { create } from "zustand";
import { desktop, type DesktopUpdate } from "@/lib/desktopApp";

interface UpdateStore {
  /** A new version of the desktop app. */
  app: DesktopUpdate | null;
  /** A new version of the site is ready; this page still runs the old one. */
  pageReady: boolean;
}

export const useUpdateStore = create<UpdateStore>()(() => ({
  app: null,
  pageReady: false,
}));

desktop?.onUpdate?.((app) => useUpdateStore.setState({ app }));
