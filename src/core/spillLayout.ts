/** The folder in the Origin Private File System that holds spilled results, one subfolder per tab. */
export const SPILL_DIR = 'file-studio-spill';

/** Web Lock held by a tab for as long as its spill folder is in use. */
export const spillLockName = (session: string): string => `file-studio-spill:${session}`;
