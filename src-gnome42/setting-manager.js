const { Gio } = imports.gi;

var SettingManager = class SettingManager {
    constructor(gSettings, reloadMain) {
        this._gSettings = gSettings;
        this._listeners = [];
        this._desktopSettings = Gio.Settings.new("org.gnome.desktop.interface");
        this._reloadMain = reloadMain;

        this.clockFormat = this._desktopSettings.get_string("clock-format");
        this._desktopListener = this._desktopSettings.connect("changed::clock-format", (s, key) => {
            this.clockFormat = s.get_string(key);
            this._reloadMain();
        });

        this.location = { latitude: 0, longitude: 0 };
        this.calcMethod = { id: "karachi", fajr: null, isha: null };

        this._bind("asr-method", "string", (v) => (this.asrMethod = v));
        this._bind("high-latitude-adjustment", "string", (v) => (this.highLatAdjustment = v));
        this._bind("include-sunnah", "boolean", (v) => (this.isIncludeSunnah = v));
        this._bind("display-mode", "string", (v) => (this.displayMode = v));
        this._bind("reminder", "int", (v) => (this.reminder = v));
        this._bind("sound-player", "boolean", (v) => (this.isSound = v));
        this._bind("notify-prayer", "boolean", (v) => (this.isNotify = v), false);
        this._bind("source", "string", (v) => (this.source = v));
        this._bind("mawaqit-slug", "string", (v) => (this.mawaqitSlug = v));
        this._bind("fallback-auto-location", "boolean", (v) => (this.isFallbackAutoLocation = v));
        this._bind("latitude", "double", (v) => (this.location.latitude = v));
        this._bind("longitude", "double", (v) => (this.location.longitude = v));
        this._bind("preset-methods", "string", (v) => (this.calcMethod.id = v));
        this._bind("fajr-angle", "double", (v) => (this.calcMethod.fajr = v));
        this._bind("isha-angle", "double", (v) => (this.calcMethod.isha = v));
    }

    _bind(key, type, setter, reload = true) {
        const getter = `get_${type}`;
        setter(this._gSettings[getter](key));
        this._listeners.push(
            this._gSettings.connect(`changed::${key}`, (s) => {
                setter(s[getter](key));
                if (reload) this._reloadMain();
            })
        );
    }

    destroy() {
        this._desktopSettings.disconnect(this._desktopListener);
        this._desktopSettings = null;
        for (const id of this._listeners) this._gSettings.disconnect(id);
        this._listeners = [];
        this._gSettings = null;
    }
};
