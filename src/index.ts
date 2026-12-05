import type { API } from 'homebridge';

import { FirmwareReleaseNotesPlatform } from './platform.js';
import { PLATFORM_NAME } from './settings.js';

export default function register(api: API): void {
  api.registerPlatform(PLATFORM_NAME, FirmwareReleaseNotesPlatform);
}
