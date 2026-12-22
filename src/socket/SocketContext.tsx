import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthContext.tsx';
import { getInMemoryAccessToken } from '../api/client.ts';
import type { NotificationDTO } from '../../shared/types.ts';

interface SocketContextValue {
  connected: boolean;
  lastNotification: NotificationDTO | null;
  pulseKey: number;
}

const SocketContext = createContext<SocketContextValue>({
  connected: false,
  lastNotification: null,
  pulseKey: 0,
});

export function SocketProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const socketRef = useRef<Socket | null>(null);
  const [connected, setConnected] = useState(false);
  const [lastNotification, setLastNotification] = useState<NotificationDTO | null>(null);
  const [pulseKey, setPulseKey] = useState(0);

  useEffect(() => {
    if (!user) {
      socketRef.current?.disconnect();
      socketRef.current = null;
      setConnected(false);
      return;
    }

    const socket = io({
      withCredentials: true,
      auth: (cb) => {
        const latestToken = getInMemoryAccessToken();
        cb(latestToken ? { token: latestToken } : {});
      },
      transports: ['websocket', 'polling'],
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setConnected(true);
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    });

    socket.on('disconnect', () => {
      setConnected(false);
    });

    socket.on('notification:new', (notification: NotificationDTO) => {
      setLastNotification(notification);
      setPulseKey((k) => k + 1);
      // Idempotent cache refresh on reconnect/live event
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      void queryClient.invalidateQueries({ queryKey: ['bookings'] });
      void queryClient.invalidateQueries({ queryKey: ['slots'] });
      void queryClient.invalidateQueries({ queryKey: ['progress'] });
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [user, queryClient]);

  return (
    <SocketContext.Provider value={{ connected, lastNotification, pulseKey }}>
      {children}
    </SocketContext.Provider>
  );
}

export function useSocket() {
  return useContext(SocketContext);
}
