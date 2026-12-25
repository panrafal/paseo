export interface AudioEngineCallbacks {
  onCaptureData(pcm: Uint8Array): void;
  onVolumeLevel(level: number): void;
  onInterruption?(): void;
  onCaptureAvailabilityChange?(available: boolean): void;
}

export interface AudioPlaybackSource {
  arrayBuffer(): Promise<ArrayBuffer>;
  size: number;
  type: string;
}

export interface StopCaptureOptions {
  /** Deliver everything spoken before the call instead of dropping what is still on its way. */
  flush?: boolean;
}

/**
 * How long a flushing stop keeps the microphone open. A spoken word reaches us only once the
 * device's latency has passed and the platform has filled its buffer (128 ms on iOS).
 */
export const CAPTURE_TAIL_MS = 300;

export interface AudioEngine {
  initialize(): Promise<void>;
  destroy(): Promise<void>;

  startCapture(): Promise<void>;
  stopCapture(options?: StopCaptureOptions): Promise<void>;
  toggleMute(): boolean;
  isMuted(): boolean;

  play(audio: AudioPlaybackSource, signal?: AbortSignal): Promise<number>;
  stop(): void;
  clearQueue(): void;
  isPlaying(): boolean;
}

export interface AudioEngineOptions {
  traceLabel?: string;
  captureMode?: "conversation" | "dictation";
}

export type AudioCaptureStartFailure =
  | "permissionDenied"
  | "insecureContext"
  | "unsupported"
  | "noMicrophone"
  | "startFailed";

export class AudioCaptureStartError extends Error {
  constructor(
    readonly reason: AudioCaptureStartFailure,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "AudioCaptureStartError";
  }
}

export function microphonePermissionDenied(cause?: unknown): AudioCaptureStartError {
  return new AudioCaptureStartError(
    "permissionDenied",
    "Allow microphone access in system settings and try again.",
    { cause },
  );
}
