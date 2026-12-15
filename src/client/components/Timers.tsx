import { useEffect, useState } from 'react';
import { formatDuration } from '../../domain/behavior';

const WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'] as const;
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'] as const;

const RELATIVE_INTERVAL_MS = 5000;
const FULL_TIME_FORMATTER = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function pad2(value: number): string {
  return value.toString().padStart(2, '0');
}

/** Relógio local HH:MM + data curta (ex.: "ter, 15 dez"), atualizado a cada segundo. */
export function Clock() {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    let interval: number | undefined;
    const align = window.setTimeout(() => {
      setNow(new Date());
      interval = window.setInterval(() => setNow(new Date()), 1000);
    }, 1000 - (Date.now() % 1000));
    return () => {
      window.clearTimeout(align);
      if (interval !== undefined) window.clearInterval(interval);
    };
  }, []);

  const time = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
  const date = `${WEEKDAYS[now.getDay()]}, ${now.getDate()} ${MONTHS[now.getMonth()]}`;
  const iso = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}T${time}`;

  return (
    <div className="clock">
      <time className="clock__time" dateTime={iso}>
        {time}
      </time>
      <span className="clock__date">{date}</span>
    </div>
  );
}

interface DurationTextProps {
  since: string;
}

/** Há quanto tempo o agente está no estado atual, atualizado a cada segundo. */
export function DurationText({ since }: DurationTextProps) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [since]);

  const start = Date.parse(since);
  if (!Number.isFinite(start)) return <>—</>;
  return <>{formatDuration(Math.max(0, now - start))}</>;
}

export function formatRelativeTime(diffMs: number): string {
  if (!Number.isFinite(diffMs) || diffMs < 5000) return 'agora';
  const seconds = Math.floor(diffMs / 1000);
  if (seconds < 60) return `há ${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `há ${minutes}min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `há ${hours}h`;
  return `há ${Math.floor(hours / 24)}d`;
}

interface RelativeTimeProps {
  at: string;
  className?: string;
}

/** Tempo relativo ("agora", "há 12s", "há 2min") atualizado a cada 5s. */
export function RelativeTime({ at, className }: RelativeTimeProps) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), RELATIVE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [at]);

  const timestamp = Date.parse(at);
  if (!Number.isFinite(timestamp)) {
    return <span className={className}>agora</span>;
  }
  const diff = Math.max(0, now - timestamp);
  const full = FULL_TIME_FORMATTER.format(new Date(timestamp));

  return (
    <time className={className} dateTime={at} title={full}>
      {formatRelativeTime(diff)}
    </time>
  );
}
