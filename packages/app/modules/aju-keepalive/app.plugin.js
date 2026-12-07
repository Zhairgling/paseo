const { AndroidConfig, withAndroidManifest } = require("expo/config-plugins");

const KEEPALIVE_PERMISSIONS = [
  "android.permission.FOREGROUND_SERVICE",
  "android.permission.FOREGROUND_SERVICE_SPECIAL_USE",
  "android.permission.RECEIVE_BOOT_COMPLETED",
  "android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
  "android.permission.WAKE_LOCK",
];

const SERVICE_NAME = "sh.paseo.keepalive.AjuKeepaliveService";
const RECEIVER_NAME = "sh.paseo.keepalive.AjuKeepaliveBootReceiver";

function upsertByName(list, name, entry) {
  const index = list.findIndex((item) => item.$?.["android:name"] === name);
  if (index >= 0) {
    list[index] = entry;
  } else {
    list.push(entry);
  }
}

function configureKeepaliveManifest(androidManifest) {
  AndroidConfig.Permissions.ensurePermissions(androidManifest, KEEPALIVE_PERMISSIONS);

  const application = androidManifest.manifest?.application?.[0];
  if (!application) {
    throw new Error("Could not register AjuKeepaliveService without an application manifest entry");
  }

  const services = (application.service ??= []);
  upsertByName(services, SERVICE_NAME, {
    $: {
      "android:name": SERVICE_NAME,
      "android:exported": "false",
      "android:foregroundServiceType": "specialUse",
    },
    property: [
      {
        $: {
          "android:name": "android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE",
          "android:value":
            "Maintains persistent WebSocket connection to local AI coding agents for real-time notifications",
        },
      },
    ],
  });

  const receivers = (application.receiver ??= []);
  upsertByName(receivers, RECEIVER_NAME, {
    $: {
      "android:name": RECEIVER_NAME,
      "android:exported": "true",
    },
    "intent-filter": [
      {
        action: [
          { $: { "android:name": "android.intent.action.BOOT_COMPLETED" } },
          { $: { "android:name": "android.intent.action.MY_PACKAGE_REPLACED" } },
          { $: { "android:name": "android.intent.action.QUICKBOOT_POWERON" } },
        ],
      },
    ],
  });

  return androidManifest;
}

function withAjuKeepalive(config) {
  return withAndroidManifest(config, (modConfig) => {
    modConfig.modResults = configureKeepaliveManifest(modConfig.modResults);
    return modConfig;
  });
}

module.exports = withAjuKeepalive;
module.exports.configureKeepaliveManifest = configureKeepaliveManifest;
