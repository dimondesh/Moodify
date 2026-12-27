"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { usePlatform } from "@/lib/platform";

export interface Panel {
  id: "mac" | "windows" | "android" | "web" | "iphone";
  name: string;
  note: string;
  /** What the button does, or why there is none yet. */
  action: ReactNode;
  steps?: { title: string; list: string[] }[];
}

/** The wave of the logo (public/logo.svg) as one line, in the logo's own units, so that it can be drawn. */
const WAVE =
  "M109 268H141Q153 268 154.5 256L159 177A9.5 9.5 0 0 1 177.5 175L201 311A9.5 9.5 0 0 0 220 311L241.5 138A10 10 0 0 1 261.5 138L280 361A10 10 0 0 0 300 361L321 217A9.5 9.5 0 0 1 340 216L348 256Q351 268 363 268H391";

/** Around the point given: the middle of the device's screen. */
const wave = (x: number, y: number) => (
  <path className="wave" d={WAVE} pathLength={1} transform={`translate(${x} ${y}) scale(0.19) translate(-250 -249)`} />
);

/** Line drawings in the manner of the logo: a thin outline with the wave in it. */
const DRAWINGS: Record<Panel["id"], ReactNode> = {
  mac: (
    <>
      <rect x="26" y="26" width="148" height="98" rx="9" />
      <path d="M8 138h184" />
      {wave(100, 75)}
    </>
  ),
  windows: (
    <>
      <rect x="18" y="18" width="164" height="104" rx="6" />
      <path d="M100 122v26M66 148h68" />
      {wave(100, 70)}
    </>
  ),
  android: (
    <>
      <rect x="62" y="8" width="76" height="150" rx="14" />
      <circle cx="100" cy="21" r="2.5" />
      {wave(100, 85)}
    </>
  ),
  web: (
    <>
      <rect x="18" y="20" width="164" height="122" rx="9" />
      <path d="M18 46h164M32 33h.1M43 33h.1M54 33h.1" />
      {wave(100, 94)}
    </>
  ),
  iphone: (
    <>
      <rect x="62" y="8" width="76" height="150" rx="19" />
      <path d="M90 21h20" />
      {wave(100, 85)}
    </>
  ),
};

/** Tall panels, one of them open: at first the one for this device. */
export function Downloads({ panels }: { panels: Panel[] }) {
  const platform = usePlatform();
  const [chosen, setOpen] = useState<Panel["id"]>();
  const open = chosen ?? platform;
  // A mouse on its way across opens nothing.
  const rest = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(rest.current), []);

  return (
    <div className="panels">
      {panels.map(({ id, name, note, action, steps }) => {
        const active = id === open;
        return (
          <section
            key={id}
            className={`panel panel-${id}`}
            data-open={active || undefined}
            onPointerEnter={(e) => {
              if (e.pointerType === "mouse") rest.current = setTimeout(() => setOpen(id), 120);
            }}
            onPointerLeave={() => clearTimeout(rest.current)}
          >
            <h3>
              <button type="button" aria-expanded={active} aria-controls={`panel-${id}`} onClick={() => setOpen(id)}>
                {name}
              </button>
            </h3>
            <svg viewBox="0 0 200 166" aria-hidden>
              {DRAWINGS[id]}
            </svg>
            <div className="panel-body" id={`panel-${id}`} inert={!active}>
              <div>
                <p>{note}</p>
                {steps?.map(({ title, list }) => (
                  <details key={title} name={`steps-${id}`}>
                    <summary>{title}</summary>
                    <ol>
                      {list.map((step) => (
                        <li key={step}>{step}</li>
                      ))}
                    </ol>
                  </details>
                ))}
                {action}
              </div>
            </div>
          </section>
        );
      })}
    </div>
  );
}
