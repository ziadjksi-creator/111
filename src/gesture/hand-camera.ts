import { GestureRecognizer, type GestureEvent, type Hand } from './gestures';

/** Minimal typing of the legacy @mediapipe/hands global (loaded from the bundled ./mediapipe/hands.js). */
interface HandsResults {
  multiHandLandmarks?: { x: number; y: number; z: number }[][];
}
interface HandsInstance {
  setOptions(o: Record<string, unknown>): void;
  onResults(cb: (r: HandsResults) => void): void;
  send(i: { image: HTMLVideoElement }): Promise<void>;
  initialize(): Promise<void>;
  close(): Promise<void>;
}
type HandsCtor = new (cfg: { locateFile: (f: string) => string }) => HandsInstance;

let scriptPromise: Promise<HandsCtor> | null = null;
function loadHands(): Promise<HandsCtor> {
  const w = window as unknown as { Hands?: HandsCtor };
  if (w.Hands) return Promise.resolve(w.Hands);
  scriptPromise ??= new Promise<HandsCtor>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = './mediapipe/hands.js';
    s.onload = () => (w.Hands ? resolve(w.Hands) : reject(new Error('MediaPipe Hands غير موجود')));
    s.onerror = () => {
      scriptPromise = null;
      reject(new Error('مقدرتش أحمّل ملفات تتبع اليد'));
    };
    document.head.appendChild(s);
  });
  return scriptPromise;
}

export function describeCameraError(e: unknown): string {
  const name = (e as { name?: string }).name ?? '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'الكاميرا مش مسموحة. اسمح لـ«صفحة» بالكاميرا من إعدادات الموبايل.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'مفيش كاميرا أمامية متاحة.';
  if (name === 'NotReadableError') return 'الكاميرا مشغولة في تطبيق تاني.';
  return e instanceof Error ? e.message : String(e);
}

const FRAME_MS = 33; // as fast as the model answers, but never faster than ~30 fps

/**
 * Front camera → on-device hand landmarks → gesture events. Nothing leaves the device; no frame is stored.
 * The camera is on only between start() and stop().
 */
export class HandCamera {
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private hands: HandsInstance | null = null;
  private prep: Promise<void> | null = null;
  private timer = 0;
  private running = false;
  private readonly recognizer = new GestureRecognizer();
  private lastHand = false;
  onGesture: ((e: GestureEvent) => void) | null = null;
  /** True while a hand is visible (for the little indicator). */
  onPresence: ((present: boolean) => void) | null = null;

  constructor(private readonly previewHost: HTMLElement) {}

  get active(): boolean {
    return this.running;
  }

  /** Loads the model and wasm (no camera involved) so a later start() is quick. Safe to call repeatedly. */
  prepare(): Promise<void> {
    this.prep ??= (async () => {
      const Hands = await loadHands();
      const hands = new Hands({ locateFile: (f) => `./mediapipe/${f}` });
      hands.setOptions({ maxNumHands: 1, modelComplexity: 0, minDetectionConfidence: 0.55, minTrackingConfidence: 0.5 });
      hands.onResults((r) => this.onResults(r));
      await hands.initialize();
      this.hands = hands;
    })().catch((e) => {
      this.prep = null;
      throw e;
    });
    return this.prep;
  }

  /** Frees the model (call when the reader closes). */
  dispose(): void {
    this.stop();
    const h = this.hands;
    this.hands = null;
    this.prep = null;
    if (h) void h.close().catch(() => undefined);
  }

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      // camera and model load in parallel: the camera usually takes the longer part of that wait
      const [stream] = await Promise.all([
        navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 30 } },
          audio: false,
        }),
        this.prepare(),
      ]);
      this.stream = stream;
      if (!this.running) return this.stop();
      // Nothing is shown: the video only feeds the model, parked far off-screen.
      const video = document.createElement('video');
      video.className = 'hand-feed';
      video.muted = true;
      video.playsInline = true;
      video.srcObject = this.stream;
      this.previewHost.appendChild(video);
      this.video = video;
      await video.play();
      if (!this.running) return this.stop();
      this.tick();
    } catch (e) {
      this.stop();
      throw e;
    }
  }

  stop(): void {
    this.running = false;
    window.clearTimeout(this.timer);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video?.remove();
    this.video = null;
    this.recognizer.reset();
    if (this.lastHand) this.onPresence?.(false);
    this.lastHand = false;
  }

  private tick(): void {
    if (!this.running || !this.hands || !this.video) return;
    const started = performance.now();
    const done = () => {
      if (!this.running) return;
      // adaptive: leave the main thread idle about as long as the model took, so page rendering and taps stay smooth
      const took = performance.now() - started;
      this.timer = window.setTimeout(() => this.tick(), Math.max(FRAME_MS - took, Math.min(took, 120)));
    };
    if (this.video.readyState < 2) return done();
    this.hands.send({ image: this.video }).then(done, done);
  }

  private onResults(r: HandsResults): void {
    const raw = r.multiHandLandmarks?.[0];
    const hand: Hand | null = raw ? raw.map((p) => ({ x: 1 - p.x, y: p.y })) : null; // mirror: +x = the user's right
    if (!!hand !== this.lastHand) {
      this.lastHand = !!hand;
      this.onPresence?.(!!hand);
    }
    for (const e of this.recognizer.update(performance.now(), hand)) this.onGesture?.(e);
  }
}
