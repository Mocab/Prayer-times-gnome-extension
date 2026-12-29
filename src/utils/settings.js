import Gio from "gi://Gio";

export class Settings {
    #gSettings = null;
    #desktopSettings = null;
    #gSettingsSignal = null;
    #desktopSignal = null;

    static {
        const settingsSchema = [
            ["prayerTimeSource", "prayer-time-source", "s"],
            ["isIncludeSunnah", "include-sunnah", "b"],
            ["isAutoLocation", "auto-location", "b"],
            ["locationRefreshInterval", "location-refresh-interval", "s"],
            ["latitude", "latitude", "d"],
            ["longitude", "longitude", "d"],
            ["presetMethod", "preset-methods", "s"],
            ["fajrAngle", "fajr-angle", "d"],
            ["ishaAngle", "isha-angle", "d"],
            ["asrMethod", "asr-method", "s"],
            ["highLatAdjustment", "high-latitude-adjustment", "s"],
            ["mawaqitSlug", "mawaqit-slug", "s"],
            ["displayMode", "display-mode", "s"],
            ["indicatorStyle", "indicator-style", "s"],
            ["indicatorAlignment", "indicator-alignment", "s"],
            ["indicatorOrder", "indicator-order", "i"],
            ["useSymbolicIcons", "use-symbolic-icons", "b"],
            ["isNotify", "notify-prayer", "b"],
            ["isSound", "sound-player", "b"],
            ["reminder", "reminder", "i"],
        ];
        const getters = {
            s: "get_string",
            i: "get_int",
            d: "get_double",
            b: "get_boolean",
        };

        for (const [prop, key, type] of settingsSchema) {
            const method = getters[type];
            Object.defineProperty(this.prototype, prop, {
                get() {
                    return this.#gSettings[method](key);
                },
                enumerable: true,
                configurable: false,
            });
        }

        Object.defineProperty(this.prototype, "timeFormat", {
            get() {
                return this.#desktopSettings.get_string("clock-format") === "12h" ? _("%-I:%M %p") : _("%R");
            },
            enumerable: true,
            configurable: false,
        });
    }

    constructor(gSettings) {
        this.#gSettings = gSettings;
        this.#desktopSettings = Gio.Settings.new("org.gnome.desktop.interface");
    }

    migrateSettings(metadataVersion) {
        const previousVersion = this.#gSettings.get_int("version-cache");
        if (previousVersion >= metadataVersion) return false;

        if (previousVersion >= 16 && previousVersion <= 19) {
            switch (this.#gSettings.get_string("source")) {
                case "mawaqit":
                    this.#gSettings.set_string("prayer-time-source", "mawaqit");
                    this.#gSettings.set_boolean("auto-location", this.#gSettings.get_boolean("fallback-auto-location"));
                    break;
                case "auto":
                    this.#gSettings.set_string("prayer-time-source", "local-calculation");
                    this.#gSettings.set_boolean("auto-location", true);
                    break;
                case "manual":
                    this.#gSettings.set_string("prayer-time-source", "local-calculation");
                    this.#gSettings.set_boolean("auto-location", false);
                    break;
            }
        }

        this.#gSettings.set_int("version-cache", metadataVersion);
        return previousVersion > 0;
    }

    connectGSettingSignal(signal, callback) {
        if (this.#gSettingsSignal) this.#gSettings.disconnect(this.#gSettingsSignal);
        this.#gSettingsSignal = this.#gSettings.connect(signal, callback);
    }

    connectDesktopSignal(signal, callback) {
        if (this.#desktopSignal) this.#desktopSettings.disconnect(this.#desktopSignal);
        this.#desktopSignal = this.#desktopSettings.connect(signal, callback);
    }

    destroy() {
        if (this.#gSettingsSignal) {
            this.#gSettings.disconnect(this.#gSettingsSignal);
            this.#gSettingsSignal = null;
        }
        this.#gSettings = null;
        if (this.#desktopSignal) {
            this.#desktopSettings.disconnect(this.#desktopSignal);
            this.#desktopSignal = null;
        }
        this.#desktopSettings = null;
    }
}
