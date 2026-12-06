import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MessageSquare, Send, X } from 'lucide-react';
import type { ChatMessage, UserProfile } from '../types';

interface ChatWidgetProps {
  user: UserProfile | null;
  playerToken: string | null;
  adminToken: string | null;
  onGoDeposit: () => void;
}

type ChatTab = 'lobby' | 'support';

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export default function ChatWidget({ user, playerToken, adminToken, onGoDeposit }: ChatWidgetProps) {
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<ChatTab>('lobby');
  const [lobbyMessages, setLobbyMessages] = useState<ChatMessage[]>([]);
  const [supportMessages, setSupportMessages] = useState<ChatMessage[]>([]);
  const [onlineCount, setOnlineCount] = useState(1);
  const [unreadCount, setUnreadCount] = useState(0);
  const [connected, setConnected] = useState(false);

  const [guestName, setGuestName] = useState('');
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [selectedAdminRoom, setSelectedAdminRoom] = useState('');

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const openRef = useRef(open);
  const listEndRef = useRef<HTMLDivElement | null>(null);
  const tokensRef = useRef({ playerToken, adminToken });

  openRef.current = open;
  tokensRef.current = { playerToken, adminToken };

  const sendAuth = useCallback((ws: WebSocket | null) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(
      JSON.stringify({
        type: 'auth',
        playerToken: tokensRef.current.playerToken,
        adminToken: tokensRef.current.adminToken,
      })
    );
  }, []);

  useEffect(() => {
    let disposed = false;
    let backoffMs = 1200;

    const connect = () => {
      if (disposed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        backoffMs = 1200;
        setConnected(true);
        setError('');
        sendAuth(ws);
      };

      ws.onmessage = (evt) => {
        let payload: {
          type?: string;
          lobby?: ChatMessage[];
          support?: ChatMessage[];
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

        if (payload.type === 'chat:sync') {
          if (Array.isArray(payload.lobby)) setLobbyMessages(payload.lobby);
          if (Array.isArray(payload.support)) setSupportMessages(payload.support);
          return;
        }

        if (payload.type === 'chat:message' && payload.message) {
          const msg = payload.message;
          if (msg.room === 'lobby') {
            setLobbyMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg].slice(-80)));
          } else if (msg.room.startsWith('support:')) {
            setSupportMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg].slice(-150)));
          }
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
        setConnected(false);
        if (disposed) return;
        reconnectTimerRef.current = window.setTimeout(() => {
          backoffMs = Math.min(5000, backoffMs * 1.5);
          connect();
        }, backoffMs);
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
  }, [playerToken, adminToken, sendAuth]);

  const adminSupportRooms = useMemo(() => {
    const rooms = new Map<string, string>();
    for (const m of supportMessages) {
      if (m.room.startsWith('support:')) {
        if (!rooms.has(m.room)) {
          rooms.set(m.room, m.senderRole === 'player' ? m.senderName : m.room.slice(8));
        } else if (m.senderRole === 'player') {
          rooms.set(m.room, m.senderName);
        }
      }
    }
    return Array.from(rooms.entries()).map(([room, label]) => ({ room, label }));
  }, [supportMessages]);

  useEffect(() => {
    if (adminToken && adminSupportRooms.length > 0 && !selectedAdminRoom) {
      setSelectedAdminRoom(adminSupportRooms[0].room);
    }
  }, [adminToken, adminSupportRooms, selectedAdminRoom]);

  const activeSupportRoom = adminToken
    ? selectedAdminRoom || (user ? `support:${user.id}` : '')
    : user
    ? `support:${user.id}`
    : '';

  const displayedMessages = useMemo(() => {
    if (activeTab === 'lobby') return lobbyMessages;
    if (!activeSupportRoom) return [];
    return supportMessages.filter((m) => m.room === activeSupportRoom);
  }, [activeTab, activeSupportRoom, lobbyMessages, supportMessages]);

  useEffect(() => {
    if (open) {
      setUnreadCount(0);
      listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [open, displayedMessages.length, activeTab]);

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const text = draft.trim();
    if (!text) return;

    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setError('Connecting to chat server...');
      return;
    }

    const targetRoom = activeTab === 'lobby' ? 'lobby' : activeSupportRoom;
    if (!targetRoom) {
      setError('Sign in to message Admin support.');
      return;
    }

    ws.send(
      JSON.stringify({
        type: 'chat:send',
        room: targetRoom,
        text,
        guestName: guestName.trim(),
        asAdmin: Boolean(adminToken),
      })
    );
    setDraft('');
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
          className="w-[calc(100vw-2rem)] sm:w-[360px] h-[470px] max-h-[78vh] bg-[#131a26] border border-white/15 rounded-[14px] shadow-2xl flex flex-col overflow-hidden"
          aria-label="Live chat panel"
        >
          <div className="px-4 py-3 border-b border-white/8 flex items-center justify-between gap-3 bg-[#0e141f]">
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-slate-100">BD Bet Chat</span>
              <span className="text-xs text-slate-400 font-mono-tabular">
                · {connected ? `${onlineCount} online` : 'reconnecting'}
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

          <div className="grid grid-cols-2 gap-1 p-1.5 bg-[#0e141f] border-b border-white/8">
            <button
              type="button"
              onClick={() => {
                setActiveTab('lobby');
                setError('');
              }}
              className={`min-h-[34px] rounded-[7px] text-xs font-semibold transition-colors ${
                activeTab === 'lobby' ? 'bg-[#1a2333] text-slate-100' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Lobby Chat
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('support');
                setError('');
              }}
              className={`min-h-[34px] rounded-[7px] text-xs font-semibold transition-colors ${
                activeTab === 'support' ? 'bg-[#1a2333] text-slate-100' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Admin Support
            </button>
          </div>

          {activeTab === 'support' && adminToken && (
            <div className="px-3 py-2 border-b border-white/8 bg-[#0e141f]">
              {adminSupportRooms.length === 0 ? (
                <div className="text-xs text-slate-500">No player support messages yet.</div>
              ) : (
                <select
                  value={selectedAdminRoom}
                  onChange={(e) => setSelectedAdminRoom(e.target.value)}
                  aria-label="Select player support thread"
                  className="w-full bg-[#131a26] border border-white/10 rounded-[6px] px-2.5 py-1.5 text-xs text-slate-100 outline-none"
                >
                  {adminSupportRooms.map((item) => (
                    <option key={item.room} value={item.room}>
                      {item.label} ({item.room.slice(8)})
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-2.5">
            {activeTab === 'support' && !user && !adminToken ? (
              <div className="m-auto text-center px-4 flex flex-col items-center gap-3">
                <p className="text-xs text-slate-400 leading-relaxed">
                  Sign in or create an account to chat privately with BD Bet Admin about your bKash/Nagad deposits.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onGoDeposit();
                  }}
                  className="min-h-[38px] px-4 py-2 rounded-[8px] bg-emerald-500 hover:bg-emerald-600 text-emerald-950 text-xs font-bold"
                >
                  Sign In / Create Account
                </button>
              </div>
            ) : displayedMessages.length === 0 ? (
              <div className="m-auto text-xs text-slate-500 text-center">
                {activeTab === 'lobby'
                  ? 'No messages yet. Say hello!'
                  : 'Send a message to start chatting with Admin support.'}
              </div>
            ) : (
              displayedMessages.map((m) => {
                const isOwn =
                  (adminToken && m.senderRole === 'admin') ||
                  (user && m.senderId === user.id);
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
                          m.senderRole === 'admin'
                            ? 'text-emerald-400'
                            : m.senderRole === 'player'
                            ? 'text-slate-200'
                            : 'text-slate-400'
                        }`}
                      >
                        {m.senderName}
                      </span>
                      <span className="font-mono-tabular text-slate-500">{formatTime(m.createdAt)}</span>
                    </div>
                    <div
                      className={`px-3 py-2 rounded-[10px] text-xs leading-relaxed break-words ${
                        m.senderRole === 'admin'
                          ? 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-100'
                          : isOwn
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

          {(activeTab === 'lobby' || user || adminToken) && (
            <form onSubmit={handleSend} className="p-2.5 border-t border-white/8 bg-[#0e141f] flex flex-col gap-2">
              {activeTab === 'lobby' && !user && !adminToken && (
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
                  placeholder={activeTab === 'lobby' ? 'Type a message...' : 'Message Admin support...'}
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
          )}
        </section>
      )}
    </div>
  );
}
