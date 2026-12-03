import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { sanitizeClientName } from '../lib/validation';
import type { Notifier, ServerEvent } from './notifier';

export interface PresenceUser {
  socketId: string;
  name: string;
}

/**
 * Socket.IO is used one-way: the server pushes events, clients act through the REST API.
 * Keeping all writes on HTTP means one code path for validation, transactions and auditing.
 */
export function attachRealtime(httpServer: HttpServer, corsOrigin: string): { io: Server; notifier: Notifier } {
  const io = new Server(httpServer, {
    cors: { origin: corsOrigin },
    path: '/socket.io',
  });

  const users = new Map<string, string>();
  const emitPresence = () => {
    const list: PresenceUser[] = [...users.entries()].map(([socketId, name]) => ({ socketId, name }));
    io.emit('presence', { users: list });
  };

  io.on('connection', (socket) => {
    users.set(socket.id, sanitizeClientName(socket.handshake.auth?.clientName));
    emitPresence();
    socket.on('disconnect', () => {
      users.delete(socket.id);
      emitPresence();
    });
  });

  const notifier: Notifier = {
    broadcast(event: ServerEvent, payload: unknown) {
      io.emit(event, payload);
    },
    toClient(socketId: string, event: ServerEvent, payload: unknown) {
      io.to(socketId).emit(event, payload);
    },
  };

  return { io, notifier };
}
