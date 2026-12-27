"use client";

import { usePlatform } from "@/lib/platform";
import { PLAYER } from "@/lib/site";

interface Files {
  mac?: string;
  windows?: string;
  android?: string;
}

/** The file for this device, if there is one. */
function useFile(files: Files) {
  const platform = usePlatform();
  const system = platform === "mac" || platform === "windows" || platform === "android" ? platform : null;
  const url = system ? files[system] : undefined;
  return { platform, file: system && url ? { system, url } : null };
}

export function PrimaryDownload({
  labels,
  all = "#download",
  ...files
}: Files & {
  /** Where every file is. */
  all?: string;
  labels: Record<"mac" | "windows" | "android" | "web" | "all", string>;
}) {
  const { platform, file } = useFile(files);
  // Only where there is something to get: a file, or how to add the player to an iPhone.
  const more = platform === "iphone" || (!file && Boolean(files.mac || files.windows || files.android));
  return (
    <>
      {file ? (
        <a className="button" href={file.url}>
          {labels[file.system]}
        </a>
      ) : null}
      <a key={file ? "second" : "first"} className={file ? "button button-quiet" : "button"} href={PLAYER}>
        {labels.web}
      </a>
      {more ? (
        <a className="button button-quiet" href={all}>
          {labels.all}
        </a>
      ) : null}
    </>
  );
}

/** The header's button: the file for this device at once, or the web player where there is no app. */
export function BarDownload({ labels, ...files }: Files & { labels: Record<"download" | "web", string> }) {
  const { file } = useFile(files);
  return (
    <a className="bar-download" href={file?.url ?? PLAYER}>
      {file ? (
        <svg viewBox="0 0 20 20" aria-hidden>
          <path d="M10 3v9.5M5.75 8.5 10 12.75l4.25-4.25M4 17h12" />
        </svg>
      ) : null}
      {file ? labels.download : labels.web}
    </a>
  );
}
