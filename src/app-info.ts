import pkg from '../package.json';

export const APP_NAME = 'Safha';
export const APP_VERSION: string = pkg.version;

export function versionLabel(version: string = APP_VERSION): string {
  return `v${version}`;
}
