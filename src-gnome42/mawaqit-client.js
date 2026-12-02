const { Gio, GLib } = imports.gi;
const Me = imports.misc.extensionUtils.getCurrentExtension();
const { httpGet } = Me.imports.http;

Gio._promisify(Gio.File.prototype, "load_contents_async", "load_contents_finish");

var MawaqitClient = class MawaqitClient {
    constructor(extensionName, slug) {
        this._extensionName = extensionName;
        this._slug = slug;
        this._cache = null;
    }

    async fetchPrayerTimes([year, month, day]) {
        if (!this._cache) {
            const cacheDir = Gio.File.new_for_path(`${GLib.get_user_cache_dir()}/${this._extensionName}`);
            const file = cacheDir.get_child("mawaqit-cache.json");

            try {
                const [contents] = await file.load_contents_async(null);
                const parsedData = JSON.parse(new TextDecoder().decode(contents));

                if (this._slug === parsedData.slug && GLib.DateTime.new_now_local().to_unix() - parsedData.last_updated_unix <= 2592000) {
                    this._cache = parsedData;
                }
            } catch (e) {
                // no cache or corrupted, fetch online
            }

            if (!this._cache) {
                const freshCache = await this._fetchOnline();
                this._cache = freshCache;

                try {
                    if (!cacheDir.query_exists(null)) cacheDir.make_directory_with_parents(null);
                    file.replace_contents(JSON.stringify(freshCache), null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
                } catch (e) {
                    logError(e, "MawaqitClient: failed to write cache file");
                }
            }
        }

        // calendar: months are 0 indexed, key string for days; prayer day format: fajr, ...extra?, shuruq?, dhuhr, asr, maghrib, isha.
        const prayers = this._cache.calendar[month - 1][day.toString()];
        if (!prayers || prayers.length < 5) throw new Error("Unexpected prayer data structure or array length");

        const tz = GLib.TimeZone.new_identifier(this._cache.timezone);
        const convertToGDateTime = (prayerTimeStr) => GLib.DateTime.new(tz, year, month, day, +prayerTimeStr.slice(0, 2), +prayerTimeStr.slice(3, 5), 0);

        return {
            fajr: convertToGDateTime(prayers[0]),
            duha: prayers.length >= 6 ? convertToGDateTime(prayers[prayers.length - 5]).add_minutes(15) : null,
            dhuhr: convertToGDateTime(prayers[prayers.length - 4]),
            asr: convertToGDateTime(prayers[prayers.length - 3]),
            maghrib: convertToGDateTime(prayers[prayers.length - 2]),
            isha: convertToGDateTime(prayers[prayers.length - 1]),
        };
    }

    async _fetchOnline() {
        if (!this._slug) throw new Error("No Mawaqit mosque selected.");

        const htmlString = await httpGet(`https://mawaqit.net/en/${encodeURIComponent(this._slug)}`);
        const timezoneMatch = htmlString.match(/"timezone"\s*:\s*"([^"]+)"/);
        const calendarMatch = htmlString.match(/"calendar"\s*:\s*(\[\s*\{[\s\S]*?\}\s*\])/);
        if (!timezoneMatch || !calendarMatch) throw new Error("Failed to parse prayer schedule from Mawaqit.");
        const calendar = JSON.parse(calendarMatch[1]);
        if (calendar.length !== 12) throw new Error("Expected calendar to be 12 months long.");

        return {
            slug: this._slug,
            last_updated_unix: GLib.DateTime.new_now_local().to_unix(),
            timezone: timezoneMatch[1].replace(/\\\//g, "/"),
            calendar,
        };
    }
};
