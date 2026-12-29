import Geoclue from "gi://Geoclue";
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import { gettext as _ } from "resource:///org/gnome/shell/extensions/extension.js";

export class GeoclueService {
    #schemaId;
    #notifier;
    #location = null;
    #timeoutId = null;

    constructor(schemaId, notifier) {
        this.#schemaId = schemaId;
        this.#notifier = notifier;
    }

    async getLocation(cancellable) {
        if (this.#location) return this.#location;

        try {
            const location = await this.#getGeoclueLocation(cancellable);
            if (cancellable.is_cancelled()) throw new Error("Cancelled");
            this.#location = location;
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

    destroy() {}
}
