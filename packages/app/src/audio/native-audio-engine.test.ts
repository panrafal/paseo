import { afterEach, expect, test, vi } from "vitest";
import { CAPTURE_TAIL_MS, type AudioEngineCallbacks } from "./audio-engine-types";
import { createNativeAudioEngine, type NativeAudioEngineDeps } from "./native-audio-engine";

// In-memory stand-in for `@getpaseo/expo-two-way-audio`, matching its iOS and Android modules:
// one native engine per app, `initialize()` reuses it, `tearDown()` frees it, and
// `toggleRecording(true)` / `startDictation()` return false while no engine exists.
// Session handling follows iOS: recording activates the OS audio session, stopping does not
// deactivate it, and `releaseAudioSession()` deactivates it only while nothing is recording.
function fakeTwoWayAudio({
  captureAvailable = true,
  permissionRequestError,
}: { captureAvailable?: boolean; permissionRequestError?: Error } = {}) {
  let engine: { recording: boolean; sessionActive: boolean } | null = null;
  const calls = { initialize: 0, tearDown: 0 };
  // Events reach JS in the order native sent them, but only when `deliver()` lets them through:
  // on a device they wait behind whatever the JS thread is doing.
  type NativeListener = (event: { data: unknown }) => void;
  const listeners = new Map<string, Set<NativeListener>>();
  const queued: Array<{ event: string; data: unknown }> = [];
  const native: NativeAudioEngineDeps["native"] = {
    async initialize() {
      calls.initialize += 1;
      engine ??= { recording: false, sessionActive: false };
      return true;
    },
    tearDown() {
      calls.tearDown += 1;
      engine = null;
    },
    toggleRecording(value: boolean) {
      if (!engine) return false;
      engine.recording = value;
      if (value) engine.sessionActive = true;
      queued.push({ event: "onRecordingChange", data: value });
      return value;
    },
    startDictation() {
      if (!engine || !captureAvailable) return false;
      engine.recording = true;
      engine.sessionActive = true;
      queued.push({ event: "onRecordingChange", data: true });
      return true;
    },
    releaseAudioSession() {
      if (engine && !engine.recording) engine.sessionActive = false;
    },
    playPCMData() {},
    resumePlayback() {},
    stopPlayback() {},
    async getMicrophonePermissionsAsync() {
      return { granted: !permissionRequestError };
    },
    async requestMicrophonePermissionsAsync() {
      if (permissionRequestError) throw permissionRequestError;
      return { granted: true };
    },
    addExpoTwoWayAudioEventListener(event: string, listener: never) {
      const eventListeners = listeners.get(event) ?? new Set<NativeListener>();
      listeners.set(event, eventListeners.add(listener));
      return { remove: () => void eventListeners.delete(listener) };
    },
  };
  return {
    native,
    calls,
    hasEngine: () => engine !== null,
    sessionActive: () => engine?.sessionActive ?? false,
    recording: () => engine?.recording ?? false,
    /** Audio the microphone picks up; native drops it once recording has stopped. */
    speak(sample: number) {
      if (engine?.recording) {
        queued.push({ event: "onMicrophoneData", data: Uint8Array.of(sample) });
      }
    },
    send: (event: string, data: unknown) => void queued.push({ event, data }),
    deliver() {
      for (const { event, data } of queued.splice(0)) {
        listeners.get(event)?.forEach((listener) => listener({ data }));
      }
    },
  };
}

const recordingCallbacks: AudioEngineCallbacks = {
  onCaptureData() {},
  onVolumeLevel() {},
};

function deps(native: NativeAudioEngineDeps["native"]): NativeAudioEngineDeps {
  return {
    native,
    playEncodedAudio: async () => 0,
  };
}

// Issue #4147: on iPhone, voice mode failed with "Android audio focus is unavailable"
// after the dictation engine was destroyed.
test("voice capture starts after the dictation engine is destroyed", async () => {
  const fake = fakeTwoWayAudio();
  const voiceEngine = createNativeAudioEngine(deps(fake.native), recordingCallbacks);
  await voiceEngine.initialize();

  const dictationEngine = createNativeAudioEngine(deps(fake.native), recordingCallbacks, {
    captureMode: "dictation",
  });
  await dictationEngine.startCapture();
  await dictationEngine.stopCapture();
  await dictationEngine.destroy();

  await expect(voiceEngine.startCapture()).resolves.toBeUndefined();
});

test("destroying dictation while voice is capturing keeps the native engine", async () => {
  const fake = fakeTwoWayAudio();
  const voiceEngine = createNativeAudioEngine(deps(fake.native), recordingCallbacks);
  await voiceEngine.startCapture();

  const dictationEngine = createNativeAudioEngine(deps(fake.native), recordingCallbacks, {
    captureMode: "dictation",
  });
  await dictationEngine.initialize();
  await dictationEngine.destroy();

  expect(fake.hasEngine()).toBe(true);
  expect(fake.calls.tearDown).toBe(0);
});

// Review on #9051: with voice holding the engine, destroying an active dictation engine must
// still hand back the idle OS audio session so background music resumes (#2866).
test("destroying active dictation releases the idle audio session while voice keeps the engine", async () => {
  const fake = fakeTwoWayAudio();
  const voiceEngine = createNativeAudioEngine(deps(fake.native), recordingCallbacks);
  await voiceEngine.initialize();

  const dictationEngine = createNativeAudioEngine(deps(fake.native), recordingCallbacks, {
    captureMode: "dictation",
  });
  await dictationEngine.startCapture();
  await dictationEngine.destroy();

  expect(fake.hasEngine()).toBe(true);
  expect(fake.sessionActive()).toBe(false);
});

test("destroying dictation does not release the session while voice is recording", async () => {
  const fake = fakeTwoWayAudio();
  const voiceEngine = createNativeAudioEngine(deps(fake.native), recordingCallbacks);
  await voiceEngine.startCapture();

  const dictationEngine = createNativeAudioEngine(deps(fake.native), recordingCallbacks, {
    captureMode: "dictation",
  });
  await dictationEngine.initialize();
  await dictationEngine.destroy();

  expect(fake.sessionActive()).toBe(true);
});

test("destroying the last engine tears the native engine down", async () => {
  const fake = fakeTwoWayAudio();
  const voiceEngine = createNativeAudioEngine(deps(fake.native), recordingCallbacks);
  const dictationEngine = createNativeAudioEngine(deps(fake.native), recordingCallbacks, {
    captureMode: "dictation",
  });
  await voiceEngine.initialize();
  await dictationEngine.initialize();

  await dictationEngine.destroy();
  await voiceEngine.destroy();

  expect(fake.calls.tearDown).toBe(1);
  expect(fake.hasEngine()).toBe(false);
});

test("an engine destroyed while initializing does not keep the native engine", async () => {
  const fake = fakeTwoWayAudio();
  const engine = createNativeAudioEngine(deps(fake.native), recordingCallbacks);

  const initializing = expect(engine.initialize()).rejects.toThrow("Audio engine destroyed");
  await engine.destroy();
  await initializing;

  expect(fake.hasEngine()).toBe(false);
});

test("a failed native recording start rejects with a platform-neutral error", async () => {
  const fake = fakeTwoWayAudio({ captureAvailable: false });
  const engine = createNativeAudioEngine(deps(fake.native), recordingCallbacks, {
    captureMode: "dictation",
  });

  await expect(engine.startCapture()).rejects.toThrow(/^Microphone capture could not start\.$/);
  await engine.destroy();
});

test("a failed native permission request retains the permission reason and original error", async () => {
  const permissionRequestError = new Error("The current activity is not available.");
  const fake = fakeTwoWayAudio({ permissionRequestError });
  const engine = createNativeAudioEngine(deps(fake.native), recordingCallbacks, {
    captureMode: "dictation",
  });

  await expect(engine.startCapture()).rejects.toMatchObject({
    reason: "permissionDenied",
    cause: permissionRequestError,
  });
  expect(fake.hasEngine()).toBe(false);
  await engine.destroy();
});

async function startDictation(callbacks: Partial<AudioEngineCallbacks> = {}) {
  vi.useFakeTimers();
  const fake = fakeTwoWayAudio();
  const heard: number[] = [];
  const engine = createNativeAudioEngine(
    deps(fake.native),
    { ...recordingCallbacks, onCaptureData: (pcm) => heard.push(...pcm), ...callbacks },
    { captureMode: "dictation" },
  );
  await engine.startCapture();
  return { fake, engine, heard };
}

afterEach(() => {
  vi.useRealTimers();
});

test("a flushing stop delivers audio still queued for JS and the last words the device had not handed over", async () => {
  const { fake, engine, heard } = await startDictation();
  fake.speak(1);

  let settled = false;
  const stopping = engine.stopCapture({ flush: true }).then(() => (settled = true));
  fake.speak(2);
  await vi.advanceTimersByTimeAsync(CAPTURE_TAIL_MS);
  expect(fake.recording()).toBe(false);
  expect(settled).toBe(false);

  fake.deliver();
  await stopping;
  expect(heard).toEqual([1, 2]);
  expect(fake.sessionActive()).toBe(false);
});

test("a plain stop during a flush drops the rest of the audio at once", async () => {
  const { fake, engine, heard } = await startDictation();
  const flushing = engine.stopCapture({ flush: true });
  fake.speak(1);

  await engine.stopCapture();
  expect(fake.recording()).toBe(false);
  await vi.advanceTimersByTimeAsync(CAPTURE_TAIL_MS);
  await flushing;
  fake.deliver();
  expect(heard).toEqual([]);
});

test("a flush left over from a stopped capture does not stop the next one", async () => {
  const { fake, engine } = await startDictation();
  const flushing = engine.stopCapture({ flush: true });
  await engine.stopCapture();
  await engine.startCapture();

  await vi.advanceTimersByTimeAsync(CAPTURE_TAIL_MS);
  await flushing;
  expect(fake.recording()).toBe(true);
});

test("an interruption during a flush ends it with the audio heard so far", async () => {
  const { fake, engine, heard } = await startDictation();
  fake.speak(1);
  const flushing = engine.stopCapture({ flush: true });
  fake.send("onAudioInterruption", "blocked");
  fake.deliver();

  await vi.advanceTimersByTimeAsync(CAPTURE_TAIL_MS);
  await flushing;
  expect(heard).toEqual([1]);
});

test("a flushing stop settles when native never reports that recording stopped", async () => {
  const { engine } = await startDictation();
  const stopping = engine.stopCapture({ flush: true });
  await vi.advanceTimersByTimeAsync(10_000);
  await expect(stopping).resolves.toBeUndefined();
});
