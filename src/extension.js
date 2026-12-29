import Gio from "gi://Gio";
import GLib from "gi://GLib";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { Extension, gettext as _ } from "resource:///org/gnome/shell/extensions/extension.js";
import { Settings } from "./utils/settings.js";
import { Menu, Indicator } from "./ui.js";
import { NotificationManager } from "./notification-manager.js";
import { ScheduleManager } from "./services/schedule-manager.js";

export default class PrayerTime extends Extension {
    enable() {
        this._scheduleManager = null;
        this._soundFile = null;
        this._timeoutId = null;
        const metadataVersion = this.metadata.version;
        const metadataName = this.metadata.name;

        this._settings = new Settings(this.getSettings());

        this._notifier = new NotificationManager(metadataName, this._settings);

        this._indicator = new Indicator(metadataName, this._settings.indicatorStyle);
        this._menu = new Menu(this._indicator);
        this._indicator.setMenu(this._menu);
        Main.panel.addToStatusArea(this.uuid, this._indicator, this._settings.indicatorOrder, this._settings.indicatorAlignment);

        this._init();

        if (this._settings.migrateSettings(metadataVersion)) {
            this._notifier.notifyAlert(_("%s Updated").format(metadataName), _("Extension has been updated to v%d.").format(metadataVersion), [
                {
                    title: _("Review Changes"),
                    callback: () => {
                        Gio.AppInfo.launch_default_for_uri(this.metadata.url + "/releases/tag/v" + metadataVersion, null);
                    },
                },
            ]);
        }

        this._settings.connectGSettingSignal("changed", (_settings, key) => {
            switch (key) {
                case "version-cache":
                case "notify-prayer":
                case "sound-player":
                    return;
                case "display-mode":
                case "reminder":
                    if (this._scheduleManager?.schedule) this._scheduleNextEvent();
                    return;
                case "indicator-style":
                    this._indicator.updateStyle(this._settings.indicatorStyle);
                    return;
                case "indicator-alignment": {
                    const indicatorContainer = this._indicator.container;
                    const targetBox = Main.panel[`_${this._settings.indicatorAlignment}Box`];
                    if (targetBox) {
                        indicatorContainer.get_parent().remove_child(indicatorContainer);
                        targetBox.insert_child_at_index(indicatorContainer, this._settings.indicatorOrder);
                    }
                    return;
                }
                case "indicator-order": {
                    const indicatorContainer = this._indicator.container;
                    indicatorContainer.get_parent().set_child_at_index(indicatorContainer, this._settings.indicatorOrder);
                    return;
                }
                default:
                    this.reInit();
            }
        });
        this._settings.connectDesktopSignal("changed::clock-format", () => this.reInit());
        // update extension on system wake
        this._wakeSignalId = Gio.DBus.system.signal_subscribe("org.freedesktop.login1", "org.freedesktop.login1.Manager", "PrepareForSleep", "/org/freedesktop/login1", null, Gio.DBusSignalFlags.NONE, (_connection, _sender, _path, _interface, _signal, params) => {
            if (!params.get_child_value(0).get_boolean()) this.reInit();
        });
    }

    async _init() {
        this._scheduleManager = new ScheduleManager(this._settings, this.metadata, this._notifier, () => this.refreshSchedule());
        if (!this._isScheduleReady(await this._scheduleManager.buildSchedule())) return;

        const clockFormat = this._settings.clockFormat;
        this._indicator.clockFormat = clockFormat;
        this._menu.clockFormat = clockFormat;
        this._menu.populate(this._scheduleManager.schedule);
        this._scheduleNextEvent();
    }

    _isScheduleReady(status) {
        if (status === true) return true;
        if (status !== null) this._scheduleTimeout(300, () => this.reInit());
        return false;
    }

    _stopTimer() {
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = null;
        }
    }

    _scheduleTimeout(seconds, callback) {
        this._stopTimer();
        this._timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
            this._timeoutId = null;
            callback();
            return GLib.SOURCE_REMOVE;
        });
    }

    _startCountdownTimer(targetSec, prayerSec, onComplete) {
        const tick = () => {
            const nowSec = Math.floor(GLib.get_real_time() / 1e6);
            const secLeft = targetSec - nowSec;

            if (secLeft <= 0) {
                onComplete();
                return;
            }

            this._indicator.setCountdown(Math.ceil((prayerSec - nowSec) / 60));
            this._scheduleTimeout(secLeft % 60 || 60, tick);
        };
        tick();
    }

    _scheduleNextEvent() {
        const nextPrayer = this._scheduleManager.nextPrayer;
        this._indicator.setPrayer(nextPrayer);

        const nowSec = Math.floor(GLib.get_real_time() / 1e6);
        const prayerSec = nextPrayer.time.to_unix();
        const reminderMins = this._settings.reminder;

        const reminderTimeSec = prayerSec - reminderMins * 60;
        const isReminder = reminderMins > 0 && reminderTimeSec > nowSec;
        const targetSec = isReminder ? reminderTimeSec : prayerSec;

        const onComplete = async () => {
            if (isReminder) {
                this._onReminder(nextPrayer, reminderMins);
            } else {
                if (!this._isScheduleReady(await this._onPrayerTime(nextPrayer).catch((e) => console.error(`${this.metadata.name}: Unexpected error during prayer arrival:`, e)))) return;
            }
            this._scheduleTimeout(60, () => this._scheduleNextEvent());
        };

        if (this._settings.displayMode === "countdown") {
            this._startCountdownTimer(targetSec, prayerSec, onComplete);
        } else {
            this._indicator.setUpcomingTime(this._scheduleManager.nextPrayer);
            this._scheduleTimeout(Math.max(1, targetSec - nowSec), onComplete);
        }
    }

    _onReminder(prayer, reminderMins) {
        this._indicator.setReminder(reminderMins);
        this._notifier.notifyReminder(prayer, reminderMins);
    }
    async _onPrayerTime(prayer) {
        this._indicator.setArrival();
        this._notifier.notifyArrival(prayer);

        if (this._settings.isSound) {
            this._soundFile ??= Gio.File.new_for_path(this.path + "/assets/audio/athan.ogg");
            global.display.get_sound_player().play_from_file(this._soundFile, _("Call to prayer"), null);
        }

        if (this._scheduleManager.isLastPrayer) {
            const status = await this._scheduleManager.advanceToNextDay();
            if (status === true && this._menu) this._menu.update(this._scheduleManager.schedule);
            return status;
        }
        this._menu.setActivePrayer(++this._scheduleManager.schedule.nextPrayerIndex);
        return true;
    }

    async refreshSchedule() {
        this._stopTimer();

        if (!this._isScheduleReady(await this._scheduleManager.buildSchedule())) return;
        this._menu.update(this._scheduleManager.schedule);
        this._scheduleNextEvent();
    }

    reInit() {
        this._stopTimer();
        this._scheduleManager?.destroy();
        this._menu.clear();
        this._init();
    }

    disable() {
        this._stopTimer();

        if (this._wakeSignalId) {
            Gio.DBus.system.signal_unsubscribe(this._wakeSignalId);
            this._wakeSignalId = null;
        }
        this._settings?.destroy();

        this._scheduleManager?.destroy();
        this._scheduleManager = null;

        this._soundFile = null;

        this._menu?.clear();
        this._menu = null;

        this._indicator?.destroy();
        this._indicator = null;

        this._notifier?.destroy();
        this._notifier = null;

        this._settings = null;
    }
}
