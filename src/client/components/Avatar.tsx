import type { CSSProperties } from 'react';

interface AvatarProps {
  name: string;
  hue: number;
  size?: 'sm' | 'lg';
}

function normalizeHue(hue: number): number {
  if (!Number.isFinite(hue)) return 215;
  return ((Math.round(hue) % 360) + 360) % 360;
}

function initialOf(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '?';
  return Array.from(trimmed)[0].toLocaleUpperCase('pt-BR');
}

/** Círculo com a inicial do agente, colorido a partir de `agent.hue`. */
export function Avatar({ name, hue, size = 'sm' }: AvatarProps) {
  const h = normalizeHue(hue);
  // Matizes claros (amarelo → ciano) pedem tinta escura; os demais, tinta clara.
  const ink = h > 30 && h < 195 ? '#06111c' : '#f8fafc';
  const style = {
    '--avatar-light': `hsl(${h} 68% 64%)`,
    '--avatar-dark': `hsl(${h} 56% 44%)`,
    '--avatar-ink': ink,
  } as CSSProperties;

  return (
    <span className={`avatar avatar--${size}`} style={style} aria-hidden="true">
      {initialOf(name)}
    </span>
  );
}
