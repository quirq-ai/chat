// Icons from xo-coworker's icon pack (core/ui/icons/source/xo), drawn in the current text colour.
type P = { size?: number; className?: string };

function Stroke({ d, at, size = 18, className }: P & { d: string; at: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden="true">
      <g transform={`translate(${at})`}>
        <path d={d} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" />
      </g>
    </svg>
  );
}

export const SidebarIcon = (p: P) => (
  <Stroke {...p} at="3 4.5" d="M6.5 0 L6.5 15 M2.6 4 L4 4 M2.6 6.5 L4 6.5 M4 0 L14 0 C16.209 0 18 1.791 18 4 L18 11 C18 13.209 16.209 15 14 15 L4 15 C1.791 15 0 13.209 0 11 L0 4 C0 1.791 1.791 0 4 0 Z" />
);
export const NewChatIcon = (p: P) => (
  <Stroke {...p} at="4 3.77" d="M10.5 2.229 L14 5.729 M0 16.229 L1 11.729 L12.3 0.429 C12.883 -0.143 13.817 -0.143 14.4 0.429 L15.8 1.829 C16.372 2.412 16.372 3.346 15.8 3.929 L4.5 15.229 Z" />
);
export const EditIcon = NewChatIcon;
export const MenuIcon = (p: P) => <Stroke {...p} at="4 7" d="M0 0 L16 0 M0 5 L16 5 M0 10 L10 10" />;
export const SendIcon = (p: P) => <Stroke {...p} at="6 4.5" d="M6 15 L6 0 M0 6 L6 0 L12 6" />;
export const ArrowDownIcon = (p: P) => <Stroke {...p} at="6 4.5" d="M6 0 L6 15 M0 9 L6 15 L12 9" />;
export const ChevronDownIcon = (p: P) => <Stroke {...p} at="6 9" d="M0 0 L6 6 L12 0" />;
export const CheckIcon = (p: P) => <Stroke {...p} at="4.5 6.5" d="M0 6 L5 11 L15 0" />;
export const CloseIcon = (p: P) => <Stroke {...p} at="6 6" d="M0 0 L12 12 M12 0 L0 12" />;
export const CopyIcon = (p: P) => (
  <Stroke {...p} at="3 3.5" d="M13 5 L13 3 C13 1.343 11.657 0 10 0 L3 0 C1.343 0 0 1.343 0 3 L0 9 C0 10.657 1.343 12 3 12 L5 12 M8 5 L15 5 C16.657 5 18 6.343 18 8 L18 14 C18 15.657 16.657 17 15 17 L8 17 C6.343 17 5 15.657 5 14 L5 8 C5 6.343 6.343 5 8 5 Z" />
);
export const RetryIcon = (p: P) => (
  <Stroke {...p} at="4.5 3.5" d="M15.001 8.5 C15.004 12.078 12.479 15.16 8.97 15.861 C5.461 16.562 1.946 14.687 0.574 11.382 C-0.798 8.077 0.356 4.263 3.33 2.273 C6.304 0.283 10.269 0.671 12.801 3.2 M14.001 0 L14.001 4 L10.001 4" />
);
export const DeleteIcon = (p: P) => (
  <Stroke {...p} at="4.5 3.5" d="M0 3 L15 3 M5 3 L5 1 C5 0.448 5.448 0 6 0 L9 0 C9.552 0 10 0.448 10 1 L10 3 M2 3 L2.9 15.6 C2.953 16.389 3.609 17.002 4.4 17 L10.6 17 C11.391 17.002 12.047 16.389 12.1 15.6 L13 3 M5.5 7 L5.5 13 M9.5 7 L9.5 13" />
);
export const LightbulbIcon = (p: P) => (
  <Stroke {...p} at="6.5 3.5" d="M3 13.5 L8 13.5 M4 17 L7 17 M5.5 0 C7.868 0 9.969 1.515 10.718 3.761 C11.467 6.007 10.694 8.48 8.8 9.9 C8 10.5 7.5 11.4 7.5 12.3 L7.5 13.5 L3.5 13.5 L3.5 12.3 C3.5 11.4 3 10.5 2.2 9.9 C0.306 8.48 -0.466 6.007 0.283 3.761 C1.031 1.515 3.133 0 5.5 0 Z" />
);

export function MoreIcon({ size = 18, className }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden="true" fill="currentColor">
      <circle cx="4.5" cy="12" r="1.75" />
      <circle cx="12" cy="12" r="1.75" />
      <circle cx="19.5" cy="12" r="1.75" />
    </svg>
  );
}

export function StopIcon({ size = 18, className }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden="true">
      <rect x="6.5" y="6.5" width="11" height="11" rx="3" fill="currentColor" />
    </svg>
  );
}

/** The xo mark: a grey ✕ and a green ◇, as in xo-coworker's frame. */
export function XoMark({ height = 14, className }: { height?: number; className?: string }) {
  return (
    <svg height={height} width={(height * 42) / 20} viewBox="0 0 42 20" className={className} aria-label="xo">
      <path d="M3 3.5 L9.5 10 L3 16.5 M19 3.5 L12.5 10 L19 16.5" fill="none" strokeWidth="2.5" stroke="var(--mark-x)" />
      <path d="M30 3.5 L23.5 10 L30 16.5 M33 3.5 L39.5 10 L33 16.5" fill="none" strokeWidth="2.5" stroke="var(--mark-o)" />
    </svg>
  );
}
