// Test-only page: mounts PdfReader on a plain div so e2e tests can drive it in real Chrome.
import '../../src/style.css';
import { PdfReader } from '../../src/reader/pdf-reader';
import { HandCamera } from '../../src/gesture/hand-camera';

declare global {
  interface Window {
    __reader?: PdfReader;
    __ready?: boolean;
    __error?: string;
    __HandCamera?: typeof HandCamera;
  }
}

window.__HandCamera = HandCamera;
const url = new URLSearchParams(location.search).get('pdf') ?? '/books/book300.pdf';
PdfReader.open(document.getElementById('r') as HTMLElement, url)
  .then((r) => {
    window.__reader = r;
    window.__ready = true;
  })
  .catch((e) => {
    window.__error = String(e?.message ?? e);
  });
