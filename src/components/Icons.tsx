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

// A wrench, for tool calls (Feather's "tool", MIT).
export const ToolIcon = (p: P) => (
  <Stroke {...p} at="0 0" d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
);
// A plug, for connectors (Lucide's "plug", ISC).
export const PlugIcon = (p: P) => <Stroke {...p} at="0 0" d="M12 22v-5 M9 8V2 M15 8V2 M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z" />;
// A tray with an arrow into it, for installing the app (Lucide's "download", ISC).
export const InstallIcon = (p: P) => <Stroke {...p} at="0 0" d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4 M7 10l5 5 5-5 M12 15V3" />;
export const CodeIcon = (p: P) => <Stroke {...p} at="0 0" d="M8 7 L3 12 L8 17 M16 7 L21 12 L16 17 M13.5 5 L10.5 19" />;
export const PlusIcon = (p: P) => <Stroke {...p} at="5 5" d="M7 0 L7 14 M0 7 L14 7" />;
export const AlertIcon = (p: P) => <Stroke {...p} at="2.5 3" d="M9.5 0 L19 17 L0 17 Z M9.5 6.5 L9.5 10.5 M9.5 13.5 L9.5 13.6" />;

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

/** quirq's "q", the mark on the app icon (llm-benchmark-dashboard/src/brand/quirq-mark.svg). */
export function QuirqMark({ height = 16, className }: { height?: number; className?: string }) {
  return (
    <svg height={height} width={(height * 100) / 132} viewBox="0 0 100 132" className={className} aria-hidden="true">
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M50 0A50 50 0 0 1 100 50V118A14 14 0 0 1 86 132A14 14 0 0 1 72 118V94.87A50 50 0 1 1 50 0ZM50 33A17 17 0 1 0 50 67A17 17 0 1 0 50 33Z"
      />
    </svg>
  );
}

/** The quirq app icon: the white "q" on a black rounded square. */
export function QuirqIcon({ size = 32, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={className} aria-label="quirq">
      <rect width="64" height="64" rx="14" fill="#000" />
      <path
        transform="translate(15,9) scale(0.34)"
        fill="#f4f3f0"
        fillRule="evenodd"
        d="M50 0A50 50 0 0 1 100 50V118A14 14 0 0 1 86 132A14 14 0 0 1 72 118V94.87A50 50 0 1 1 50 0ZM50 33A17 17 0 1 0 50 67A17 17 0 1 0 50 33Z"
      />
    </svg>
  );
}

/** The quirq wordmark, in the current text colour. Its descenders sit below the baseline. */
export function QuirqWordmark({ height = 18, className }: { height?: number; className?: string }) {
  return (
    <svg height={height} width={(height * 296) / 119} viewBox="0 0 296 119" fill="currentColor" className={className} role="img" aria-label="quirq">
      <path d="M65.2273 118.187V60.2472C65.2273 42.1488 51.3801 28.6661 32.5529 28.6661C14.0901 28.6661 0 42.9991 0 60.2472C0 79.0745 12.8754 92.1928 31.5812 92.1928C37.6545 92.1928 43.4848 90.0064 47.9791 86.4839V118.187H65.2273ZM32.5529 75.9163C23.6859 75.9163 17.2482 68.8713 17.2482 60.3687C17.2482 51.8661 23.6859 44.9425 32.5529 44.9425C41.4199 44.9425 47.9791 51.8661 47.9791 60.3687C47.9791 68.8713 41.4199 75.9163 32.5529 75.9163Z" />
      <path d="M109.319 75.4304C100.452 75.4304 96.0795 67.5352 96.0795 58.3037V30.3665H78.8313V60.2472C78.8313 77.8598 89.2774 92.0713 109.319 92.0713C129.483 92.0713 139.929 77.8598 139.929 60.2472V30.3665H122.681V58.1823C122.681 67.5352 118.186 75.4304 109.319 75.4304Z" />
      <path d="M164.708 21.378C170.538 21.378 175.275 16.6408 175.275 10.689C175.275 4.85863 170.538 -7.62939e-06 164.708 -7.62939e-06C158.877 -7.62939e-06 154.019 4.85863 154.019 10.689C154.019 16.6408 158.877 21.378 164.708 21.378ZM156.084 30.3665V90.4922H173.332V30.3665H156.084Z" />
      <path d="M207.464 90.4922V56.6032C207.464 49.4367 211.594 45.0639 218.396 45.0639C221.554 45.0639 225.077 45.9142 227.992 47.6147V30.8524C224.955 29.5162 220.704 28.7874 216.817 28.7874C198.961 28.7874 190.216 40.5696 190.216 55.9958V90.4922H207.464Z" />
      <path d="M295.77 118.187V60.2472C295.77 42.1488 281.923 28.6661 263.096 28.6661C244.633 28.6661 230.543 42.9991 230.543 60.2472C230.543 79.0745 243.418 92.1928 262.124 92.1928C268.197 92.1928 274.028 90.0064 278.522 86.4839V118.187H295.77ZM263.096 75.9163C254.229 75.9163 247.791 68.8713 247.791 60.3687C247.791 51.8661 254.229 44.9425 263.096 44.9425C271.963 44.9425 278.522 51.8661 278.522 60.3687C278.522 68.8713 271.963 75.9163 263.096 75.9163Z" />
    </svg>
  );
}
export const MicIcon = (p: P) => (
  <Stroke {...p} at="7 3.5" d="M5 0 C6.657 0 8 1.343 8 3 L8 8 C8 9.657 6.657 11 5 11 C3.343 11 2 9.657 2 8 L2 3 C2 1.343 3.343 0 5 0 Z M0 8 C0 10.761 2.239 13 5 13 C7.761 13 10 10.761 10 8 M5 13 L5 17" />
);
export const MicOffIcon = (p: P) => (
  <Stroke {...p} at="7 3.5" d="M5 0 C6.657 0 8 1.343 8 3 L8 8 C8 9.657 6.657 11 5 11 C3.343 11 2 9.657 2 8 L2 3 C2 1.343 3.343 0 5 0 Z M0 8 C0 10.761 2.239 13 5 13 C7.761 13 10 10.761 10 8 M5 13 L5 17 M-2 0.5 L12 16.5" />
);
// A video camera, with a slash when off (Lucide's "video" / "video-off", ISC).
const CAMERA = "M16 13 L21.223 16.482 A0.5 0.5 0 0 0 22 16.066 V7.87 A0.5 0.5 0 0 0 21.248 7.438 L16 10.5 M4 6 H14 A2 2 0 0 1 16 8 V16 A2 2 0 0 1 14 18 H4 A2 2 0 0 1 2 16 V8 A2 2 0 0 1 4 6 Z";
export const CameraIcon = (p: P) => <Stroke {...p} at="0 0" d={CAMERA} />;
export const CameraOffIcon = (p: P) => <Stroke {...p} at="0 0" d={`${CAMERA} M2 2 L22 22`} />;
// A screen with an arrow up out of it, for sharing the screen (Lucide's "monitor-up", ISC).
export const ScreenShareIcon = (p: P) => (
  <Stroke {...p} at="0 0" d="M9 10 L12 7 L15 10 M12 13 V7 M4 3 H20 A2 2 0 0 1 22 5 V15 A2 2 0 0 1 20 17 H4 A2 2 0 0 1 2 15 V5 A2 2 0 0 1 4 3 Z M12 17 V21 M8 21 H16" />
);
// Two arrows around a lens, for switching between the front and back camera (Lucide's "switch-camera", ISC).
export const FlipCameraIcon = (p: P) => (
  <Stroke {...p} at="0 0" d="M11 19 H4 A2 2 0 0 1 2 17 V7 A2 2 0 0 1 4 5 H9 M13 5 H20 A2 2 0 0 1 22 7 V17 A2 2 0 0 1 20 19 H15 M15 12 A3 3 0 1 1 9 12 A3 3 0 1 1 15 12 Z M18 22 L15 19 L18 16 M6 2 L9 5 L6 8" />
);
// A paper clip, for adding photos and clips to a message (Lucide's "paperclip", ISC).
export const PaperclipIcon = (p: P) => (
  <Stroke {...p} at="0 0" d="M16 6 L7.586 14.586 A2 2 0 0 0 10.415 17.415 L18.829 8.829 A4 4 0 1 0 13.172 3.172 L4.793 11.723 A6 6 0 1 0 13.278 20.208 L21.657 11.657" />
);
// A play triangle, filled, for clips.
export function PlayIcon({ size = 18, className }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path d="M7 4.5 L19.5 12 L7 19.5 Z" fill="currentColor" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}
