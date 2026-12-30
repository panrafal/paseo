import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import type { OutputMute } from "@/audio/output-mute";
import { generateMessageId } from "@/types/stream";
import type {
  DictationAudioSourceConfig,
  DictationAudioSourceController,
  DictationAudioSourceStopOptions,
} from "./audio-source.types";

// Allow device latency and buffering (128 ms on iOS) before asking the source to drain.
const CAPTURE_TAIL_MS = 300;

/** The dictation target the microphone is capturing for. */
export interface MicrophoneHolder {
  readonly targetKey: string;
  readonly muteOutput: boolean;
  onPcmSegment(pcm16: Uint8Array): void;
  onVolumeChange(volume: number): void;
  onPausedChange(isPaused: boolean): void;
  onInterruption(): void;
}

/**
 * The one microphone every dictation shares. It is held from the moment a capture starts opening
 * until it has let go of the hardware, and only its holder hears from it.
 */
export interface DictationMicrophone {
  getHolderKey(): string | null;
  start(holder: MicrophoneHolder): Promise<void>;
  /** Does nothing for a target that no longer holds the microphone. */
  stop(holder: MicrophoneHolder, options?: DictationAudioSourceStopOptions): Promise<void>;
}

export function createDictationMicrophone(deps: {
  createAudioSource: (config: DictationAudioSourceConfig) => DictationAudioSourceController;
  outputMute: OutputMute;
  onHolderChange: (targetKey: string | null) => void;
}): DictationMicrophone {
  let holder: MicrophoneHolder | null = null;
  let releaseKeepAwake: (() => void) | null = null;
  let finishTail: (() => void) | null = null;
  // Kept once opened: starting a recording must not wait for the native engine to initialize again.
  let source: DictationAudioSourceController | null = null;

  function hold(next: MicrophoneHolder): void {
    holder = next;
    deps.onHolderChange(next.targetKey);
  }

  function release(previous: MicrophoneHolder): void {
    if (holder !== previous) {
      return;
    }
    holder = null;
    releaseKeepAwake?.();
    releaseKeepAwake = null;
    deps.onHolderChange(null);
  }

  function openSource(): DictationAudioSourceController {
    source ??= deps.createAudioSource({
      onPcmSegment: (pcm16) => holder?.onPcmSegment(pcm16),
      onVolumeChange: (volume) => holder?.onVolumeChange(volume),
      onPausedChange: (isPaused) => holder?.onPausedChange(isPaused),
      onError: (error) => console.error("[dictation] Audio source error", error),
      onCaptureLive: () => {
        if (!deps.outputMute.isSupported || !holder?.muteOutput) {
          return undefined;
        }
        const lease = deps.outputMute.acquire();
        return () => lease.release();
      },
      onInterruption: () => {
        const interrupted = holder;
        if (!interrupted) {
          return;
        }
        const finishConfirmedTail = finishTail;
        release(interrupted);
        if (finishConfirmedTail) {
          finishConfirmedTail();
        } else {
          interrupted.onInterruption();
        }
      },
    });
    return source;
  }

  return {
    getHolderKey: () => holder?.targetKey ?? null,

    async start(next) {
      if (holder) {
        throw new Error(`The microphone is already held by ${holder.targetKey}`);
      }
      hold(next);
      const activeSource = openSource();
      try {
        await activeSource.start();
        if (holder === next) {
          // A delayed cleanup must not release a newer recording's lock.
          const tag = `paseo:dictation:${generateMessageId()}`;
          const activation = activateKeepAwakeAsync(tag);
          void activation.catch((error) => {
            console.warn("[dictation] Failed to activate keep-awake:", error);
          });
          releaseKeepAwake = () => {
            void activation
              .then(
                () => deactivateKeepAwake(tag),
                () => undefined,
              )
              .catch((error) => {
                console.warn("[dictation] Failed to deactivate keep-awake:", error);
              });
          };
        }
      } catch (error) {
        if (holder === next) {
          await activeSource.stop({ discard: true }).catch(() => undefined);
          release(next);
        }
        throw error;
      }
    },

    async stop(current, options) {
      if (holder !== current) {
        return;
      }
      if (options?.discard) {
        finishTail?.();
      } else {
        let resolveTail!: (elapsed: boolean) => void;
        const tail = new Promise<boolean>((resolve) => {
          resolveTail = resolve;
        });
        const finish = (elapsed: boolean) => {
          clearTimeout(timer);
          finishTail = null;
          resolveTail(elapsed);
        };
        const timer = setTimeout(() => finish(true), CAPTURE_TAIL_MS);
        finishTail = () => finish(false);
        if (!(await tail) || holder !== current) {
          return;
        }
      }
      const activeSource = openSource();
      try {
        await activeSource.stop(options);
      } finally {
        release(current);
      }
    },
  };
}
