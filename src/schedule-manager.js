import Gio from "gi://Gio";
import GLib from "gi://GLib";
import { gettext as _ } from "resource:///org/gnome/shell/extensions/extension.js";
import { GeoclueService } from "./geoclue-service.js";
import { MawaqitClient } from "./providers/mawaqit-client.js";
import { PrayerTimesCalculator } from "./providers/prayer-times-calculator.js";

class TimeFetcher {
    #settings;
    #schemaId;
    #notifier;
    #cancellable;
    #geoclue;
    #timezone;
    #location;
    #mawaqit = null;
    #isFallbackToLocal = false;

    constructor(settings, schemaId, notifier, cancellable, geoclue) {
        this.#settings = settings;
        this.#schemaId = schemaId;
        this.#notifier = notifier;
        this.#cancellable = cancellable;
        this.#geoclue = geoclue;
        this.#timezone = GLib.TimeZone.new_local();
    }

    get isCancelled() {
        return this.#cancellable.is_cancelled();
    }

    async get(dateTime) {
        if (this.isCancelled) throw new Error("Cancelled");

        const ymd = dateTime.get_ymd();

        if (this.#settings.prayerTimeSource === "mawaqit" && !this.#isFallbackToLocal) {
            try {
                this.#mawaqit ??= await MawaqitClient.create(this.#settings, this.#schemaId, this.#cancellable);
                return await this.#mawaqit.getTimes(ymd);
            } catch (e) {
                if (this.isCancelled) throw e;
                this.#isFallbackToLocal = true;
                const locationType = this.#settings.isAutoLocation ? _("automatic location detection") : _("manual location");
                this.#notifier.notifyError(_("Mawaqit Client Failed"), _("Defaulting to local calculations with %s: %s").format(locationType, e.message));
            }
        }

        this.#location ??= (await this.#geoclue?.getLocation(this.#cancellable)) ?? { latitude: this.#settings.latitude, longitude: this.#settings.longitude };
        return new PrayerTimesCalculator(
            ymd,
            this.#timezone,
            this.#location,
            {
                id: this.#settings.presetMethod,
                fajr: this.#settings.fajrAngle,
                isha: this.#settings.ishaAngle,
            },
            this.#settings.asrMethod,
            this.#settings.highLatAdjustment,
        );
    }
}

export class ScheduleManager {
    #settings;
    #metadata;
    #notifier;
    #schedule = { prayers: [], nextPrayerIndex: 0 };
    #cancellable = null;
    #geoclue = null;

    constructor(settings, metadata, notifier, onLocationChange) {
        this.#settings = settings;
        this.#metadata = metadata;
        this.#notifier = notifier;
        if (this.#settings.isAutoLocation) {
            this.#geoclue = new GeoclueService(settings, metadata["settings-schema"], notifier, onLocationChange);
        }
    }

    get schedule() {
        return this.#schedule;
    }
    get nextPrayer() {
        return this.#schedule.prayers[this.#schedule.nextPrayerIndex];
    }
    get nextPrayerIndex() {
        return this.#schedule.nextPrayerIndex;
    }

    async buildSchedule() {
        const fetcher = this.#createFetcher();
        try {
            const now = GLib.DateTime.new_now_local();
            const todayTimes = await fetcher.get(now);

            let prayers, nextPrayerIndex;

            if (now.compare(todayTimes.fajr) < 0) {
                const yesterdayTimes = await fetcher.get(now.add_days(-1));
                // edge case: new day, but yesterday's isha hasn't passed
                if (now.compare(yesterdayTimes.isha) < 0) {
                    prayers = this.#buildPrayerList(yesterdayTimes);
                    nextPrayerIndex = prayers.length - 1;
                } else {
                    prayers = this.#buildPrayerList(todayTimes);
                    nextPrayerIndex = 0;
                }
            } else if (now.compare(todayTimes.isha) >= 0) {
                const tomorrowTimes = await fetcher.get(now.add_days(1));
                prayers = this.#buildPrayerList(tomorrowTimes);
                nextPrayerIndex = 0;
            } else {
                prayers = this.#buildPrayerList(todayTimes);
                nextPrayerIndex = prayers.findIndex((p) => p.time.compare(now) > 0);
            }

            if (fetcher.isCancelled) return false;
            this.#schedule = { prayers, nextPrayerIndex };
            return true;
        } catch (e) {
            if (!fetcher.isCancelled) this.#notifier.notifyError(_("Failed to Build Schedule"), e.message);
        }
        return false;
    }

    async advanceToNextPrayer() {
        if (this.#schedule.nextPrayerIndex < this.#schedule.prayers.length - 1) {
            return ++this.#schedule.nextPrayerIndex;
        }

        const fetcher = this.#createFetcher();
        try {
            const tomorrowTimes = await fetcher.get(this.#schedule.prayers[0].time.add_days(1));
            if (fetcher.isCancelled) return false;
            this.#schedule = { prayers: this.#buildPrayerList(tomorrowTimes), nextPrayerIndex: 0 };
            return 0;
        } catch (e) {
            if (!fetcher.isCancelled) this.#notifier.notifyError(_("Failed to Advance to New Day"), e.message);
            return null;
        }
    }

    #createFetcher() {
        this.#cancellable?.cancel();
        this.#cancellable = new Gio.Cancellable();
        return new TimeFetcher(this.#settings, this.#metadata["settings-schema"], this.#notifier, this.#cancellable, this.#geoclue);
    }

    #buildPrayerList(prayerTimes) {
        const prayer = (id, name) => ({ id, name, time: prayerTimes[id] ?? null, icon: this.#createIcon(id) });

        const fajr = prayer("fajr", _("Fajr"));
        const dhuhr = prayer("dhuhr", prayerTimes.dhuhr.get_day_of_week() === 5 ? _("Jumaah") : _("Dhuhr"));
        const asr = prayer("asr", _("Asr"));
        const maghrib = prayer("maghrib", _("Maghrib"));
        const isha = prayer("isha", _("Isha"));

        return this.#settings.isIncludeSunnah && prayerTimes.duha //
            ? [fajr, prayer("duha", _("Duha")), dhuhr, asr, maghrib, isha]
            : [fajr, dhuhr, asr, maghrib, isha];
    }

    #createIcon(id) {
        const iconSuffix = this.#settings.useSymbolicIcons ? "-symbolic.svg" : ".svg";
        return Gio.icon_new_for_string(this.#metadata.path + "/assets/icons/" + id + iconSuffix);
    }

    destroy() {
        if (this.#geoclue) {
            this.#geoclue.destroy();
            this.#geoclue = null;
        }
        if (this.#cancellable) {
            this.#cancellable.cancel();
            this.#cancellable = null;
        }
    }
}
