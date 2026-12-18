import { useCallback, useEffect, useRef, useState } from "react";

export interface Clip {
  id: string;
  blob: Blob;
  duration: number;
  url: string;
  /** Loudness over the clip, 0–1, for drawing its waveform. */
  peaks: number[];
}

/** Squeeze level samples into `count` bars, scaled so the loudest bar is full height. */
export function toPeaks(samples: number[], count = 40): number[] {
  if (!samples.length) return Array(count).fill(0.15);
  const out = Array.from({ length: count }, (_, i) => {
    const from = Math.floor((i * samples.length) / count);
    const to = Math.max(from + 1, Math.floor(((i + 1) * samples.length) / count));
    return Math.max(...samples.slice(from, to));
  });
  const top = Math.max(...out, 0.01);
  return out.map((value) => Math.max(0.12, value / top));
}

const MIME_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];

export const recordingSupported = () =>
  typeof navigator !== "undefined" &&
  !!navigator.mediaDevices?.getUserMedia &&
  typeof MediaRecorder !== "undefined";

export function useRecorder(onClip: (clip: Clip) => void) {
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState("");
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const chunks = useRef<Blob[]>([]);
  const samples = useRef<number[]>([]);
  const loudest = useRef(0);
  const sampled = useRef(0);
  const started = useRef(0);
  const timer = useRef(0);
  const frame = useRef(0);
  const audioContext = useRef<AudioContext | null>(null);
  const keep = useRef(true);
  const clipCallback = useRef(onClip);
  clipCallback.current = onClip;
  const wake = useRef<WakeLockSentinel | null>(null);

  const holdScreen = useCallback(async () => {
    if (!("wakeLock" in navigator) || document.visibilityState !== "visible") return;
    try {
      wake.current = await navigator.wakeLock.request("screen");
    } catch {
      wake.current = null;
    }
  }, []);

  const release = useCallback(() => {
    window.clearInterval(timer.current);
    cancelAnimationFrame(frame.current);
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    audioContext.current?.close().catch(() => {});
    audioContext.current = null;
    wake.current?.release().catch(() => {});
    wake.current = null;
    setLevel(0);
  }, []);

  const start = useCallback(async () => {
    setError("");
    if (!recordingSupported()) {
      setError("Recording is not supported in this browser");
      return;
    }
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.current = media;
      const mime = MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
      const rec = new MediaRecorder(media, mime ? { mimeType: mime } : undefined);
      chunks.current = [];
      keep.current = true;
      rec.ondataavailable = (event) => {
        if (event.data.size) chunks.current.push(event.data);
      };
      rec.onstop = () => {
        const seconds = Math.round(((Date.now() - started.current) / 1000) * 10) / 10;
        const blob = new Blob(chunks.current, { type: rec.mimeType || mime || "audio/webm" });
        release();
        setRecording(false);
        if (keep.current && blob.size > 0)
          clipCallback.current({
            id: crypto.randomUUID(),
            blob,
            duration: seconds,
            url: URL.createObjectURL(blob),
            peaks: toPeaks(samples.current),
          });
      };
      const context = new AudioContext();
      audioContext.current = context;
      const analyser = context.createAnalyser();
      analyser.fftSize = 256;
      context.createMediaStreamSource(media).connect(analyser);
      const data = new Uint8Array(analyser.fftSize);
      samples.current = [];
      loudest.current = 0;
      sampled.current = performance.now();
      const tick = () => {
        analyser.getByteTimeDomainData(data);
        let peak = 0;
        for (const value of data) peak = Math.max(peak, Math.abs(value - 128));
        const now = Math.min(1, peak / 80);
        setLevel(now);
        loudest.current = Math.max(loudest.current, now);
        if (performance.now() - sampled.current > 60) {
          samples.current.push(loudest.current);
          loudest.current = 0;
          sampled.current = performance.now();
        }
        frame.current = requestAnimationFrame(tick);
      };
      tick();
      started.current = Date.now();
      setElapsed(0);
      timer.current = window.setInterval(
        () => setElapsed((Date.now() - started.current) / 1000),
        200,
      );
      rec.start(1000);
      recorder.current = rec;
      setRecording(true);
      void holdScreen();
    } catch (reason) {
      release();
      setError(
        reason instanceof DOMException && reason.name === "NotAllowedError"
          ? "Microphone access was blocked"
          : "Could not start the microphone",
      );
    }
  }, [release, holdScreen]);

  useEffect(() => {
    if (!recording) return;
    const again = () => {
      if (!wake.current || wake.current.released) void holdScreen();
    };
    document.addEventListener("visibilitychange", again);
    return () => document.removeEventListener("visibilitychange", again);
  }, [recording, holdScreen]);

  const stop = useCallback(() => {
    if (recorder.current?.state === "recording") recorder.current.stop();
  }, []);

  const cancel = useCallback(() => {
    keep.current = false;
    if (recorder.current?.state === "recording") recorder.current.stop();
    else release();
  }, [release]);

  useEffect(
    () => () => {
      keep.current = false;
      if (recorder.current?.state === "recording") recorder.current.stop();
      release();
    },
    [release],
  );

  return { recording, elapsed, level, error, start, stop, cancel };
}

export function clock(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}
