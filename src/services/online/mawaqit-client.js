import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Soup from "gi://Soup";
import { gettext as _ } from "resource:///org/gnome/shell/extensions/extension.js";

Gio._promisify(Gio.File.prototype, "load_contents_async", "load_contents_finish");
Gio._promisify(Gio.File.prototype, "make_directory_async", "make_directory_finish");
Gio._promisify(Gio.File.prototype, "replace_contents_bytes_async", "replace_contents_finish");
Gio._promisify(Soup.Session.prototype, "send_and_read_async", "send_and_read_finish");

export class MawaqitClient {
    #cache;
    #timezone;

    static async create(settings, extensionName, cancellable = null) {
        const trimmedSlug = settings.mawaqitSlug.trim();
        if (!trimmedSlug) throw new Error(_("Empty Mawaqit mosque slug"));

        const client = new MawaqitClient();
        client.#cache = await client.#generateCache(trimmedSlug, schemaId, cancellable);

        client.#timezone = GLib.TimeZone.new_identifier(client.#cache.timezone);
        if (!client.#timezone) throw new Error(_("Failed to parse timezone from Mawaqit"));

        return client;
    }

    getTimes([year, month, day]) {
        // calendar months are 0 indexed, day are 1 indexed strings.
        const prayers = this.#cache.calendar[month - 1]?.[String(day)];
        if (!Array.isArray(prayers) || prayers.length < 5 || prayers.length > 6) throw new Error(_("Unexpected prayer data structure or array length"));

        const toGDateTime = (timeStr) => {
            const timeArr = timeStr.split(":");
            if (timeArr.length !== 2) throw new Error(_("Unexpected prayer time format"));

            const hh = Number(timeArr[0]);
            const mm = Number(timeArr[1]);
            if (!Number.isInteger(hh) || !Number.isInteger(mm)) throw new Error(_("Unexpected prayer time format"));

            return GLib.DateTime.new(this.#timezone, year, month, day, hh, mm, 0);
        };

        // prayers format: [fajr, shuruq?, dhuhr, asr, maghrib, isha]
        const maghrib = toGDateTime(prayers.at(-2));
        const isha = toGDateTime(prayers.at(-1));
        return {
            fajr: toGDateTime(prayers[0]),
            duha: prayers.length === 6 ? toGDateTime(prayers[1]).add_minutes(15) : null,
            dhuhr: toGDateTime(prayers.at(-4)),
            asr: toGDateTime(prayers.at(-3)),
            maghrib,
            isha: isha.compare(maghrib) > 0 ? isha : isha.add_days(1),
        };
    }

    async #generateCache(slug, schemaId, cancellable) {
        const userCacheDir = GLib.get_user_cache_dir();

        // cleanup deprecated folder
        Gio.File.new_for_path(userCacheDir + "/Prayer Times").query_info_async(Gio.FILE_ATTRIBUTE_STANDARD_TYPE, Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, GLib.PRIORITY_DEFAULT, null, (dir, result) => {
            try {
                dir.query_info_finish(result);
            } catch {
                return;
            }

            dir.get_child("mawaqit-cache.json").delete_async(GLib.PRIORITY_DEFAULT, null, (file, result) => {
                try {
                    file.delete_finish(result);
                } catch {}
                dir.delete_async(GLib.PRIORITY_DEFAULT, null, (dir, result) => {
                    try {
                        dir.delete_finish(result);
                    } catch {}
                });
            });
        });

        const cacheDir = Gio.File.new_for_path(userCacheDir + "/" + schemaId);
        const cacheFile = cacheDir.get_child("mawaqit-cache.json");
        const nowUnix = Math.floor(GLib.get_real_time() / 1e6);

        const textDecoder = new TextDecoder();

        const diskCache = await this.#readDiskCache(cacheFile, textDecoder, slug, nowUnix, cancellable);
        if (cancellable?.is_cancelled()) throw new Error("Cancelled");
        if (diskCache) return diskCache;

        const freshCache = {
            slug,
            last_updated_unix: nowUnix,
            ...(await this.#fetchCalendarOnline(textDecoder, slug, cancellable)),
        };
        this.#writeDiskCache(cacheDir, cacheFile, freshCache);
        return freshCache;
    }
    async #readDiskCache(cacheFile, textDecoder, slug, nowUnix, cancellable) {
        try {
            const [contents] = await cacheFile.load_contents_async(cancellable);
            const parsedData = JSON.parse(textDecoder.decode(contents));

            // 30 days cache invalidation
            if (slug === parsedData.slug && nowUnix - parsedData.last_updated_unix <= 2592000) return parsedData;
        } catch (e) {
            if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)) throw e;
        }
        return null;
    }
    async #writeDiskCache(cacheDir, cacheFile, cache) {
        try {
            await cacheDir.make_directory_async(GLib.PRIORITY_DEFAULT, null);
        } catch (e) {
            if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS)) {
                console.error("MawaqitClient: Failed to create cache directory: %s".format(e.message));
                return;
            }
        }
        try {
            await cacheFile.replace_contents_bytes_async(new GLib.Bytes(JSON.stringify(cache)), null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
        } catch (e) {
            console.warn("MawaqitClient: Failed to update the Mawaqit prayers cache: %s".format(e.message));
        }
    }
    async #fetchCalendarOnline(textDecoder, slug, cancellable) {
        const session = new Soup.Session({ timeout: 5 });
        const message = Soup.Message.new("GET", "https://mawaqit.net/en/" + encodeURIComponent(slug));
        if (!message) throw new Error(_("Invalid Mawaqit mosque URL slug"));

        const bytes = await session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, cancellable);
        if (cancellable?.is_cancelled()) throw new Error("Cancelled");
        if (message.get_status() !== Soup.Status.OK) throw new Error(_("Network error: HTTP %s").format(message.get_status()));

        const data = bytes.get_data();
        if (!data) throw new Error(_("Empty response from Mawaqit"));
        const htmlString = textDecoder.decode(data);
        const timezoneMatch = htmlString.match(/"timezone"\s*:\s*"([^"]+)"/);
        const calendarMatch = htmlString.match(/"calendar"\s*:\s*(\[\s*\{[\s\S]*?\}\s*\])/);
        if (!timezoneMatch || !calendarMatch) throw new Error(_("Failed to parse prayer schedule from Mawaqit"));

        const calendar = JSON.parse(calendarMatch[1]);
        if (!Array.isArray(calendar) || calendar.length !== 12) throw new Error(_("Expected calendar to be 12 months long"));

        return {
            timezone: timezoneMatch[1].replaceAll("\\/", "/"),
            calendar,
        };
    }
}
