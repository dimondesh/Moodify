/**
 * The part of Web Audio the engine uses, as both platforms have it: the
 * browser's (frontend, the desktop app) and react-native-audio-api (mobile).
 * Structural, so neither the DOM types nor the native package are needed here.
 */
export interface GraphParam {
  value: number;
  setValueAtTime(value: number, time: number): unknown;
  linearRampToValueAtTime(value: number, time: number): unknown;
  exponentialRampToValueAtTime(value: number, time: number): unknown;
  setTargetAtTime(value: number, time: number, timeConstant: number): unknown;
  cancelScheduledValues(time: number): unknown;
  cancelAndHoldAtTime(time: number): unknown;
}

/* eslint-disable @typescript-eslint/no-explicit-any -- each platform's nodes only connect to their own */
export interface GraphNode {
  connect(destination: any): unknown;
  disconnect(destination?: any): void;
}

export interface GraphGain extends GraphNode {
  readonly gain: GraphParam;
}

export interface GraphFilter extends GraphNode {
  type: any;
  readonly frequency: GraphParam;
  readonly Q: GraphParam;
  readonly gain: GraphParam;
}

export interface GraphAnalyser extends GraphNode {
  fftSize: number;
  smoothingTimeConstant: number;
  getFloatTimeDomainData(array: any): void;
  getByteTimeDomainData(array: any): void;
}

export interface GraphConvolver extends GraphNode {
  buffer: any;
}

export interface GraphContext {
  readonly currentTime: number;
  readonly state: string;
  readonly destination: any;
  createGain(): GraphGain;
  createBiquadFilter(): GraphFilter;
  createAnalyser(): GraphAnalyser;
  createConvolver(): GraphConvolver;
  resume(): Promise<unknown>;
  suspend(): Promise<unknown>;
}
/* eslint-enable @typescript-eslint/no-explicit-any */
