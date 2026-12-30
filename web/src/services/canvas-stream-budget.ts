// HTTP/1 loopback previews share six connections per origin. Some embedded
// tabs all report "visible". Reserve at least two slots for finite requests.
export function budgetCanvasStream(kind: "document" | "presence", start: () => () => void) {
    if (typeof location === "undefined" || location.protocol !== "http:" || typeof navigator === "undefined" || !navigator.locks) return start();
    const controller = new AbortController();
    const { signal } = controller;
    const key = "catstv:stream:" + kind;
    let release: (() => void) | undefined;
    const hold = async () => {
        if (signal.aborted) return;
        const stop = start();
        try {
            await new Promise<void>((resolve) => {
                release = resolve;
                if (signal.aborted) resolve();
            });
        } finally {
            release = undefined;
            stop();
        }
    };
    // One long-lived slot. Further visible tabs share a second FIFO slot.
    const run = async () => {
        const served = await navigator.locks.request(key, { ifAvailable: true }, async (lock) => {
            if (!lock) return false;
            await hold();
            return true;
        });
        if (served) return;
        const shared = key + ":shared";
        while (!signal.aborted) {
            await navigator.locks.request(shared, { signal }, async () => {
                const timer = setInterval(() => {
                    void navigator.locks
                        .query()
                        .then((state) => {
                            if (state.pending?.some((l) => l.name === shared)) release?.();
                        })
                        .catch(() => release?.());
                }, 10000);
                try {
                    await hold();
                } finally {
                    clearInterval(timer);
                }
            });
        }
    };
    let fallback: (() => void) | undefined;
    void run().catch(() => {
        if (!signal.aborted) fallback = start();
    });
    return () => {
        controller.abort();
        release?.();
        fallback?.();
    };
}
