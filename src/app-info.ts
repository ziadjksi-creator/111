import pkg from '../package.json';

export const APP_NAME = 'Safha';
export const APP_VERSION: string = pkg.version;

export function versionLabel(version: string = APP_VERSION): string {
  return `v${version}`;
}

/** Latest debug APK published by CI. The app never fetches it: the button hands this link to the system browser. */
export const APK_URL = 'https://github.com/ziadjksi-creator/111/raw/safha-apk/safha.apk';

export function updateUrl(now: number = Date.now()): string {
  return `${APK_URL}?t=${now}`; // cache-buster so the browser does not reuse an older download
}
