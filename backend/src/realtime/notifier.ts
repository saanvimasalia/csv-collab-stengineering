/**
 * Abstraction over "push an event to browsers". The HTTP layer depends on this interface,
 * not on Socket.IO directly, so route tests can use an in-memory fake and assert on events.
 */
export interface Notifier {
  /** Send to every connected client. */
  broadcast(event: ServerEvent, payload: unknown): void;
  /** Send to a single client (by socket id), e.g. upload progress for the uploader only. */
  toClient(socketId: string, event: ServerEvent, payload: unknown): void;
}

export type ServerEvent =
  | 'presence'
  | 'upload:progress'
  | 'upload:completed'
  | 'records:changed'
  | 'conflicts:created'
  | 'conflicts:updated';

export interface RecordedEvent {
  target: 'all' | string;
  event: ServerEvent;
  payload: unknown;
}

/** Test double that records every emitted event. */
export class RecordingNotifier implements Notifier {
  events: RecordedEvent[] = [];
  broadcast(event: ServerEvent, payload: unknown): void {
    this.events.push({ target: 'all', event, payload });
  }
  toClient(socketId: string, event: ServerEvent, payload: unknown): void {
    this.events.push({ target: socketId, event, payload });
  }
  of(event: ServerEvent): RecordedEvent[] {
    return this.events.filter((e) => e.event === event);
  }
  clear(): void {
    this.events = [];
  }
}
