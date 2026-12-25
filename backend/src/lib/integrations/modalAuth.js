import axios from "axios";

// The analyzer and embedding services on Modal (modal/services_app.py) take the
// secret in a header. Import this file wherever they are called.
axios.interceptors.request.use((config) => {
  const secret = process.env.MODAL_DEMUCS_SECRET;
  if (secret && /^https:\/\/[^/]+\.modal\.run(\/|$)/.test(config.url || "")) {
    config.headers.set("x-modal-secret", secret);
  }
  return config;
});
