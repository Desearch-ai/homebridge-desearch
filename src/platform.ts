import type { API, DynamicPlatformPlugin, Logging, PlatformAccessory, PlatformConfig } from 'homebridge';

import { ReleaseNotesAccessory } from './platformAccessory.js';
import { readConfig } from './search.js';
import { PLATFORM_NAME, PLUGIN_NAME } from './settings.js';

const ACCESSORY_NAME = 'Firmware Release Notes';

export class FirmwareReleaseNotesPlatform implements DynamicPlatformPlugin {
  private readonly accessories = new Map<string, PlatformAccessory>();

  constructor(log: Logging, config: PlatformConfig, api: API) {
    api.on('didFinishLaunching', () => {
      const uuid = api.hap.uuid.generate(PLUGIN_NAME);
      const cached = this.accessories.get(uuid);
      const accessory = cached ?? new api.platformAccessory(ACCESSORY_NAME, uuid);
      new ReleaseNotesAccessory(api.hap, accessory, log, readConfig(config));

      if (!cached) {
        api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
      }

      const obsolete = [...this.accessories.values()].filter(item => item.UUID !== uuid);
      if (obsolete.length) {
        api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, obsolete);
      }
    });
  }

  configureAccessory(accessory: PlatformAccessory): void {
    this.accessories.set(accessory.UUID, accessory);
  }
}
