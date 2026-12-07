/**
 * Wires @moodify/shared to the app. Imported first by the root layout, before
 * any store hydrates or any request goes out. Order matters: storage, i18n, API.
 */
import './storage';
import './i18n';
import './api';
