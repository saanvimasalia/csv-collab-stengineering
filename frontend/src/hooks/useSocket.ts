import { useEffect, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type { PresenceUser } from '../api/types';

/**
 * One Socket.IO connection per tab. Listeners are attached before connecting so the
 * first presence event isn't missed. Socket.IO reconnects automatically; the app
 * re-fetches state on every (re)connect to catch anything missed while offline.
 */
export function useSocket(clientName: string) {
  const [socket] = useState<Socket>(() =>
    io({ path: '/socket.io', autoConnect: false, auth: { clientName }, transports: ['websocket', 'polling'] }),
  );
  const [connected, setConnected] = useState(false);
  const [users, setUsers] = useState<PresenceUser[]>([]);

  useEffect(() => {
    const onConnect = () => setConnected(true);
    const onDisconnect = () => setConnected(false);
    const onPresence = (p: { users: PresenceUser[] }) => setUsers(p.users);
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('presence', onPresence);
    socket.connect();
    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('presence', onPresence);
      socket.disconnect();
    };
  }, [socket]);

  return { socket, connected, users };
}
