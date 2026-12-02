const { Gio, GLib, GnomeDesktop, St } = imports.gi;

const Main = imports.ui.main;
const ExtensionUtils = imports.misc.extensionUtils;

const Gettext = imports.gettext;

const Me = ExtensionUtils.getCurrentExtension();
const _ = Gettext.domain(Me.metadata["gettext-domain"]).gettext;
const { SettingManager } = Me.imports["setting-manager"];
const { Menu, Indicator } = Me.imports.ui;
const { CalcPrayerTimes } = Me.imports["calc-prayer-times"];
const { MawaqitClient } = Me.imports["mawaqit-client"];
const { GeoclueService } = Me.imports["geoclue-service"];

const usec = (dt) => dt.to_unix() * 1e6 + dt.get_microsecond();

class PrayerTime {
    constructor() {
        this.metadata = Me.metadata;
        this.path = Me.path;
        this.uuid = Me.metadata.uuid;
    }

    enable() {
        this._settings = new SettingManager(ExtensionUtils.getSettings(), this.reloadMain.bind(this));
        this._timeFormat = this._settings.clockFormat === "12h" ? _("%-I:%M %p") : _("%R");

        this._indicator = new Indicator(this.metadata.name);
        this._menu = new Menu(this._indicator, 0.5, St.Side.TOP, this.path, this._timeFormat);
        this._indicator.setMenu(this._menu);
        Main.panel.addToStatusArea(this.uuid, this._indicator, 1, "center");

        this._geoclueService = null;
        this._clockSignalId = null;
        this._soundFile = null;
        this._wakeProxy = null;
        this._wakeSignalId = null;
        this._generation = 0;
        this._wallClock = new GnomeDesktop.WallClock();

        this._source = null;
        this._schedule = { prayers: null, nextPrayerI: null };
        this._init().catch((e) => logError(e, `[${this.metadata.name}] init error`));

        Gio.DBusProxy.new_for_bus(Gio.BusType.SYSTEM, Gio.DBusProxyFlags.NONE, null, "org.freedesktop.login1", "/org/freedesktop/login1", "org.freedesktop.login1.Manager", null, (source, result) => {
            try {
                this._wakeProxy = Gio.DBusProxy.new_for_bus_finish(result);
                this._wakeSignalId = this._wakeProxy.connect("g-signal", (proxy, senderName, signalName, parameters) => {
                    if (signalName === "PrepareForSleep" && !parameters.recursiveUnpack()[0]) this.refreshSchedule();
                });
            } catch (e) {
                Main.notify(this.metadata.name, _("Failed to detect system sleep. Prayer times won't update automatically when your computer wakes up: %s").format(e.message));
            }
        });
    }

    async _init() {
        const generation = this._generation;
        this._source = this._settings.source;
        const schedule = await this._resolveCurrentPrayerContext();

        // extension was reloaded or disabled while awaiting
        if (generation !== this._generation || !this._menu) return;
        this._schedule = schedule;

        this._menu.populate(this._schedule);
        if (this._settings.isSound) this._soundFile = Gio.File.new_for_path(`${this.path}/assets/audio/athan.ogg`);

        this._tick();
        this._clockSignalId = this._wallClock.connect("notify::clock", () => this._tick());
    }

    async _resolveCurrentPrayerContext() {
        const now = GLib.DateTime.new_now_local();
        const nowUsec = usec(now);
        const cache = { mawaqitClient: null };

        const todayTimes = await this._getPrayerTimes(now, cache);

        if (usec(todayTimes.fajr) > nowUsec) {
            const yesterdayTimes = await this._getPrayerTimes(now.add_days(-1), cache);
            if (usec(yesterdayTimes.isha) > nowUsec) {
                const prayers = this._buildPrayerList(yesterdayTimes);
                return { prayers, nextPrayerI: prayers.length - 1 };
            }
            return { prayers: this._buildPrayerList(todayTimes), nextPrayerI: 0 };
        }

        if (nowUsec >= usec(todayTimes.isha)) {
            return { prayers: this._buildPrayerList(await this._getPrayerTimes(now.add_days(1), cache)), nextPrayerI: 0 };
        }

        const prayers = this._buildPrayerList(todayTimes);
        for (let i = 1; i < prayers.length; i++) {
            if (usec(prayers[i].time) > nowUsec) return { prayers, nextPrayerI: i };
        }
        return { prayers, nextPrayerI: prayers.length - 1 };
    }

    _buildPrayerList(prayerTimes) {
        const fajr = { id: "fajr", name: _("Fajr"), time: prayerTimes.fajr };
        const dhuhr = { id: "dhuhr", name: prayerTimes.dhuhr.get_day_of_week() === 5 ? _("Jumaah") : _("Dhuhr"), time: prayerTimes.dhuhr };
        const asr = { id: "asr", name: _("Asr"), time: prayerTimes.asr };
        const maghrib = { id: "maghrib", name: _("Maghrib"), time: prayerTimes.maghrib };
        const isha = { id: "isha", name: _("Isha"), time: prayerTimes.isha };

        if (!this._settings.isIncludeSunnah || !prayerTimes.duha) return [fajr, dhuhr, asr, maghrib, isha];
        return [fajr, { id: "duha", name: _("Duha"), time: prayerTimes.duha }, dhuhr, asr, maghrib, isha];
    }

    async _getPrayerTimes(dateTime, cache = { mawaqitClient: null }) {
        const ymd = dateTime.get_ymd();

        if (this._source === "mawaqit") {
            try {
                if (!cache.mawaqitClient) cache.mawaqitClient = new MawaqitClient(this.metadata.name, this._settings.mawaqitSlug);
                return await cache.mawaqitClient.fetchPrayerTimes(ymd);
            } catch (e) {
                const useAuto = this._settings.isFallbackAutoLocation;
                this._source = useAuto ? "auto" : "manual";
                const msg = useAuto ? _("Failed to connect to Mawaqit. Defaulting to automatic location detection: %s") : _("Failed to connect to Mawaqit. Defaulting to manual location: %s");
                Main.notify(this.metadata.name, msg.format(e.message));
            }
        }

        if (this._source === "auto") {
            try {
                if (!this._geoclueService) this._geoclueService = new GeoclueService(this.metadata.name, this.refreshSchedule.bind(this));
                await this._geoclueService.start();
                return new CalcPrayerTimes(ymd, GLib.TimeZone.new_local(), this._geoclueService.currentLocation, this._settings.calcMethod, this._settings.asrMethod, this._settings.highLatAdjustment);
            } catch (e) {
                if (this._geoclueService) this._destroyGeoclue();
                this._source = "manual";
                Main.notify(this.metadata.name, _("Failed to find location automatically. Defaulting to manual calculations: %s").format(e.message));
            }
        }

        return new CalcPrayerTimes(ymd, GLib.TimeZone.new_local(), this._settings.location, this._settings.calcMethod, this._settings.asrMethod, this._settings.highLatAdjustment);
    }

    _tick() {
        if (!this._schedule?.prayers) return;
        const nextPrayer = this._schedule.prayers[this._schedule.nextPrayerI];
        const diffUsec = usec(nextPrayer.time) - GLib.get_real_time();

        if (diffUsec <= 3e6) {
            const text = _("Time for %s").format(nextPrayer.name);
            this._indicator.text = text;
            if (this._settings.isNotify) Main.notify(this.metadata.name, text);
            if (this._settings.isSound && this._soundFile) global.display.get_sound_player().play_from_file(this._soundFile, text, null);

            if (this._schedule.nextPrayerI === this._schedule.prayers.length - 1) {
                this._advanceToNextDay();
            } else {
                this._menu.highlightItem(++this._schedule.nextPrayerI);
            }
            return;
        }

        const minutesLeft = Math.ceil(diffUsec / 6e7);

        if (minutesLeft === this._settings.reminder) {
            const text = _("%s in %d minutes").format(nextPrayer.name, this._settings.reminder);
            this._indicator.text = text;
            if (this._settings.isNotify) Main.notify(this.metadata.name, text);
            return;
        }

        this._indicator.text =
            this._settings.displayMode === "countdown"
                ? _("%s in %s").format(nextPrayer.name, `${String((minutesLeft / 60) | 0).padStart(2, "0")}:${String(minutesLeft % 60).padStart(2, "0")}`)
                : _("%s: %s").format(nextPrayer.name, nextPrayer.time.format(this._timeFormat));
    }

    async _advanceToNextDay() {
        const generation = this._generation;
        const nextDay = this._schedule.prayers[0].time.add_days(1);
        const prayers = this._buildPrayerList(await this._getPrayerTimes(nextDay));
        if (generation !== this._generation || !this._menu) return;

        this._schedule = { prayers, nextPrayerI: 0 };
        this._menu.update(this._schedule);
        this._tick();
    }

    async refreshSchedule() {
        if (!this._menu) return;
        const generation = this._generation;
        const schedule = await this._resolveCurrentPrayerContext();
        if (generation !== this._generation || !this._menu) return;

        this._schedule = schedule;
        this._menu.update(this._schedule);
        this._tick();
    }

    _destroyGeoclue() {
        if (this._geoclueService) {
            this._geoclueService.destroy();
            this._geoclueService = null;
        }
    }

    _destroyMain() {
        this._generation++;
        this._indicator.text = "...";
        this._menu.destroy();

        if (this._clockSignalId) {
            this._wallClock.disconnect(this._clockSignalId);
            this._clockSignalId = null;
        }

        this._destroyGeoclue();

        this._source = null;
        this._schedule = null;
        this._soundFile = null;
    }

    reloadMain() {
        this._destroyMain();
        this._init().catch((e) => logError(e, `[${this.metadata.name}] reload error`));
    }

    disable() {
        if (this._wakeProxy) {
            if (this._wakeSignalId) this._wakeProxy.disconnect(this._wakeSignalId);
            this._wakeSignalId = null;
            this._wakeProxy = null;
        }

        this._destroyMain();
        this._wallClock = null;

        this._indicator.destroy();
        this._indicator = null;
        this._menu = null;
        this._timeFormat = null;

        this._settings.destroy();
        this._settings = null;
    }
}

function init() {
    ExtensionUtils.initTranslations();
    return new PrayerTime();
}
