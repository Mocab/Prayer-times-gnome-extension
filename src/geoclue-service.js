import Geoclue from "gi://Geoclue";
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import { gettext as _ } from "resource:///org/gnome/shell/extensions/extension.js";

export class GeoclueService {
    #locationRefreshInterval;
    #schemaId;
    #notifier;
    #refreshSchedule;
    #location = null;
    #timeoutId = null;
    #watchdogCancellable = null;

    constructor(locationRefreshInterval, schemaId, notifier, refreshSchedule) {
        this.#locationRefreshInterval = locationRefreshInterval;
        this.#schemaId = schemaId;
        this.#notifier = notifier;
        this.#refreshSchedule = refreshSchedule;
    }

    async getLocation(cancellable) {
        if (this.#location) return this.#location;

        try {
            const location = await this.#getGeoclueLocation(cancellable);
            if (cancellable.is_cancelled()) throw new Error("Cancelled");
            this.#location = location;
            this.#scheduleLocationRefresh();
        } catch (e) {
            if (cancellable.is_cancelled()) throw e;
            this.#notifier.notifyError(_("Failed to Find Location Automatically"), _("Defaulting to manual location: %s").format(e.message));
        }

        return this.#location;
    }

    #getGeoclueLocation(cancellable) {
        return new Promise((resolve, reject) => {
            Geoclue.Simple.new_with_thresholds(this.#schemaId, Geoclue.AccuracyLevel.NEIGHBORHOOD, 600, 5000, cancellable, (_source, result) => {
                let proxy = null;
                try {
                    proxy = Geoclue.Simple.new_with_thresholds_finish(result);
                    const location = proxy.get_location();
                    if (!location) throw new Error(_("Automatic location is unavailable."));
                    resolve({ latitude: location.latitude, longitude: location.longitude });
                } catch (e) {
                    reject(e);
                } finally {
                    proxy?.get_client()?.call_stop(null, null);
                }
            });
        });
    }

    #scheduleLocationRefresh() {
        if (this.#timeoutId) {
            GLib.source_remove(this.#timeoutId);
            this.#timeoutId = null;
        }
        let hours;
        switch (this.#locationRefreshInterval) {
            case "on-startup":
                return;
            case "hourly":
                hours = 1;
                break;
            case "every-6h":
                hours = 6;
                break;
            default:
                hours = 24;
        }
        this.#timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, hours * 3600, () => {
            this.#checkLocationChange();
            return GLib.SOURCE_CONTINUE;
        });
    }
    async #checkLocationChange() {
        this.#watchdogCancellable?.cancel();
        const cancellable = new Gio.Cancellable();
        this.#watchdogCancellable = cancellable;

        try {
            const currentLocation = await this.#getGeoclueLocation(cancellable);
            if (cancellable.is_cancelled()) return;
            if (this.#hasLocationChangedSignificantly(currentLocation)) {
                this.#location = currentLocation;
                this.#refreshSchedule();
            }
        } catch (e) {
            if (cancellable.is_cancelled()) return;
            this.#notifier.notifyError(_("Failed to Check For Location Changes"), _("Any location changes will be ignored: %s").format(e.message));
        } finally {
            if (this.#watchdogCancellable === cancellable) this.#watchdogCancellable = null;
        }
    }
    #hasLocationChangedSignificantly(currentLocation) {
        const kmPerLatitudeDegree = 111.32;

        const dLatitudeKm = (currentLocation.latitude - this.#location.latitude) * kmPerLatitudeDegree;

        const rawLonDelta = Math.abs(currentLocation.longitude - this.#location.longitude);
        const dLongitudeDegree = rawLonDelta > 180 ? 360 - rawLonDelta : rawLonDelta;
        const dLongitudeKm = dLongitudeDegree * kmPerLatitudeDegree * Math.cos(((currentLocation.latitude + this.#location.latitude) * Math.PI) / 360);

        return dLatitudeKm ** 2 + dLongitudeKm ** 2 >= 25; // (5km)^2
    }

    destroy() {
        if (this.#timeoutId) {
            GLib.source_remove(this.#timeoutId);
            this.#timeoutId = null;
        }
        this.#watchdogCancellable?.cancel();
        this.#watchdogCancellable = null;
    }
}
