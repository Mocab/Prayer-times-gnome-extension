import Adw from "gi://Adw";
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Gtk from "gi://Gtk";
import Soup from "gi://Soup";
import { ExtensionPreferences, gettext as _ } from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js";

export default class PrayerTimePreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const gSettings = this.getSettings();

        // tab 1: calculations
        const calcTab = new Adw.PreferencesPage({
            title: _("Calculations"),
            icon_name: "preferences-system-symbolic",
        });
        calcTab.add(this.#generalGroup(gSettings));
        calcTab.add(this.#localGroup(gSettings));
        const mawaqitGroup = this.#mawaqitGroup(gSettings, window);
        calcTab.add(mawaqitGroup);
        const syncMawaqitVisibility = () => {
            mawaqitGroup.visible = gSettings.get_string("prayer-time-source") === "mawaqit";
        };
        syncMawaqitVisibility();
        gSettings.connect("changed::prayer-time-source", syncMawaqitVisibility);
        window.add(calcTab);

        // tab 2: display & notifications
        const displayNotificationTab = new Adw.PreferencesPage({
            title: _("Display & Notifications"),
            icon_name: "preferences-desktop-display-symbolic",
        });
        displayNotificationTab.add(this.#displayGroup(gSettings));
        displayNotificationTab.add(this.#notificationGroup(gSettings));
        window.add(displayNotificationTab);
    }

    #bindMapping(gSettings, key, comboRow, mapArray) {
        const uiSignalId = comboRow.connect("notify::selected", () => gSettings.set_string(key, mapArray[comboRow.get_selected()].id));

        function updateUi() {
            comboRow.block_signal_handler(uiSignalId);
            const gSettingValue = gSettings.get_string(key);
            const index = mapArray.findIndex((object) => object.id === gSettingValue);
            comboRow.set_selected(index !== -1 ? index : 0);
            comboRow.unblock_signal_handler(uiSignalId);
        }
        updateUi();

        gSettings.connect(`changed::${key}`, updateUi);
    }
    #createComboRow({ gSettings, key, title, subtitle, entries }) {
        const row = new Adw.ComboRow({
            title,
            subtitle,
            model: new Gtk.StringList({ strings: entries.map((e) => e.name) }),
        });
        this.#bindMapping(gSettings, key, row, entries);
        return row;
    }

    // calculation tab

    #generalGroup(gSettings) {
        const group = new Adw.PreferencesGroup({
            title: _("General"),
        });

        group.add(
            this.#createComboRow({
                gSettings,
                key: "prayer-time-source",
                title: _("Source"),
                subtitle: _("Source used to get the prayer times."),
                entries: [
                    { id: "mawaqit", name: _("Mawaqit") },
                    { id: "local-calculation", name: _("Local calculation") },
                ],
            }),
        );

        const includeSunnahRow = new Adw.SwitchRow({
            title: _("Include sunnah prayers"),
        });
        group.add(includeSunnahRow);
        gSettings.bind("include-sunnah", includeSunnahRow, "active", Gio.SettingsBindFlags.DEFAULT);

        return group;
    }
    #localGroup(gSettings) {
        const group = new Adw.PreferencesGroup({
            title: _("Local Calculations"),
        });

        const isAutoLocation = new Adw.SwitchRow({
            title: _("Automatic location"),
            subtitle: _("Automatically find location. Will default to manual location if geoclue fails."),
        });
        group.add(isAutoLocation);
        gSettings.bind("auto-location", isAutoLocation, "active", Gio.SettingsBindFlags.DEFAULT);

        const locationRefreshRow = this.#createComboRow({
            gSettings,
            key: "location-refresh-interval",
            title: _("Location refresh interval"),
            subtitle: _("How often to check if you moved more than 5 km from your last automatic location and update prayer times."),
            entries: [
                { id: "on-startup", name: _("On startup") },
                { id: "hourly", name: _("Hourly") },
                { id: "every-6h", name: _("Every 6 hours") },
                { id: "daily", name: _("Daily") },
            ],
        });
        group.add(locationRefreshRow);
        gSettings.bind("auto-location", locationRefreshRow, "sensitive", Gio.SettingsBindFlags.GET);

        const customLocationRow = new Adw.ExpanderRow({
            title: _("Custom location"),
            subtitle: _('Used when "manual location" is selected or if Mawaqit and/or auto location fails.'),
        });
        const latitude = new Adw.SpinRow({
            title: _("Latitude"),
            subtitle: _("North-south coordinate."),
            digits: 4,
            adjustment: new Gtk.Adjustment({
                lower: -90.0,
                upper: 90.0,
                step_increment: 0.001,
                page_increment: 1,
            }),
        });
        customLocationRow.add_row(latitude);
        gSettings.bind("latitude", latitude, "value", Gio.SettingsBindFlags.DEFAULT);
        const longitude = new Adw.SpinRow({
            title: _("Longitude"),
            subtitle: _("East-west coordinate."),
            digits: 4,
            adjustment: new Gtk.Adjustment({
                lower: -180.0,
                upper: 180.0,
                step_increment: 0.001,
                page_increment: 1,
            }),
        });
        customLocationRow.add_row(longitude);
        gSettings.bind("longitude", longitude, "value", Gio.SettingsBindFlags.DEFAULT);
        group.add(customLocationRow);

        const presetMethods = [
            { id: "mwl", name: _("Muslim World League (London)") },
            { id: "egypt", name: _("Egyptian General Authority of Survey") },
            { id: "france", name: _("Musulmans de France") },
            { id: "isna", name: _("Islamic Society of North America") },
            { id: "karachi", name: _("Uni of Islamic Sciences (Karachi)") },
            { id: "turkey", name: _("Diyanet İşleri Başkanlığı (Turkey)") },
            { id: "makkah", name: _("Umm al-Qura Uni (Makkah)") },
            { id: "malaysia", name: _("Jabatan Kemajuan Islam Malaysia") },
            { id: "russia", name: _("Spiritual Administration of Muslims of Russia") },
            { id: "custom", name: _("Custom") },
        ];
        const presetMethodRow = this.#createComboRow({
            gSettings,
            key: "preset-methods",
            title: _("Preset methods"),
            subtitle: _("Preset Fajr and Isha angles."),
            entries: presetMethods,
        });
        group.add(presetMethodRow);
        const customMethodExpander = new Adw.ExpanderRow({
            title: _("Custom methods"),
        });
        const fajrAngle = new Adw.SpinRow({
            title: _("Fajr angle"),
            digits: 1,
            adjustment: new Gtk.Adjustment({
                lower: 0,
                upper: 20,
                step_increment: 0.5,
            }),
        });
        customMethodExpander.add_row(fajrAngle);
        gSettings.bind("fajr-angle", fajrAngle, "value", Gio.SettingsBindFlags.DEFAULT);
        const ishaAngle = new Adw.SpinRow({
            title: _("Isha angle"),
            digits: 1,
            adjustment: new Gtk.Adjustment({
                lower: 0,
                upper: 20,
                step_increment: 0.5,
            }),
        });
        customMethodExpander.add_row(ishaAngle);
        gSettings.bind("isha-angle", ishaAngle, "value", Gio.SettingsBindFlags.DEFAULT);
        group.add(customMethodExpander);
        const updateExpanderVisibility = () => {
            customMethodExpander.visible = presetMethods[presetMethodRow.get_selected()].id === "custom";
        };
        updateExpanderVisibility();
        presetMethodRow.connect("notify::selected", updateExpanderVisibility);

        group.add(
            this.#createComboRow({
                gSettings,
                key: "asr-method",
                title: _("Asr shadow method"),
                subtitle: _("Shadow length rule for Asr."),
                entries: [
                    { id: "standard", name: _("Hanbali, Maliki, Shafi") },
                    { id: "hanafi", name: _("Hanafi") },
                ],
            }),
        );

        group.add(
            this.#createComboRow({
                gSettings,
                key: "high-latitude-adjustment",
                title: _("High latitude adjustment"),
                subtitle: _("High-latitude adjustment rule."),
                entries: [
                    { id: "night-middle", name: _("Middle of night") },
                    { id: "night-seventh", name: _("One seventh of night") },
                    { id: "angle", name: _("Angle based") },
                ],
            }),
        );

        return group;
    }
    #mawaqitGroup(gSettings, window) {
        const group = new Adw.PreferencesGroup({
            title: _("Mawaqit"),
            description: _("Prayer data from %s. On failure, falls back to local calculation mode.").format('<a href="https://mawaqit.net/">Mawaqit</a>'),
        });

        const savedSlug = gSettings.get_string("mawaqit-slug");

        const mosqueSlugInput = new Adw.EntryRow({ title: _("Mosque slug"), text: savedSlug, show_apply_button: true });

        mosqueSlugInput.add_suffix(
            new Gtk.Image({
                icon_name: "dialog-information-symbolic",
                tooltip_text: _("The unique identifier from the mosque's URL."),
            }),
        );

        const slugStatusIcon = new Gtk.Image({ visible: false });
        function setStatus(type, tooltip = null) {
            slugStatusIcon.css_classes = [type];
            slugStatusIcon.icon_name = type === "success" ? "emblem-ok-symbolic" : "dialog-error-symbolic";
            slugStatusIcon.tooltip_text = tooltip;
            slugStatusIcon.visible = true;
        }
        if (savedSlug) setStatus("success", _("OK"));
        mosqueSlugInput.add_prefix(slugStatusIcon);

        const slugSpinner = new Gtk.Spinner({ visible: false });
        mosqueSlugInput.add_prefix(slugSpinner);

        group.add(mosqueSlugInput);

        let httpSession = null;
        let activeCancellable = null;
        window.connect("close-request", () => {
            activeCancellable?.cancel();
            httpSession?.abort();
        });
        mosqueSlugInput.connect("notify::text", () => {
            slugStatusIcon.visible = false;
        });
        mosqueSlugInput.connect("apply", () => {
            const slug = mosqueSlugInput.text.trim();
            if (!slug) {
                setStatus("error", _("Slug cannot be empty"));
                return;
            }

            httpSession ??= new Soup.Session({ timeout: 5 });
            activeCancellable?.cancel();
            const cancellable = new Gio.Cancellable();
            activeCancellable = cancellable;

            slugStatusIcon.visible = false;
            mosqueSlugInput.sensitive = false;
            slugSpinner.start();
            slugSpinner.visible = true;

            const message = Soup.Message.new("HEAD", "https://mawaqit.net/en/" + encodeURIComponent(slug));
            httpSession.send_and_read_async(message, GLib.PRIORITY_DEFAULT, cancellable, (session, result) => {
                try {
                    session.send_and_read_finish(result);
                    if (cancellable.is_cancelled()) return;

                    const statusCode = message.status_code;
                    if (statusCode !== Soup.Status.OK) throw new Error(_("Server returned HTTP %d").format(statusCode));

                    setStatus("success", _("OK"));
                    gSettings.set_string("mawaqit-slug", slug);
                } catch (e) {
                    if (cancellable.is_cancelled() || e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)) return;
                    setStatus("error", _("Failed: %s").format(e.message));
                } finally {
                    if (!cancellable.is_cancelled()) {
                        slugSpinner.visible = false;
                        slugSpinner.stop();
                        mosqueSlugInput.sensitive = true;
                    }
                }
            });
        });

        return group;
    }

    // display & notifications tab

    #displayGroup(gSettings) {
        const group = new Adw.PreferencesGroup({
            title: _("Display"),
        });

        group.add(
            this.#createComboRow({
                gSettings,
                key: "display-mode",
                title: _("Display mode"),
                subtitle: _("Show a live countdown or a static time."),
                entries: [
                    { id: "countdown", name: _("Countdown") },
                    { id: "time", name: _("Time") },
                ],
            }),
        );

        group.add(
            this.#createComboRow({
                gSettings,
                key: "indicator-style",
                title: _("Indicator style"),
                subtitle: _("Show the prayer name, icon, or both in the indicator."),
                entries: [
                    { id: "name", name: _("Name") },
                    { id: "icon", name: _("Icon") },
                    { id: "both", name: _("Icon & name") },
                ],
            }),
        );

        group.add(
            this.#createComboRow({
                gSettings,
                key: "indicator-alignment",
                title: _("Indicator alignment"),
                subtitle: _("Where the indicator appears on the GNOME bar."),
                entries: [
                    { id: "left", name: _("Left") },
                    { id: "center", name: _("Center") },
                    { id: "right", name: _("Right") },
                ],
            }),
        );

        const indicatorOrderRow = new Adw.SpinRow({
            title: _("Indicator order"),
            subtitle: _("Order inside the panel section, from leftmost (0) to rightmost (10)."),
            adjustment: new Gtk.Adjustment({ lower: 0, upper: 10, step_increment: 1 }),
        });
        group.add(indicatorOrderRow);
        gSettings.bind("indicator-order", indicatorOrderRow, "value", Gio.SettingsBindFlags.DEFAULT);

        const useSymbolicIconsRow = new Adw.SwitchRow({
            title: _("Use symbolic icons"),
            subtitle: _("Use monochrome icons instead of full-color icons."),
        });
        group.add(useSymbolicIconsRow);
        gSettings.bind("use-symbolic-icons", useSymbolicIconsRow, "active", Gio.SettingsBindFlags.DEFAULT);

        return group;
    }
    #notificationGroup(gSettings) {
        const group = new Adw.PreferencesGroup({
            title: _("Notifications"),
        });

        const notifyPrayerRow = new Adw.SwitchRow({
            title: _("Send notifications"),
            subtitle: _("Send a notification for reminders and prayers."),
        });
        group.add(notifyPrayerRow);
        gSettings.bind("notify-prayer", notifyPrayerRow, "active", Gio.SettingsBindFlags.DEFAULT);

        const soundPlayerRow = new Adw.SwitchRow({
            title: _("Play takbir for prayers"),
        });
        group.add(soundPlayerRow);
        gSettings.bind("sound-player", soundPlayerRow, "active", Gio.SettingsBindFlags.DEFAULT);

        const reminderRow = new Adw.SpinRow({
            title: _("Number of minutes to notify before prayer"),
            adjustment: new Gtk.Adjustment({
                lower: 0,
                upper: 20,
                step_increment: 1,
                page_increment: 5,
            }),
        });
        group.add(reminderRow);
        gSettings.bind("reminder", reminderRow, "value", Gio.SettingsBindFlags.DEFAULT);

        return group;
    }
}
