import path from "node:path";
import type { NextConfig } from "next";

/** Plain files for nginx: the server has too little memory for one more Node process. */
const config: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  turbopack: { root: path.resolve(import.meta.dirname) },
};

export default config;
