import Geoclue from "gi://Geoclue";
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import { gettext as _ } from "resource:///org/gnome/shell/extensions/extension.js";

export class GeoclueService {
    #settings;
    #schemaId;
    #notifier;
    #onLocationChange;
    #location = null;
    #timeoutId = null;
    #watchdogCancellable = null;

    constructor(settings, schemaId, notifier, onLocationChange) {
        this.#settings = settings;
        this.#schemaId = schemaId;
        this.#notifier = notifier;
        this.#onLocationChange = onLocationChange;
    }

    async getLocation(cancellable) {
        try {
            const location = await this.#getGeoclueLocation(cancellable);
            if (cancellable.is_cancelled()) throw new Error("Cancelled");
            this.#location = location;

            if (this.#timeoutId) {
                GLib.source_remove(this.#timeoutId);
                this.#timeoutId = null;
            }
            let locationRefreshIntervalHours;
            switch (this.#settings.locationRefreshInterval) {
                case "on-startup":
                    return;
                case "hourly":
                    locationRefreshIntervalHours = 1;
                    break;
                case "every-6h":
                    locationRefreshIntervalHours = 6;
                    break;
                default:
                    locationRefreshIntervalHours = 24;
            }
            this.#timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, locationRefreshIntervalHours * 3600, () => {
                this.#checkLocationChange();
                return GLib.SOURCE_CONTINUE;
            });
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
                    proxy?.get_client().call_stop(null, null);
                }
            });
        });
    }

    async #checkLocationChange() {
        this.#watchdogCancellable?.cancel();
        this.#watchdogCancellable = new Gio.Cancellable();

        try {
            const currentLocation = await this.#getGeoclueLocation(this.#watchdogCancellable);
            if (this.#watchdogCancellable.is_cancelled()) throw new Error("Cancelled");
            if (this.#hasLocationChangedSignificantly(currentLocation)) {
                this.#location = currentLocation;
                this.#onLocationChange();
            }
        } catch {
            if (this.#watchdogCancellable.is_cancelled()) throw e;
            this.#notifier.notifyError(_("Failed to Check For Location Changes"), _("Any location changes will be ignored: %s").format(e.message));
        }
    }
    #hasLocationChangedSignificantly(currentLocation) {
        const kmPerLatitudeDegree = 111.32;

        const dLatitudeKm = Math.abs(currentLocation.latitude - this.#location.latitude) * kmPerLatitudeDegree;

        const rawLonDelta = Math.abs(currentLocation.longitude - this.#location.longitude);
        const dLongitudeDegree = rawLonDelta > 180 ? 360 - rawLonDelta : rawLonDelta;
        const dLongitudeKm = dLongitudeDegree * kmPerLatitudeDegree * Math.cos(((currentLocation.latitude + this.#location.latitude) * Math.PI) / 360);

        return Math.sqrt(dLatitudeKm ** 2 + dLongitudeKm ** 2) >= 5; // 5km
    }

    destroy() {
        if (this.#timeoutId) {
            GLib.source_remove(this.#timeoutId);
            this.#timeoutId = null;
        }
        if (this.#watchdogCancellable) {
            this.#watchdogCancellable.cancel();
            this.#watchdogCancellable = null;
        }
    }
}
