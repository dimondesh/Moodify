/**
 * Who talks to whom in a deck: WebDeck (page) commands the worklet and the
 * worker; the worker decodes and sends PCM straight to the worklet, which asks
 * it for another place in the track. `gen` grows with every load and seek:
 * whatever carries an older one is out of date. PCM carries the `gen` of the
 * load or jump it was decoded for (`place`): a seek inside the ring keeps it.
 */
export type ToWorklet =
  | { type: "pcm"; port: MessagePort }
  | { type: "load"; gen: number }
  | { type: "opened"; gen: number; frames: number }
  | { type: "seek"; gen: number; frame: number }
  /** `at`: context frame to start on; null: now. */
  | { type: "play"; at: number | null }
  | { type: "pause" }
  | { type: "rate"; rate: number; preservesPitch: boolean }
  | { type: "unload" };

export type FromWorklet =
  | {
      type: "position";
      gen: number;
      /** Context time at which the sound is at `frame`. */
      time: number;
      frame: number;
      /** Media seconds per second it moves at (0: not moving). */
      rate: number;
      buffering: boolean;
    }
  | { type: "ended"; gen: number };

export type ToWorker =
  | { type: "init"; port: MessagePort; sampleRate: number; offlineCache: string }
  | { type: "open"; gen: number; url: string }
  | { type: "close" };

export type FromWorker =
  | { type: "opened"; gen: number; frames: number }
  | { type: "error"; gen: number; message: string }
  /** Downloaded up to here (seconds); null: all of it. */
  | { type: "downloaded"; gen: number; to: number | null };

/** Worker → worklet. */
export type PcmMessage =
  | { place: number; left: Float32Array; right: Float32Array }
  | { place: number; eos: true };

/** Worklet → worker: `jump`: decode from `frame` on; else just where the sound is. */
export type PcmRequest = { place: number; frame: number; jump: boolean };

/** Before the URL of a downloaded file: it is read from Cache Storage. */
export const OFFLINE_PREFIX = "offline:";
