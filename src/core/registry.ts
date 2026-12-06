import { ALL_KINDS, type FileKind, type OperationDef } from './types';

/**
 * The operation registry. Modules register their operations once at
 * startup; everything else queries it.
 */
export class OperationRegistry {
  private readonly ops = new Map<string, OperationDef>();

  register(...defs: OperationDef[]): this {
    for (const def of defs) {
      if (this.ops.has(def.id)) throw new Error(`Operation "${def.id}" is already registered`);
      if (!def.id.startsWith(`${def.module}.`)) {
        throw new Error(`Operation id "${def.id}" must start with its module "${def.module}."`);
      }
      const keys = new Set<string>();
      for (const p of def.params) {
        if (keys.has(p.key)) throw new Error(`Operation "${def.id}" declares param "${p.key}" twice`);
        keys.add(p.key);
      }
      this.ops.set(def.id, def);
    }
    return this;
  }

  get(id: string): OperationDef | undefined {
    return this.ops.get(id);
  }

  require(id: string): OperationDef {
    const op = this.ops.get(id);
    if (!op) throw new Error(`Unknown operation "${id}"`);
    return op;
  }

  list(): OperationDef[] {
    return [...this.ops.values()];
  }

  /**
   * Operations that can act on the given set of files. An operation is
   * offered when every file is a kind it accepts and there are enough files.
   * This drives "drop anything, see what you can do".
   */
  operationsFor(kinds: readonly FileKind[]): OperationDef[] {
    if (kinds.length === 0) return [];
    // Most specific first: "Merge PDFs" before "Create ZIP" for a pile of PDFs. Reading SVG as well
    // doesn't make an image tool less specific for photos: Resize and Convert stay before Compress.
    const breadth = (op: OperationDef) => op.accepts.length - (op.accepts.includes('svg') && !kinds.includes('svg') && op.accepts.length < ALL_KINDS.length ? 1 : 0);
    return this.list()
      .filter((op) => kinds.every((k) => op.accepts.includes(k)) && kinds.length >= (op.minInputs ?? 1) && (op.suggestWhen?.(kinds) ?? true))
      .sort((a, b) => breadth(a) - breadth(b));
  }

  /** Simple keyword search over titles, descriptions and keywords. */
  search(query: string): OperationDef[] {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) return this.list();
    return this.list().filter((op) => {
      const haystack = [op.id, op.title, op.description, ...op.keywords].join(' ').toLowerCase();
      return terms.every((t) => haystack.includes(t));
    });
  }
}
