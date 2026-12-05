import type { API, Logging, PlatformAccessory } from 'homebridge';

import { checkReleaseNotes, type ReleaseConfig } from './search.js';
import { KEY_VARIABLE } from './settings.js';

export class ReleaseNotesAccessory {
  private busy = false;

  constructor(
    hap: API['hap'],
    accessory: PlatformAccessory,
    log: Logging,
    config: ReleaseConfig | undefined,
  ) {
    const { Service, Characteristic, HapStatusError, HAPStatus } = hap;

    accessory.getService(Service.AccessoryInformation)!
      .setCharacteristic(Characteristic.Manufacturer, 'Desearch')
      .setCharacteristic(Characteristic.Model, 'Firmware Release Notes');

    const contact = accessory.getService(Service.ContactSensor)
      ?? accessory.addService(Service.ContactSensor, 'Release notes match');
    const state = contact.getCharacteristic(Characteristic.ContactSensorState);
    const fault = contact.getCharacteristic(Characteristic.StatusFault);
    state.updateValue(Characteristic.ContactSensorState.CONTACT_NOT_DETECTED);
    const unavailable = new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE);
    state.updateValue(unavailable);
    fault.updateValue(Characteristic.StatusFault.GENERAL_FAULT);

    const checkSwitch = accessory.getService(Service.Switch)
      ?? accessory.addService(Service.Switch, 'Check release notes');
    const on = checkSwitch.getCharacteristic(Characteristic.On);
    on.updateValue(false);
    on.onSet(value => {
      if (value !== true) {
        return;
      }

      // Homebridge first records the incoming On write. Reset after it completes.
      setImmediate(() => on.updateValue(false));
      if (this.busy) {
        return;
      }

      const key = process.env[KEY_VARIABLE]?.trim();
      if (!config || !key) {
        log.warn(config ? 'Set ' + KEY_VARIABLE + ' in the Homebridge service environment.'
          : 'Configure a public vendor hostname, release notes path, device family and release identifier.');
        return;
      }

      this.busy = true;
      void checkReleaseNotes(config, key).then(result => {
        if ('fault' in result) {
          state.updateValue(unavailable);
          fault.updateValue(Characteristic.StatusFault.GENERAL_FAULT);
          log.warn(result.fault);
          return;
        }

        fault.updateValue(Characteristic.StatusFault.NO_FAULT);
        state.updateValue(result.matched
          ? Characteristic.ContactSensorState.CONTACT_DETECTED
          : Characteristic.ContactSensorState.CONTACT_NOT_DETECTED);
      }).finally(() => {
        this.busy = false;
      });
    });
  }
}
