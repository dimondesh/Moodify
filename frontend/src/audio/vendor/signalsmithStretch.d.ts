export interface StretchModule {
  HEAPF32?: Float32Array;
  HEAP8: Int8Array;
  _main(): void;
  _configure(channels: number, block: number, interval: number, split: boolean): void;
  _reset(): void;
  _inputLatency(): number;
  _outputLatency(): number;
  /** Pointer to the input channels, then the output ones, `length` floats each. */
  _setBuffers(channels: number, length: number): number;
  _seek(inputSamples: number, rate: number): void;
  _process(inputSamples: number, outputSamples: number): void;
}
export default function createSignalsmithStretch(): Promise<StretchModule>;
