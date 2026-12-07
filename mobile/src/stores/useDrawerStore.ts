import { create } from 'zustand';

/** The account menu that slides in from the right (components/AccountDrawer). */
export const useDrawerStore = create(() => ({ open: false }));

export const openDrawer = () => useDrawerStore.setState({ open: true });
export const closeDrawer = () => useDrawerStore.setState({ open: false });
