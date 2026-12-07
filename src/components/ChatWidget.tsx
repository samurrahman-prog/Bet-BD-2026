import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MessageSquare, Send, X } from 'lucide-react';
import type { ChatMessage, UserProfile } from '../types';

interface ChatWidgetProps {
  user: UserProfile | null;
  playerToken: string | null;
}

const LOCAL_CHAT_KEY = 'bdbet_local_lobby_chat_v1';

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function loadLocalChat(): ChatMessage[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_CHAT_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // Ignore storage errors
  }
  return [];
}

function saveLocalChat(msgs: ChatMessage[]): void {
  try {
    window.localStorage.setItem(LOCAL_CHAT_KEY, JSON.stringify(msgs.slice(-60)));
  } catch {
    // Ignore storage errors
  }
}

export default function ChatWidget({ user, playerToken }: ChatWidgetProps) {
  const [open, setOpen] = useState(false);
  const [lobbyMessages, setLobbyMessages] = useState<ChatMessage[]>(() => loadLocalChat());
  const [onlineCount, setOnlineCount] = useState(1);
  const [unreadCount, setUnreadCount] = useState(0);
  const [wsConnected, setWsConnected] = useState(false);
  const [localFallbackMode, setLocalFallbackMode] = useState(false);

  const [guestName, setGuestName] = useState('');
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const openRef = useRef(open);
  const listEndRef = useRef<HTMLDivElement | null>(null);
  const tokenRef = useRef(playerToken);
  const failCountRef = useRef(0);

  openRef.current = open;
  tokenRef.current = playerToken;

  const sendAuth = useCallback((ws: WebSocket | null) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(
      JSON.stringify({
        type: 'auth',
        playerToken: tokenRef.current,
      })
    );
  }, []);

  useEffect(() => {
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        failCountRef.current = 0;
        setWsConnected(true);
        setLocalFallbackMode(false);
        setError('');
        sendAuth(ws);
      };

      ws.onmessage = (evt) => {
        let payload: {
          type?: string;
          lobby?: ChatMessage[];
          message?: ChatMessage;
          onlineCount?: number;
          error?: string;
        };
        try {
          payload = JSON.parse(evt.data as string);
        } catch {
          return;
        }

        if (typeof payload.onlineCount === 'number') {
          setOnlineCount(payload.onlineCount);
        }

        if (payload.type === 'chat:sync' && Array.isArray(payload.lobby)) {
          setLobbyMessages(payload.lobby);
          return;
        }

        if (payload.type === 'chat:message' && payload.message) {
          const msg = payload.message;
          setLobbyMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg].slice(-80)));
          if (!openRef.current) {
            setUnreadCount((c) => c + 1);
          }
          return;
        }

        if (payload.type === 'chat:error' && payload.error) {
          setError(payload.error);
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (disposed) return;
        failCountRef.current += 1;
        if (failCountRef.current >= 2) {
          // On static deployments (like Vercel) without WS server, switch cleanly to local lobby storage
          setLocalFallbackMode(true);
          return;
        }
        reconnectTimerRef.current = window.setTimeout(() => {
          connect();
        }, 1500);
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      wsRef.current?.close();
    };
  }, [sendAuth]);

  useEffect(() => {
    sendAuth(wsRef.current);
  }, [playerToken, sendAuth]);

  useEffect(() => {
    if (open) {
      setUnreadCount(0);
      listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [open, lobbyMessages.length]);

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const text = draft.trim();
    if (!text) return;

    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          type: 'chat:send',
          room: 'lobby',
          text,
          guestName: guestName.trim(),
        })
      );
      setDraft('');
      return;
    }

    if (localFallbackMode) {
      const senderName = user ? user.username : guestName.trim();
      if (!/^[A-Za-z0-9_ .-]{2,24}$/.test(senderName)) {
        setError('Enter a display name (2–24 letters/numbers) to chat.');
        return;
      }
      const entry: ChatMessage = {
        id: `MSG-${Date.now().toString(36)}`,
        room: 'lobby',
        senderName,
        senderRole: user ? 'player' : 'guest',
        senderId: user ? user.id : `guest:${senderName.toLowerCase()}`,
        text: text.slice(0, 400),
        createdAt: new Date().toISOString(),
      };
      setLobbyMessages((prev) => {
        const next = [...prev, entry].slice(-60);
        saveLocalChat(next);
        return next;
      });
      setDraft('');
      return;
    }

    setError('Connecting to chat...');
  };

  return (
    <div className="fixed bottom-4 right-4 z-40">
      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="h-11 px-4 rounded-full bg-emerald-500 hover:bg-emerald-600 text-emerald-950 font-bold text-sm shadow-lg inline-flex items-center gap-2 transition-colors whitespace-nowrap"
          aria-label="Open live chat"
        >
          <MessageSquare className="w-4 h-4" />
          <span>Live Chat</span>
          {unreadCount > 0 && (
            <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#0b0f17] text-emerald-400 text-xs font-mono-tabular inline-flex items-center justify-center">
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </button>
      ) : (
        <section
          className="w-[calc(100vw-2rem)] sm:w-[360px] h-[440px] max-h-[78vh] bg-[#131a26] border border-white/15 rounded-[14px] shadow-2xl flex flex-col overflow-hidden"
          aria-label="Live chat panel"
        >
          <div className="px-4 py-3 border-b border-white/8 flex items-center justify-between gap-3 bg-[#0e141f]">
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-slate-100">Lobby Chat</span>
              <span className="text-xs text-slate-400 font-mono-tabular">
                · {wsConnected ? `${onlineCount} online` : 'local mode'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close chat"
              className="w-8 h-8 rounded-[7px] hover:bg-white/5 text-slate-400 hover:text-slate-100 inline-flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-2.5">
            {lobbyMessages.length === 0 ? (
              <div className="m-auto text-xs text-slate-500 text-center">No messages yet. Say hello!</div>
            ) : (
              lobbyMessages.map((m) => {
                const isOwn = user ? m.senderId === user.id : guestName.trim() && m.senderName === guestName.trim();
                return (
                  <div
                    key={m.id}
                    className={`flex flex-col gap-0.5 max-w-[88%] ${
                      isOwn ? 'self-end items-end' : 'self-start items-start'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                      <span
                        className={`font-bold ${
                          m.senderRole === 'player' ? 'text-slate-200' : 'text-slate-400'
                        }`}
                      >
                        {m.senderName}
                      </span>
                      <span className="font-mono-tabular text-slate-500">{formatTime(m.createdAt)}</span>
                    </div>
                    <div
                      className={`px-3 py-2 rounded-[10px] text-xs leading-relaxed break-words ${
                        isOwn
                          ? 'bg-[#1a2333] border border-white/10 text-slate-100'
                          : 'bg-[#0e141f] border border-white/8 text-slate-200'
                      }`}
                    >
                      {m.text}
                    </div>
                  </div>
                );
              })
            )}
            <div ref={listEndRef} />
          </div>

          {error && (
            <div className="px-3 py-1.5 text-[11px] text-red-400 bg-red-500/10 border-t border-red-500/20">
              {error}
            </div>
          )}

          <form onSubmit={handleSend} className="p-2.5 border-t border-white/8 bg-[#0e141f] flex flex-col gap-2">
            {!user && (
              <input
                type="text"
                maxLength={24}
                placeholder="Your name (2–24 chars)"
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                className="w-full bg-[#131a26] border border-white/8 rounded-[7px] px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-emerald-500"
              />
            )}
            <div className="flex items-center gap-2">
              <input
                type="text"
                maxLength={400}
                placeholder="Type a message..."
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                className="flex-1 bg-[#131a26] border border-white/8 rounded-[8px] px-3 py-2 text-xs text-slate-100 outline-none focus:border-emerald-500"
              />
              <button
                type="submit"
                disabled={!draft.trim()}
                aria-label="Send message"
                className="w-9 h-9 rounded-[8px] bg-emerald-500 hover:bg-emerald-600 text-emerald-950 inline-flex items-center justify-center shrink-0 disabled:opacity-45"
              >
                <Send className="w-4 h-4" />
              </button>
            </div>
          </form>
        </section>
      )}
    </div>
  );
}
