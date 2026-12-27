/** Behind Cloudflare and nginx `req.ip` is the proxy, not the visitor. */
export const clientIp = (req) => req.headers["cf-connecting-ip"] || req.ip;
