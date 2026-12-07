import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bot, MessageSquare, Send, X } from 'lucide-react';
import type { ChatMessage, UserProfile } from '../types';

interface ChatWidgetProps {
  user: UserProfile | null;
  playerToken: string | null;
}

const LOCAL_CHAT_KEY = 'bdbet_local_lobby_chat_v1';

const QUICK_PROMPTS = [
  'Deposit korbo kivabe? (Min ৳200)',
  'Taka ki safe thakbe?',
  'Crash game kivabe khelbo?',
];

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
  const [autoAiEnabled, setAutoAiEnabled] = useState(true);
  const [aiTyping, setAiTyping] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const openRef = useRef(open);
  const listEndRef = useRef<HTMLDivElement | null>(null);
  const tokenRef = useRef(playerToken);
  const failCountRef = useRef(0);
  const messagesRef = useRef<ChatMessage[]>(lobbyMessages);

  openRef.current = open;
  tokenRef.current = playerToken;
  messagesRef.current = lobbyMessages;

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
  }, [open, lobbyMessages.length, aiTyping]);

  const requestAiSupportReply = useCallback(
    async (text: string, senderName: string, recentMessages: ChatMessage[]) => {
      if (!autoAiEnabled) return;
      setAiTyping(true);
      try {
        const res = await fetch('/api/chat/ai', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text,
            senderName,
            isLoggedIn: Boolean(user),
            recentMessages: recentMessages.slice(-8).map((m) => ({
              senderName: m.senderName,
              text: m.text,
            })),
          }),
        });
        const contentType = res.headers.get('content-type') || '';
        if (res.status === 404 || !contentType.includes('application/json')) {
          setError('Live AI Support requires the backend server.');
          return;
        }
        const data = (await res.json().catch(() => null)) as { message?: ChatMessage; error?: string } | null;
        if (!res.ok) {
          setError(data?.error || `AI support request failed (${res.status})`);
          return;
        }
        const aiMsg = data?.message;
        if (aiMsg) {
          setLobbyMessages((prev) => {
            if (prev.some((m) => m.id === aiMsg.id)) return prev;
            const next = [...prev, aiMsg].slice(-80);
            if (localFallbackMode) saveLocalChat(next);
            return next;
          });
        }
      } catch {
        setError('Unable to reach AI support right now. Please try again.');
      } finally {
        setAiTyping(false);
      }
    },
    [autoAiEnabled, localFallbackMode, user]
  );

  const sendUserMessage = (rawText: string) => {
    setError('');
    const text = rawText.trim();
    if (!text) return;

    const effectiveGuestName = (guestName.trim() || 'Player').slice(0, 24);
    const senderName = user ? user.username : effectiveGuestName;

    if (!user && !/^[A-Za-z0-9_ .-]{2,24}$/.test(effectiveGuestName)) {
      setError('Enter a display name (2–24 letters/numbers) to chat.');
      return;
    }

    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          type: 'chat:send',
          room: 'lobby',
          text,
          guestName: effectiveGuestName,
        })
      );
      setDraft('');
      void requestAiSupportReply(text, senderName, messagesRef.current);
      return;
    }

    if (localFallbackMode) {
      const entry: ChatMessage = {
        id: `MSG-${Date.now().toString(36)}`,
        room: 'lobby',
        senderName,
        senderRole: user ? 'player' : 'guest',
        senderId: user ? user.id : `guest:${senderName.toLowerCase()}`,
        text: text.slice(0, 400),
        createdAt: new Date().toISOString(),
      };
      const next = [...messagesRef.current, entry].slice(-60);
      setLobbyMessages(next);
      saveLocalChat(next);
      setDraft('');
      void requestAiSupportReply(text, senderName, next);
      return;
    }

    setError('Connecting to chat...');
  };

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    sendUserMessage(draft);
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
          <span>Live Support &amp; Chat</span>
          {unreadCount > 0 && (
            <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#0b0f17] text-emerald-400 text-xs font-mono-tabular inline-flex items-center justify-center">
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </button>
      ) : (
        <section
          className="w-[calc(100vw-2rem)] sm:w-[375px] h-[470px] max-h-[80vh] bg-[#131a26] border border-white/15 rounded-[14px] shadow-2xl flex flex-col overflow-hidden"
          aria-label="Live support and chat panel"
        >
          <div className="px-4 py-3 border-b border-white/8 flex items-center justify-between gap-2 bg-[#0e141f]">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-sm font-bold text-slate-100 truncate">Support &amp; Chat</span>
              <span className="text-xs text-slate-400 font-mono-tabular shrink-0">
                · {wsConnected ? `${onlineCount} online` : 'local'}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setAutoAiEnabled((v) => !v)}
                className={`h-7 px-2 rounded-[6px] text-[11px] font-bold inline-flex items-center gap-1 border transition-colors ${
                  autoAiEnabled
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : 'bg-[#1a2333] border-white/8 text-slate-400'
                }`}
                title="Toggle AI Support auto-reply"
              >
                <Bot className="w-3 h-3" />
                <span>{autoAiEnabled ? 'AI Agent On' : 'AI Off'}</span>
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close chat"
                className="w-8 h-8 rounded-[7px] hover:bg-white/5 text-slate-400 hover:text-slate-100 inline-flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-2.5">
            {lobbyMessages.length === 0 ? (
              <div className="my-auto flex flex-col items-center text-center gap-3 px-2">
                <div className="w-10 h-10 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 inline-flex items-center justify-center">
                  <Bot className="w-5 h-5" />
                </div>
                <div className="flex flex-col gap-1">
                  <div className="text-xs font-bold text-slate-100">BD Bet 24/7 Support AI</div>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Kono proshno thakle message din — bKash/Nagad Deposit (Min ৳200), Withdraw, ba Demo &amp; Crash
                    game niye ami shahajjo korbo!
                  </p>
                </div>
                <div className="flex flex-col gap-1.5 w-full">
                  {QUICK_PROMPTS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => sendUserMessage(q)}
                      className="w-full text-left px-3 py-2 rounded-[8px] bg-[#0e141f] hover:bg-[#1a2333] border border-white/8 text-xs text-emerald-300 font-medium transition-colors"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              lobbyMessages.map((m) => {
                const isAgent = m.senderRole === 'agent';
                const isOwn =
                  !isAgent &&
                  (user ? m.senderId === user.id : (guestName.trim() || 'Player') === m.senderName);
                return (
                  <div
                    key={m.id}
                    className={`flex flex-col gap-0.5 max-w-[90%] ${
                      isOwn ? 'self-end items-end' : 'self-start items-start'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                      {isAgent && <Bot className="w-3 h-3 text-emerald-400" />}
                      <span
                        className={`font-bold ${
                          isAgent ? 'text-emerald-400' : m.senderRole === 'player' ? 'text-slate-200' : 'text-slate-400'
                        }`}
                      >
                        {m.senderName}
                      </span>
                      <span className="font-mono-tabular text-slate-500">{formatTime(m.createdAt)}</span>
                    </div>
                    <div
                      className={`px-3 py-2 rounded-[10px] text-xs leading-relaxed break-words ${
                        isAgent
                          ? 'bg-emerald-950/55 border border-emerald-500/30 text-slate-100'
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

            {aiTyping && (
              <div className="self-start flex items-center gap-1.5 px-3 py-2 rounded-[10px] bg-emerald-950/40 border border-emerald-500/20 text-[11px] text-emerald-300">
                <Bot className="w-3.5 h-3.5 animate-pulse" />
                <span>BD Bet Support AI is typing...</span>
              </div>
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
                placeholder="Your name (optional, default: Player)"
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                className="w-full bg-[#131a26] border border-white/8 rounded-[7px] px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-emerald-500"
              />
            )}
            <div className="flex items-center gap-2">
              <input
                type="text"
                maxLength={400}
                placeholder="Ask support or say hello..."
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                className="flex-1 bg-[#131a26] border border-white/8 rounded-[8px] px-3 py-2 text-xs text-slate-100 outline-none focus:border-emerald-500"
              />
              <button
                type="submit"
                disabled={!draft.trim() || aiTyping}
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
