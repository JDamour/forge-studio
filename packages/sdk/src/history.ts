/**
 * Command-pattern Undo/Redo for Scene Studio (spec §8.2). Depth defaults to 100.
 *
 * Commands with the same `mergeKey` pushed within `mergeWindowMs` coalesce into
 * one undo step (e.g. dragging a colour picker or slider).
 */

export interface StudioCommand {
  id: string;
  label: string;
  execute(): Promise<void> | void;
  undo(): Promise<void> | void;
  /** Commands sharing a mergeKey can coalesce into a single history entry. */
  mergeKey?: string;
  timestamp?: number;
  /** Absorb `next` into this command; return false to refuse the merge. */
  merge?(next: StudioCommand): boolean;
}

export interface HistoryState {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
  size: number;
}

export class CommandHistory {
  private undoStack: StudioCommand[] = [];
  private redoStack: StudioCommand[] = [];
  private listeners = new Set<(state: HistoryState) => void>();
  private busy: Promise<void> = Promise.resolve();

  constructor(
    readonly limit = 100,
    readonly mergeWindowMs = 800,
    private now: () => number = () => Date.now(),
  ) {}

  /** Execute a command and record it. */
  run(command: StudioCommand): Promise<void> {
    return this.enqueue(async () => {
      await command.execute();
      this.record(command);
    });
  }

  /** Record a command whose effect has already been applied (e.g. a gizmo drag). */
  push(command: StudioCommand): void {
    this.record(command);
  }

  undo(): Promise<boolean> {
    let did = false;
    return this.enqueue(async () => {
      const command = this.undoStack.pop();
      if (!command) return;
      await command.undo();
      this.redoStack.push(command);
      did = true;
      this.emit();
    }).then(() => did);
  }

  redo(): Promise<boolean> {
    let did = false;
    return this.enqueue(async () => {
      const command = this.redoStack.pop();
      if (!command) return;
      await command.execute();
      this.undoStack.push(command);
      did = true;
      this.emit();
    }).then(() => did);
  }

  clear() {
    this.undoStack = [];
    this.redoStack = [];
    this.emit();
  }

  get state(): HistoryState {
    return {
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
      undoLabel: this.undoStack.at(-1)?.label ?? null,
      redoLabel: this.redoStack.at(-1)?.label ?? null,
      size: this.undoStack.length,
    };
  }

  subscribe(listener: (state: HistoryState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private record(command: StudioCommand) {
    command.timestamp ??= this.now();
    const top = this.undoStack.at(-1);
    const canMerge =
      top &&
      command.mergeKey &&
      top.mergeKey === command.mergeKey &&
      top.merge &&
      command.timestamp - (top.timestamp ?? 0) <= this.mergeWindowMs;
    if (canMerge && top.merge!(command)) {
      top.timestamp = command.timestamp;
    } else {
      this.undoStack.push(command);
      if (this.undoStack.length > this.limit) this.undoStack.splice(0, this.undoStack.length - this.limit);
    }
    this.redoStack = [];
    this.emit();
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    const next = this.busy.then(task, task);
    this.busy = next.catch(() => {});
    return next;
  }

  private emit() {
    const state = this.state;
    this.listeners.forEach(listener => listener(state));
  }
}

let commandCounter = 0;

/**
 * Generic "before/after snapshot" command: execute applies `after`, undo applies
 * `before`. Merging keeps the earliest `before` and the latest `after`.
 */
export function createSnapshotCommand<T>(options: {
  label: string;
  before: T;
  after: T;
  apply: (state: T) => Promise<void> | void;
  mergeKey?: string;
}): StudioCommand {
  let after = options.after;
  const command: StudioCommand = {
    id: `cmd_${++commandCounter}`,
    label: options.label,
    mergeKey: options.mergeKey,
    execute: () => options.apply(after),
    undo: () => options.apply(options.before),
    merge(next) {
      const snapshot = (next as StudioCommand & { snapshotAfter?: T }).snapshotAfter;
      if (snapshot === undefined) return false;
      after = snapshot;
      return true;
    },
  };
  Object.defineProperty(command, "snapshotAfter", { get: () => after, enumerable: false });
  return command;
}
