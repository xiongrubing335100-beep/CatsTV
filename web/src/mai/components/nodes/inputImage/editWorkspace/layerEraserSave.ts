export type EraserSaveTicket = { save: (blob: Blob) => Promise<void>; fail: (error: unknown) => void };
