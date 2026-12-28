import React, { useEffect, useRef, useState } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import {
  Send,
  Trash2,
  Terminal as TerminalIcon,
  Sparkles,
} from 'lucide-react';
import { api, buildAuthenticatedWsUrl } from '../services/api';
import { useToast } from '../components/Toast';
import type { ServerStatus } from '@craft-sphere/shared';

interface ConsolePageProps {
  status: ServerStatus;
}

export const ConsolePage: React.FC<ConsolePageProps> = ({ status }) => {
  const toast = useToast();
  const statusRef = useRef<ServerStatus>(status);
  statusRef.current = status;
  const terminalRef = useRef<HTMLDivElement>(null);
  const xtermInstance = useRef<XTerm | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);

  const [command, setCommand] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [history, setHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState<number>(-1);

  // Initialize xterm.js
  useEffect(() => {
    if (!terminalRef.current) return;

    const term = new XTerm({
      theme: {
        background: '#090a0c',
        foreground: '#e2e8f0',
        cursor: '#3b82f6',
        selectionBackground: 'rgba(59, 130, 246, 0.3)',
        black: '#1e222a',
        red: '#f43f5e',
        green: '#10b981',
        yellow: '#f59e0b',
        blue: '#38bdf8',
        magenta: '#d946ef',
        cyan: '#06b6d4',
        white: '#f8fafc',
        brightBlack: '#475569',
        brightRed: '#fb7185',
        brightGreen: '#34d399',
        brightYellow: '#fbbf24',
        brightBlue: '#60a5fa',
        brightMagenta: '#e879f9',
        brightCyan: '#22d3ee',
        brightWhite: '#ffffff',
      },
      fontFamily: 'JetBrains Mono, Menlo, Monaco, Consolas, monospace',
      fontSize: 13,
      lineHeight: 1.4,
      cursorBlink: true,
      convertEol: true,
      disableStdin: true, // We take input via dedicated UI input bar
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);

    term.open(terminalRef.current);
    fitAddon.fit();

    xtermInstance.current = term;
    fitAddonRef.current = fitAddon;

    term.writeln('\x1b[1;32m[CraftSphere Console]\x1b[0m');
    if (statusRef.current === 'online') {
      term.writeln('\x1b[90mПодключено к потоку вывода сервера...\x1b[0m\r\n');
    } else {
      term.writeln('\x1b[33m[CraftSphere] Сервер в режиме офлайн. Нажмите «Запустить» в шапке.\x1b[0m\r\n');
    }

    const handleResize = () => {
      try {
        fitAddon.fit();
      } catch {}
    };

    window.addEventListener('resize', handleResize);

    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let reconnectAttempt = 0;
    let isDisposed = false;

    const connectLogsWs = async () => {
      if (isDisposed) return;
      try {
        const wsUrl = await buildAuthenticatedWsUrl('/ws');
        if (isDisposed) return;
        ws = new WebSocket(wsUrl);
        ws.onopen = () => {
          reconnectAttempt = 0;
        };
        ws.onmessage = (event) => {
          try {
            const payload = JSON.parse(event.data);
            if (payload?.type === 'log' && typeof payload.message === 'string') {
              term.writeln(payload.message);
            }
          } catch {}
        };
        ws.onclose = () => {
          if (!isDisposed) {
            const delay = Math.min(15000, 1000 * Math.pow(2, reconnectAttempt));
            reconnectAttempt += 1;
            reconnectTimer = setTimeout(connectLogsWs, delay);
          }
        };
        ws.onerror = () => {
          try {
            ws?.close();
          } catch {}
        };
      } catch {
        if (!isDisposed) {
          const delay = Math.min(15000, 1000 * Math.pow(2, reconnectAttempt));
          reconnectAttempt += 1;
          reconnectTimer = setTimeout(connectLogsWs, delay);
        }
      }
    };

    connectLogsWs();

    return () => {
      isDisposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      try {
        ws?.close();
      } catch {}
      window.removeEventListener('resize', handleResize);
      term.dispose();
    };
  }, []);

  const handleSendCommand = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cmd = command.trim();
    if (!cmd || isSending) return;

    setIsSending(true);
    if (xtermInstance.current) {
      xtermInstance.current.writeln(`\x1b[1;33m> ${cmd}\x1b[0m`);
    }

    setHistory((prev) => [cmd, ...prev]);
    setHistoryIndex(-1);
    setCommand('');

    try {
      const res = await api.sendCommand(cmd);
      if (!res?.success) {
        if (xtermInstance.current) {
          xtermInstance.current.writeln('\x1b[31m[Ошибка] Команда не доставлена (сервер офлайн или отказано в доступе).\x1b[0m');
        }
        toast.error('Команда не выполнена', 'Убедитесь, что сервер запущен.');
      }
    } catch {
      toast.error('Ошибка отправки', 'Не удалось передать команду серверу.');
    } finally {
      setIsSending(false);
    }
  };

  const handleQuickCommand = (cmd: string) => {
    setCommand(cmd);
  };

  const handleClear = () => {
    if (xtermInstance.current) {
      xtermInstance.current.clear();
      xtermInstance.current.writeln('\x1b[90mЖурнал консоли очищен.\x1b[0m\r\n');
    }
  };

  return (
    <div className="h-[calc(100vh-8rem)] flex flex-col space-y-3">
      {/* Console Top Actions */}
      <div
        style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
        className="flex flex-wrap items-center justify-between gap-3 border rounded-xl px-4 py-3 shrink-0"
      >
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-lg bg-blue-500/10 text-blue-500 border border-blue-500/20">
            <TerminalIcon className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
              Консоль сервера Minecraft
              <span className="text-[10px] font-normal text-[var(--text-muted)] font-mono">/server/stdin</span>
            </h2>
            <p className="text-xs text-[var(--text-muted)]">Интерактивный ввод команд и чтение потока логов в реальном времени</p>
          </div>
        </div>

        {/* Quick Actions */}
        <div className="flex items-center gap-2">
          <button
            onClick={handleClear}
            title="Очистить экран консоли"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg hover:bg-[var(--bg-subtle-hover)] text-xs font-medium border transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Очистить</span>
          </button>
        </div>
      </div>

      {/* Terminal Container */}
      <div className="dark-surface flex-1 bg-[#090a0c] border border-[var(--border-medium)] rounded-xl p-3 overflow-hidden shadow-inner relative">
        <div ref={terminalRef} className="w-full h-full" />
      </div>

      {/* Quick Suggestion Chips */}
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <span className="text-[11px] font-semibold text-[var(--text-muted)] flex items-center gap-1">
          <Sparkles className="w-3 h-3 text-blue-500" /> Быстрые команды:
        </span>
        {['help', 'whitelist on', 'time set day', 'weather clear', 'save-all', 'tps'].map((cmd) => (
          <button
            key={cmd}
            onClick={() => handleQuickCommand(cmd)}
            style={{
              backgroundColor: 'var(--bg-panel)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
            className="px-2.5 py-1 rounded-md hover:bg-[var(--bg-card-hover)] border hover:text-[var(--text-primary)] font-mono text-[11px] transition-all"
          >
            {cmd}
          </button>
        ))}
      </div>

      {/* Input Command Bar */}
      <form onSubmit={handleSendCommand} className="flex items-center gap-2 shrink-0">
        <div className="relative flex-1">
          <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-mono text-blue-500 font-bold text-sm select-none">
            &gt;
          </span>
          <input
            type="text"
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp') {
                if (history.length > 0 && historyIndex < history.length - 1) {
                  const nextIdx = historyIndex + 1;
                  setHistoryIndex(nextIdx);
                  setCommand(history[nextIdx]);
                }
              } else if (e.key === 'ArrowDown') {
                if (historyIndex > 0) {
                  const nextIdx = historyIndex - 1;
                  setHistoryIndex(nextIdx);
                  setCommand(history[nextIdx]);
                } else if (historyIndex === 0) {
                  setHistoryIndex(-1);
                  setCommand('');
                }
              }
            }}
            placeholder="Введите команду сервера (например: op Notch, gamemode creative, tp...)"
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-medium)',
              color: 'var(--text-primary)',
            }}
            className="w-full border focus:border-blue-500 rounded-xl pl-8 pr-4 py-3 text-sm font-mono placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-1 focus:ring-blue-500/50 transition-all"
          />
        </div>

        <button
          type="submit"
          disabled={!command.trim() || isSending}
          className="px-5 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 active:bg-blue-700 disabled:opacity-40 text-white font-semibold text-sm transition-all flex items-center gap-2 shadow-md shadow-blue-500/20"
        >
          <Send className="w-4 h-4" />
          <span className="hidden sm:inline">{isSending ? 'Отправка...' : 'Отправить'}</span>
        </button>
      </form>
    </div>
  );
};
