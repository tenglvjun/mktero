const DWELL_MS = 600;

export function createViewportTranslation({ read, run, onError, onReset, onWaiting, setTimer, clearTimer }) {
    let enabled = false;
    let active = false;
    let disposed = false;
    let generation = 0;
    let timer = null;
    let running = null;
    let pending = false;

    function schedule(remainingVisibleIDs) {
        generation++;
        pending = false;
        if (running || timer !== null) onReset?.();
        if (timer !== null) clearTimer(timer);
        timer = null;
        if (!enabled || !active || disposed) return;
        const position = generation;
        timer = setTimer(() => dispatch(position, remainingVisibleIDs), DWELL_MS);
    }

    async function dispatch(position, remainingVisibleIDs) {
        if (position !== generation) return;
        timer = null;
        if (running) {
            pending = true;
            onWaiting?.();
            return;
        }
        const isCurrent = () => generation === position;
        try {
            const request = read(remainingVisibleIDs);
            if (!request || !isCurrent()) return;
            running = run(request, isCurrent);
            const remaining = await running;
            if (isCurrent() && remaining?.length) schedule(remaining);
        }
        catch (error) {
            if (!disposed && enabled && error?.name !== 'AbortError') {
                enabled = false;
                schedule();
                onError(error);
            }
        }
        finally {
            running = null;
            // Keep the queued passage visible across the handoff. Its next
            // measurement can still find a cache hit or an empty viewport.
            if (pending) schedule();
            else if (!disposed) onReset?.();
        }
    }

    return {
        get enabled() { return enabled; },
        get running() { return running; },
        moved(remainingVisibleIDs) { schedule(remainingVisibleIDs); },
        setEnabled(value) {
            if (disposed || enabled === Boolean(value)) return;
            enabled = Boolean(value);
            schedule();
        },
        setActive(value) {
            if (disposed || active === Boolean(value)) return;
            active = Boolean(value);
            schedule();
        },
        dispose() {
            disposed = true;
            enabled = false;
            schedule();
        },
    };
}
