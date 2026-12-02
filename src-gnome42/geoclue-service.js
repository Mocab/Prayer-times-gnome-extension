const { Geoclue } = imports.gi;

var GeoclueService = class GeoclueService {
    constructor(extensionId, refreshSchedule) {
        this._extensionId = extensionId;
        this._refreshScheduleMain = refreshSchedule;

        this._geoclueProxy = null;
        this._signalId = null;
        this.currentLocation = null;
        this._startPromise = null;
    }

    start() {
        if (this._startPromise) return this._startPromise;

        this._startPromise = new Promise((resolve, reject) => {
            Geoclue.Simple.new(this._extensionId, Geoclue.AccuracyLevel.NEIGHBORHOOD, null, (source, result) => {
                try {
                    this._geoclueProxy = Geoclue.Simple.new_finish(result);

                    const location = this._geoclueProxy.get_location();
                    this.currentLocation = { latitude: location.latitude, longitude: location.longitude };

                    this._signalId = this._geoclueProxy.connect("notify::location", (service) => {
                        const newLocation = service.get_location();
                        this.currentLocation = { latitude: newLocation.latitude, longitude: newLocation.longitude };
                        this._refreshScheduleMain();
                    });

                    resolve(this.currentLocation);
                } catch (e) {
                    this._startPromise = null;
                    reject(e);
                }
            });
        });
        return this._startPromise;
    }

    destroy() {
        if (this._geoclueProxy) {
            if (this._signalId) {
                this._geoclueProxy.disconnect(this._signalId);
                this._signalId = null;
            }
            this._geoclueProxy = null;
        }
        this.currentLocation = null;
        this._startPromise = null;
    }
};
