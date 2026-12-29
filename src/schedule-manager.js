import Gio from "gi://Gio";
import GLib from "gi://GLib";
import { gettext as _ } from "resource:///org/gnome/shell/extensions/extension.js";
import { GeoclueService } from "./geoclue-service.js";
import { MawaqitClient } from "./providers/mawaqit-client.js";
import { PrayerTimesCalculator } from "./providers/prayer-times-calculator.js";

export class ScheduleManager {
    #settings;
    #metadata;
    #notifier;
    #refreshSchedule;
    #cancellable = null;
    #geoclue = null;
    schedule = null;

    constructor(settings, metadata, notifier, refreshSchedule) {
        this.#settings = settings;
        this.#metadata = metadata;
        this.#notifier = notifier;
        this.#refreshSchedule = refreshSchedule;
    }

    get nextPrayer() {
        return this.schedule.prayers[this.schedule.nextPrayerIndex];
    }
    get isLastPrayer() {
        return this.schedule.nextPrayerIndex === this.schedule.prayers.length - 1;
    }

    async buildSchedule() {
        const { cancellable, getTimes } = this.#createFetcher();
        try {
            const now = GLib.DateTime.new_now_local();
            let targetTimes = await getTimes(now);
            let nextPrayerIndex = null;

            if (now.compare(targetTimes.fajr) < 0) {
                const yesterdayTimes = await getTimes(now.add_days(-1));
                // new day but yesterday's isha hasn't passed
                if (now.compare(yesterdayTimes.isha) < 0) {
                    targetTimes = yesterdayTimes;
                    nextPrayerIndex = -1;
                } else {
                    nextPrayerIndex = 0;
                }
            } else if (now.compare(targetTimes.isha) >= 0) {
                // same day but isha has already arrived
                targetTimes = await getTimes(now.add_days(1));
                nextPrayerIndex = 0;
            }

            if (cancellable.is_cancelled()) return null;

            const prayers = this.#buildPrayerList(targetTimes);
            if (nextPrayerIndex === -1) {
                nextPrayerIndex = prayers.length - 1;
            } else if (nextPrayerIndex === null) {
                for (let i = 1; i < prayers.length; i++) {
                    if (prayers[i].time.compare(now) > 0) {
                        nextPrayerIndex = i;
                        break;
                    }
                }
            }
            this.schedule = { prayers, nextPrayerIndex };
            return true;
        } catch (e) {
            if (cancellable.is_cancelled()) return null;
            this.#notifier.notifyError(_("Failed to Build Schedule"), e.message);
            return false;
        }
    }

    async advanceToNextDay() {
        const { cancellable, getTimes } = this.#createFetcher();
        try {
            const tomorrowTimes = await getTimes(this.schedule.prayers[0].time.add_days(1));
            if (cancellable.is_cancelled()) return null;
            this.schedule = { prayers: this.#buildPrayerList(tomorrowTimes), nextPrayerIndex: 0 };
            return true;
        } catch (e) {
            if (cancellable.is_cancelled()) return null;
            this.#notifier.notifyError(_("Failed to Advance to New Day"), e.message);
            return false;
        }
    }

    #createFetcher() {
        this.#cancellable?.cancel();
        const cancellable = new Gio.Cancellable();
        this.#cancellable = cancellable;

        const schemaId = this.#metadata["settings-schema"];
        let mawaqit = null;
        let local = null;
        let fellBackToLocal = false;
        const getTimes = async (dateTime) => {
            if (cancellable.is_cancelled()) throw new Error("Cancelled");
            const ymd = dateTime.get_ymd();

            if (this.#settings.prayerTimeSource === "mawaqit" && !fellBackToLocal) {
                try {
                    mawaqit ??= await MawaqitClient.create(this.#settings.mawaqitSlug, schemaId, cancellable);
                    return mawaqit.getTimes(ymd);
                } catch (e) {
                    if (cancellable.is_cancelled()) throw e;
                    fellBackToLocal = true;
                    const locationType = this.#settings.isAutoLocation ? _("automatic location detection") : _("manual location");
                    this.#notifier.notifyError(_("Mawaqit Client Failed"), _("Defaulting to local calculations with %s: %s").format(locationType, e.message));
                }
            }

            if (this.#settings.isAutoLocation) this.#geoclue ??= new GeoclueService(this.#settings.locationRefreshInterval, schemaId, this.#notifier, this.#refreshSchedule);
            local ??= new PrayerTimesCalculator(
                (await this.#geoclue?.getLocation(cancellable)) ?? { latitude: this.#settings.latitude, longitude: this.#settings.longitude }, //
                this.#settings.asrMethod,
                this.#settings.presetMethod,
                this.#settings.fajrAngle,
                this.#settings.ishaAngle,
                this.#settings.highLatAdjustment,
            );
            return local.getTimes(ymd);
        };

        return { cancellable, getTimes };
    }

    #buildPrayerList(prayerTimes) {
        const iconPrefix = this.#metadata.path + "/assets/icons/";
        const iconSuffix = this.#settings.useSymbolicIcons ? "-symbolic.svg" : ".svg";
        const prayer = (id, name) => ({
            name,
            time: prayerTimes[id],
            icon: Gio.icon_new_for_string(iconPrefix + id + iconSuffix),
        });

        const fajr = prayer("fajr", _("Fajr"));
        const dhuhr = prayer("dhuhr", prayerTimes.dhuhr.get_day_of_week() === 5 ? _("Jumaah") : _("Dhuhr"));
        const asr = prayer("asr", _("Asr"));
        const maghrib = prayer("maghrib", _("Maghrib"));
        const isha = prayer("isha", _("Isha"));

        return this.#settings.isIncludeSunnah && prayerTimes.duha //
            ? [fajr, prayer("duha", _("Duha")), dhuhr, asr, maghrib, isha]
            : [fajr, dhuhr, asr, maghrib, isha];
    }

    destroy() {
        this.#geoclue?.destroy();
        this.#geoclue = null;
        this.#cancellable?.cancel();
        this.#cancellable = null;
    }
}
