import React, { useEffect, useRef, useState } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import {
  Send,
  Trash2,
  Download,
  Terminal as TerminalIcon,
  Sparkles,
} from 'lucide-react';
import { api, getApiBase } from '../services/api';
import type { ServerStatus } from '@craft-sphere/shared';

interface ConsolePageProps {
  status: ServerStatus;
}

export const ConsolePage: React.FC<ConsolePageProps> = ({ status }) => {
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
    if (status === 'online') {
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
    let isDisposed = false;

    const connectLogsWs = () => {
      if (isDisposed) return;
      const wsBase = getApiBase().startsWith('http')
        ? getApiBase().replace(/^http/, 'ws').replace(/\/api$/, '')
        : `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}`;
      try {
        ws = new WebSocket(`${wsBase}/ws`);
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
            reconnectTimer = setTimeout(connectLogsWs, 3000);
          }
        };
        ws.onerror = () => {
          try {
            ws?.close();
          } catch {}
        };
      } catch {}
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
      await api.sendCommand(cmd);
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
      <div className="flex flex-wrap items-center justify-between gap-3 bg-[#121417] border border-white/10 rounded-xl px-4 py-3 shrink-0">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-lg bg-blue-500/10 text-blue-400 border border-blue-500/20">
            <TerminalIcon className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              Консоль сервера Minecraft
              <span className="text-[10px] font-normal text-slate-400 font-mono">/server/stdin</span>
            </h2>
            <p className="text-xs text-slate-400">Интерактивный ввод команд и чтение потока логов в реальном времени</p>
          </div>
        </div>

        {/* Quick Actions */}
        <div className="flex items-center gap-2">
          <button
            onClick={handleClear}
            title="Очистить экран консоли"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 text-xs font-medium border border-white/10 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5 text-slate-400" />
            <span>Очистить</span>
          </button>
        </div>
      </div>

      {/* Terminal Container */}
      <div className="flex-1 bg-[#090a0c] border border-white/10 rounded-xl p-3 overflow-hidden shadow-inner relative">
        <div ref={terminalRef} className="w-full h-full" />
      </div>

      {/* Quick Suggestion Chips */}
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <span className="text-[11px] font-semibold text-slate-400 flex items-center gap-1">
          <Sparkles className="w-3 h-3 text-blue-400" /> Быстрые команды:
        </span>
        {['help', 'whitelist on', 'time set day', 'weather clear', 'save-all', 'tps'].map((cmd) => (
          <button
            key={cmd}
            onClick={() => handleQuickCommand(cmd)}
            className="px-2.5 py-1 rounded-md bg-[#16191f] hover:bg-[#20252e] border border-white/10 text-slate-300 hover:text-white font-mono text-[11px] transition-all"
          >
            {cmd}
          </button>
        ))}
      </div>

      {/* Input Command Bar */}
      <form onSubmit={handleSendCommand} className="flex items-center gap-2 shrink-0">
        <div className="relative flex-1">
          <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-mono text-blue-400 font-bold text-sm select-none">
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
            className="w-full bg-[#121417] border border-white/10 focus:border-blue-500 rounded-xl pl-8 pr-4 py-3 text-sm font-mono text-white placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-blue-500/50 transition-all"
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
