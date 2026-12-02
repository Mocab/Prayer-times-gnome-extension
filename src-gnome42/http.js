const { Gio } = imports.gi;

Gio._promisify(Gio.Subprocess.prototype, "communicate_utf8_async", "communicate_utf8_finish");

async function httpGet(url, cancellable = null) {
    const proc = Gio.Subprocess.new(["curl", "-sSL", "--fail", "--max-time", "20", url], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
    const [stdout, stderr] = await proc.communicate_utf8_async(null, cancellable);
    if (!proc.get_successful()) throw new Error((stderr || "").trim() || `curl exited with ${proc.get_exit_status()}`);
    return stdout;
}
