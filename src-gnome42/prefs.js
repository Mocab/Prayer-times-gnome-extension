const { Adw, Gio, GLib, Gtk } = imports.gi;
const ExtensionUtils = imports.misc.extensionUtils;

const Gettext = imports.gettext;

const Me = ExtensionUtils.getCurrentExtension();
const _ = Gettext.domain(Me.metadata["gettext-domain"]).gettext;
const { httpGet } = Me.imports.http;

function init() {
    ExtensionUtils.initTranslations();
}

function fillPreferencesWindow(window) {
    const gSettings = ExtensionUtils.getSettings();

    const calcTab = new Adw.PreferencesPage({ title: _("Calculations"), icon_name: "preferences-system-symbolic" });
    calcTab.add(sourceGroup(gSettings));
    calcTab.add(locationGroup(gSettings));
    const mawaqit = mawaqitGroup(gSettings);
    calcTab.add(mawaqit);
    const syncMawaqitVisibility = () => (mawaqit.visible = gSettings.get_string("source") === "mawaqit");
    syncMawaqitVisibility();
    gSettings.connect("changed::source", syncMawaqitVisibility);
    window.add(calcTab);

    const displayTab = new Adw.PreferencesPage({ title: _("Display & Notifications"), icon_name: "system-run-symbolic" });
    displayTab.add(displayGroup(gSettings));
    displayTab.add(notificationGroup(gSettings));
    window.add(displayTab);
}

function bindMapping(gSettings, key, comboRow, mapArray) {
    const uiSignalId = comboRow.connect("notify::selected", () => gSettings.set_string(key, mapArray[comboRow.get_selected()].id));

    const updateUi = () => {
        comboRow.block_signal_handler(uiSignalId);
        const index = mapArray.findIndex((o) => o.id === gSettings.get_string(key));
        comboRow.set_selected(index !== -1 ? index : 0);
        comboRow.unblock_signal_handler(uiSignalId);
    };
    updateUi();
    gSettings.connect(`changed::${key}`, updateUi);
}

function comboRow(gSettings, key, title, options, subtitle = null) {
    const model = new Gtk.StringList();
    for (const o of options) model.append(o.name);
    const row = new Adw.ComboRow({ title, model });
    if (subtitle) row.subtitle = subtitle;
    bindMapping(gSettings, key, row, options);
    return row;
}

function switchRow(gSettings, key, title, subtitle = null) {
    const toggle = new Gtk.Switch({ valign: Gtk.Align.CENTER });
    const row = new Adw.ActionRow({ title, activatable_widget: toggle });
    if (subtitle) row.subtitle = subtitle;
    row.add_suffix(toggle);
    gSettings.bind(key, toggle, "active", Gio.SettingsBindFlags.DEFAULT);
    return row;
}

function spinRow(gSettings, key, title, { lower, upper, step, page = 1, digits = 0 }) {
    const spin = new Gtk.SpinButton({
        valign: Gtk.Align.CENTER,
        digits,
        adjustment: new Gtk.Adjustment({ lower, upper, step_increment: step, page_increment: page }),
    });
    const row = new Adw.ActionRow({ title, activatable_widget: spin });
    row.add_suffix(spin);
    gSettings.bind(key, spin, "value", Gio.SettingsBindFlags.DEFAULT);
    return row;
}

function sourceGroup(gSettings) {
    const group = new Adw.PreferencesGroup({ title: _("Sources") });
    group.add(
        comboRow(gSettings, "source", _("Source"), [
            { id: "mawaqit", name: _("Mawaqit") },
            { id: "auto", name: _("Automatic Location") },
            { id: "manual", name: _("Manual Location") },
        ])
    );
    return group;
}

function locationGroup(gSettings) {
    const group = new Adw.PreferencesGroup({ title: _("Location Calculations") });

    const customLocation = new Adw.ExpanderRow({
        title: _("Custom location"),
        subtitle: _('Used when "manual location" is selected or if Mawaqit and/or auto location fails.'),
    });
    customLocation.add_row(spinRow(gSettings, "latitude", _("Latitude"), { lower: -90, upper: 90, step: 0.001, digits: 4 }));
    customLocation.add_row(spinRow(gSettings, "longitude", _("Longitude"), { lower: -180, upper: 180, step: 0.001, digits: 4 }));
    group.add(customLocation);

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
    const presetRow = comboRow(gSettings, "preset-methods", _("Preset methods"), presetMethods);
    group.add(presetRow);

    const customMethod = new Adw.ExpanderRow({ title: _("Custom methods") });
    customMethod.add_row(spinRow(gSettings, "fajr-angle", _("Fajr angle"), { lower: 0, upper: 20, step: 0.5, digits: 1 }));
    customMethod.add_row(spinRow(gSettings, "isha-angle", _("Isha angle"), { lower: 0, upper: 20, step: 0.5, digits: 1 }));
    group.add(customMethod);
    const syncCustomVisibility = () => (customMethod.visible = presetMethods[presetRow.selected].id === "custom");
    syncCustomVisibility();
    presetRow.connect("notify::selected", syncCustomVisibility);

    group.add(
        comboRow(gSettings, "asr-method", _("Asr shadow method"), [
            { id: "standard", name: _("Hanbali, Maliki, Shafi") },
            { id: "hanafi", name: _("Hanafi") },
        ])
    );

    group.add(
        comboRow(gSettings, "high-latitude-adjustment", _("High latitude adjustment"), [
            { id: "night-middle", name: _("Middle of night") },
            { id: "night-seventh", name: _("One seventh of night") },
            { id: "angle", name: _("Angle based") },
        ])
    );

    group.add(switchRow(gSettings, "include-sunnah", _("Include sunnah prayers")));
    return group;
}

function mawaqitGroup(gSettings) {
    const group = new Adw.PreferencesGroup({
        title: _("Mawaqit"),
        description: 'Prayer data from <a href="https://mawaqit.net/">Mawaqit</a>.',
    });

    const getBaseMosqueTitle = () => gSettings.get_string("mawaqit-slug") || _("No mosque selected");
    const chosenMosqueRow = new Adw.ActionRow({ title: getBaseMosqueTitle() });
    chosenMosqueRow.add_prefix(new Gtk.Image({ icon_name: "mark-location-symbolic", pixel_size: 26 }));
    group.add(chosenMosqueRow);

    const cacheDir = Gio.File.new_for_path(`${GLib.get_user_cache_dir()}/${Me.metadata.name}`);
    const titleFile = cacheDir.get_child("mawaqit-mosque-title.txt");
    try {
        const [ok, contents] = titleFile.load_contents(null);
        if (ok && contents.length) chosenMosqueRow.set_title(new TextDecoder().decode(contents));
    } catch (e) {
        // title isn't cached, leave as is
    }

    const updateMosqueTitle = (title) => {
        chosenMosqueRow.set_title(title);
        try {
            if (!cacheDir.query_exists(null)) cacheDir.make_directory_with_parents(null);
            titleFile.replace_contents(new TextEncoder().encode(title), null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
        } catch (e) {
            logError(e, "Failed to cache the Mawaqit mosque label");
        }
    };

    const searchInput = new Gtk.Entry({ valign: Gtk.Align.CENTER, hexpand: true, placeholder_text: _("Type at least 6 characters"), secondary_icon_name: "edit-find-symbolic" });
    const searchRow = new Adw.ActionRow({ title: _("Search for a mosque") });
    searchRow.add_suffix(searchInput);
    group.add(searchRow);

    const resultsPopover = new Gtk.Popover({ position: Gtk.PositionType.BOTTOM, has_arrow: false, autohide: false });
    resultsPopover.set_parent(searchInput);
    resultsPopover.connect("map", (popover) => popover.set_size_request(popover.get_parent().get_width(), -1));
    const resultsList = new Gtk.ListBox({ selection_mode: Gtk.SelectionMode.NONE, hexpand: true, css_classes: ["menu"] });
    resultsList.set_can_focus(false);
    resultsPopover.set_child(resultsList);

    const clearResults = () => {
        let child;
        while ((child = resultsList.get_first_child())) resultsList.remove(child);
    };
    const closeSearch = () => {
        searchInput.text = "";
        resultsPopover.popdown();
        clearResults();
    };

    let searchTimeoutId = null;
    let currentCancellable = null;
    searchInput.connect("notify::text", () => {
        if (searchTimeoutId) {
            GLib.Source.remove(searchTimeoutId);
            searchTimeoutId = null;
        }
        if (currentCancellable) currentCancellable.cancel();

        const query = searchInput.text.trim();
        if (query.length <= 5) {
            resultsPopover.popdown();
            clearResults();
            return;
        }

        const cancellable = new Gio.Cancellable();
        currentCancellable = cancellable;

        searchTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
            searchTimeoutId = null;
            const url = `https://mawaqit.net/api/2.0/mosque/search?word=${encodeURIComponent(query)}&fields=slug,label,localisation,name,times`;

            httpGet(url, cancellable)
                .then((body) => {
                    if (cancellable.is_cancelled()) return;
                    clearResults();
                    const data = JSON.parse(body);
                    if (!Array.isArray(data)) throw new Error("Invalid data format received: expected an array.");

                    if (data.length === 0) {
                        resultsList.append(new Adw.ActionRow({ title: _("No results found."), activatable: false }));
                    } else {
                        for (const mosque of data.slice(0, 9)) {
                            const mosqueTitle = mosque.label || mosque.name;
                            const row = new Adw.ActionRow({ title: mosqueTitle, subtitle: mosque.localisation || mosque.slug, activatable: true });
                            row.connect("activated", () => {
                                gSettings.set_string("mawaqit-slug", mosque.slug);
                                updateMosqueTitle(mosqueTitle);
                                closeSearch();
                            });
                            resultsList.append(row);
                        }
                    }
                    resultsPopover.popup();
                })
                .catch((e) => {
                    if (cancellable.is_cancelled()) return;
                    clearResults();
                    resultsList.append(new Adw.ActionRow({ title: `Error: ${e.message || e}`, activatable: false }));
                    resultsPopover.popup();
                });
            return GLib.SOURCE_REMOVE;
        });
    });

    group.add(switchRow(gSettings, "fallback-auto-location", _("Fallback to automatic location"), _("If Mawaqit fails, fall back to automatic location. Will always fall back to manual location if automatic location is disabled or unavailable.")));
    return group;
}

function displayGroup(gSettings) {
    const group = new Adw.PreferencesGroup({ title: _("Display") });
    group.add(
        comboRow(
            gSettings,
            "display-mode",
            _("Display mode"),
            [
                { id: "countdown", name: _("Countdown") },
                { id: "time", name: _("Time") },
            ],
            _("Show next prayer countdown or time in the status area.")
        )
    );
    return group;
}

function notificationGroup(gSettings) {
    const group = new Adw.PreferencesGroup({ title: _("Notifications") });
    group.add(switchRow(gSettings, "notify-prayer", _("Send notifications")));
    group.add(switchRow(gSettings, "sound-player", _("Play takbir for prayers")));
    group.add(spinRow(gSettings, "reminder", _("Number of minutes to notify before prayer"), { lower: 0, upper: 20, step: 1, page: 5 }));
    return group;
}
