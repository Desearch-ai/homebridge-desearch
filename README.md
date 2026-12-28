# Desearch Firmware Release Notes for Homebridge

Check whether Desearch finds public vendor documentation for one firmware release. A momentary switch runs the check and a virtual contact sensor gives Home automations a signal.

A match means the vendor documentation contains the configured family and release identifier. The plugin cannot determine which firmware a device has installed, whether an update is available, or whether an update is compatible or safe.

## Install and configure

The tested baseline is Homebridge 2.5.1 with Node.js 24.16.0 and npm 11.13.0. When the package is available on npm, install **Desearch Firmware Release Notes** (`homebridge-desearch`) from the Homebridge UI **Plugins** tab. For a local tarball, use the isolated installation check below.

1. Obtain a key from the [Desearch console](https://console.desearch.ai/?utm_source=github&utm_medium=referral&utm_campaign=2026-12-homebridge-desearch).
2. Set `DESEARCH_FIRMWARE_NOTES_API_KEY` in the environment of the process that runs Homebridge, using your service manager's or container host's private environment settings. A shell variable is available only to Homebridge processes started from that shell. Keep the key out of Homebridge configuration JSON and the plugin settings screen.
3. Open the plugin's settings and enter the official documentation hostname, exact release-notes page path, public device family name and exact release identifier. Save and restart Homebridge.

Example platform entry for the public [Shelly changelog](https://shelly-api-docs.shelly.cloud/gen2/changelog/)

```json
{
  "platform": "DesearchFirmwareReleaseNotes",
  "documentationHostname": "shelly-api-docs.shelly.cloud",
  "releaseNotesPath": "/gen2/changelog/",
  "deviceFamily": "Shelly Gen2",
  "releaseIdentifier": "1.7.0"
}
```

Use a hostname with no scheme or port and a path with no query or fragment. The plugin looks for both terms together in a returned title or highlight on that exact HTTPS host and path. A final slash on the path and a result fragment such as a section anchor are allowed. Use the exact release token as printed by the vendor. For example, `1.2` differs from `1.20`, `v1.2` and `1.2-beta1`. A vendor page may exist even when none of the returned titles or highlights qualifies.

## Run a check and create a Home automation

Turn on **Check release notes**. It returns to Off immediately. The **Release notes match** sensor closes on a match and opens on a successful search with no match. After startup or a failed check, the sensor is unavailable until a successful check. A failed check does not emit a match.

Apple Home requires a home hub to run the sensor-triggered automation. [Apple Home automations](https://support.apple.com/en-gb/102313)

To use the result as a signal, pair your Homebridge bridge with Home. In Home, add an automation, choose **A Sensor Detects Something**, select **Release notes match**, choose **Closes**, and select a scene or accessory action. The automation responds to a change to Closed. Consecutive matches leave the contact Closed.

## Requests, billing and privacy

Each accepted On action sends one metered [Desearch Search API request](https://www.desearch.ai/docs/api-reference/post-search?utm_source=github&utm_medium=referral&utm_campaign=2026-12-homebridge-desearch) for 10 results with highlights. Checks time out after 10 seconds. On actions while a check is active are ignored. Startup, restart, configuration changes and idle time send zero search requests. The plugin does not follow redirects, retry requests or fetch result links.

Desearch receives the public family name, release identifier, vendor hostname filter and API credential, over HTTPS. The plugin reads no device identifiers or device state and adds no local network details to the request. The vendor path is checked locally. See [Search API billing](https://www.desearch.ai/docs/guide/apis/search-api?utm_source=github&utm_medium=referral&utm_campaign=2026-12-homebridge-desearch) and the [Desearch privacy policy](https://www.desearch.ai/privacy?utm_source=github&utm_medium=referral&utm_campaign=2026-12-homebridge-desearch).

## Support and removal

Use [Desearch support](https://www.desearch.ai/contact?utm_source=github&utm_medium=referral&utm_campaign=2026-12-homebridge-desearch) for help. Include the plugin version and short error message when reporting a problem. Keep your API key private.

Turn off or remove any Home automation that uses the sensor. Remove the plugin's platform entry, uninstall the plugin from Homebridge, remove the environment variable from the service and restart Homebridge.

## Verify a local build

Run these commands in a clean source checkout on Node.js 24.16.0 with npm 11.13.0.

```sh
npm ci
npm test
npm run lint
npm run build
npm pack --dry-run
npm pack
node qa/profile.mjs ./homebridge-desearch-0.1.0.tgz
```

The profile check installs the tarball as a local dependency alongside Homebridge 2.5.1 in a temporary directory. It drives the switch and reads the contact sensor over loopback HAP, with a synthetic Search API response and a generated canary credential. The profile check makes zero requests to Desearch.

## License

The plugin is [MIT licensed](LICENSE). The [official Homebridge plugin template](https://github.com/homebridge/homebridge-plugin-template) is distributed under the [Apache License 2.0](LICENSE-template).
