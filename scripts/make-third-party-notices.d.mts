/** Types for make-third-party-notices.mjs, used by its tests. */
export const REPOSITORY: string;
export const NOTICES_PATH: string;
export const SUMMARY_PATH: string;
export function listedPackages(): string[];
export function notices(): string;
export function summaryJson(): string;
export function summary(): { name: string; version: string; license: string; source: string; usedFor: string; partOf?: string; onlyWith?: string }[];
