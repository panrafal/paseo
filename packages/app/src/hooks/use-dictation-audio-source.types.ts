import type { StopCaptureOptions } from "@/audio";

export interface DictationAudioSourceConfig {
  onPcmSegment: (pcm16Base64: string) => void;
  onError?: (error: Error) => void;
  onInterruption?: () => void;
}

export interface DictationAudioSource {
  start: () => Promise<void>;
  stop: (options?: StopCaptureOptions) => Promise<void>;
  volume: number;
  isPaused: boolean;
}
