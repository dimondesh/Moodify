"use client";

import { useSyncExternalStore } from "react";
import { detect, type Platform } from "@/lib/platform";
import { PLAYER } from "@/lib/site";

const never = () => () => {};

export function PrimaryDownload({
  mac,
  android,
  labels,
}: {
  mac?: string;
  android?: string;
  labels: Record<"mac" | "android" | "web" | "all", string>;
}) {
  const platform = useSyncExternalStore<Platform>(never, detect, () => "web");
  const system = platform === "mac" || platform === "android" ? platform : null;
  const file = system === "mac" ? mac : system === "android" ? android : undefined;
  // Only where there is something to get: a file, or how to add the player to an iPhone.
  const more = platform === "iphone" || (!system && Boolean(mac || android));
  return (
    <>
      {file && system ? (
        <a className="button" href={file}>
          {labels[system]}
        </a>
      ) : null}
      <a key={file ? "second" : "first"} className={file ? "button button-quiet" : "button"} href={PLAYER}>
        {labels.web}
      </a>
      {more ? (
        <a className="button button-quiet" href="#download">
          {labels.all}
        </a>
      ) : null}
    </>
  );
}
