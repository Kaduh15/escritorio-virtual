import type { ReactNode } from 'react';

interface IconProps {
  size?: number;
  className?: string;
}

/** Marca do Escritório Virtual: cubo isométrico em pixel art. */
export function LogoMark({ size = 32, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      className={className}
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      <polygon points="8,1 15,4.5 8,8 1,4.5" fill="#5eead4" />
      <polygon points="1,4.5 8,8 8,15 1,11.5" fill="#2bbf97" />
      <polygon points="15,4.5 8,8 8,15 15,11.5" fill="#0c856d" />
      <rect x="3" y="7" width="2" height="3" fill="#0b111d" opacity="0.5" />
      <rect x="11" y="8" width="2" height="3" fill="#0b111d" opacity="0.4" />
      <rect x="7" y="3" width="2" height="2" fill="#fbbf24" />
      <rect x="5" y="10" width="1" height="1" fill="#a7f3d0" opacity="0.8" />
    </svg>
  );
}

function StrokeIcon({
  size = 16,
  className,
  children,
}: IconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export function IconPanelLeft(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <rect x="2" y="2.5" width="12" height="11" rx="2" />
      <path d="M6 2.5v11" />
      <path d="M10.4 6 8.6 8l1.8 2" />
    </StrokeIcon>
  );
}

export function IconClose(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M4 4l8 8M12 4l-8 8" />
    </StrokeIcon>
  );
}

export function IconRefresh(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M14 8a6 6 0 1 1-6-6c1.68 0 3.29 0.67 4.49 1.83L14 5.33" />
      <path d="M14 2v3.33h-3.33" />
    </StrokeIcon>
  );
}

export function IconTarget(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <circle cx="8" cy="8" r="5.6" />
      <circle cx="8" cy="8" r="2.3" />
      <path d="M8 1v1.6M8 13.4V15M1 8h1.6M13.4 8H15" />
    </StrokeIcon>
  );
}

export function IconAlert(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M8 2.2 14.4 13.2H1.6L8 2.2z" />
      <path d="M8 6.3v3.2" />
      <path d="M8 11.4h.01" strokeWidth="2" />
    </StrokeIcon>
  );
}

export function IconSliders(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M2.5 4.5h6M11.5 4.5h2M2.5 8h2M7.5 8h6M2.5 11.5h6M11.5 11.5h2" />
      <circle cx="10" cy="4.5" r="1.5" />
      <circle cx="6" cy="8" r="1.5" />
      <circle cx="10" cy="11.5" r="1.5" />
    </StrokeIcon>
  );
}

export function IconDownload(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M8 2v8M5 7l3 3 3-3M2.5 11.5v1.3a1.2 1.2 0 0 0 1.2 1.2h8.6a1.2 1.2 0 0 0 1.2-1.2v-1.3" />
    </StrokeIcon>
  );
}

export function IconUpload(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M8 10.5v-8M5 5.5l3-3 3 3M2.5 11.5v1.3a1.2 1.2 0 0 0 1.2 1.2h8.6a1.2 1.2 0 0 0 1.2-1.2v-1.3" />
    </StrokeIcon>
  );
}

export function IconMonitor(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <rect x="1.8" y="2.6" width="12.4" height="8.4" rx="1.6" />
      <path d="M8 11v2.6M5.4 13.6h5.2" />
      <path d="M4.8 6.2h1.4M7.3 6.2h1.4M9.8 6.2h1.4" />
    </StrokeIcon>
  );
}

export function IconSearch(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <circle cx="7" cy="7" r="4.4" />
      <path d="M10.4 10.4 14 14" />
    </StrokeIcon>
  );
}

export function IconBell(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M4 11.2V7.4a4 4 0 0 1 8 0v3.8l1.2 1.6H2.8L4 11.2z" />
      <path d="M6.6 13.8a1.5 1.5 0 0 0 2.8 0" />
    </StrokeIcon>
  );
}

export function IconList(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M5.4 4h8M5.4 8h8M5.4 12h8" />
      <path d="M2.6 4h.01M2.6 8h.01M2.6 12h.01" strokeWidth="2.2" />
    </StrokeIcon>
  );
}

export function IconCopy(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <rect x="5.4" y="5.4" width="8" height="8" rx="1.5" />
      <path d="M2.8 10.6V4a1.2 1.2 0 0 1 1.2-1.2h6.4" />
    </StrokeIcon>
  );
}
