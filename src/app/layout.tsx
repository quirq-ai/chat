import type { Metadata, Viewport } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import "./globals.css";

export const metadata: Metadata = {
  title: "quirq chat",
  description: "Chat with the open models on quirq inference.",
  icons: { icon: "/favicon.svg" },
};

export const viewport: Viewport = {
  themeColor: "#141414",
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
  interactiveWidget: "resizes-content",
};

// Clerk's sign-in and account screens in xo-coworker's dark palette.
const appearance = {
  variables: {
    colorPrimary: "#83D63A",
    colorPrimaryForeground: "#141414",
    colorBackground: "#1B1B1B",
    colorForeground: "#EDEDED",
    colorMutedForeground: "#ACACAC",
    colorMuted: "#232323",
    colorInput: "#171717",
    colorInputForeground: "#EDEDED",
    colorNeutral: "#EDEDED",
    colorBorder: "#303030",
    colorRing: "rgba(131,214,58,.4)",
    colorDanger: "#E68388",
    colorModalBackdrop: "rgba(0,0,0,.55)",
    fontFamily: '"Geist", system-ui, sans-serif',
    borderRadius: "10px",
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <ClerkProvider appearance={appearance}>
      <html lang="en">
        <body>{children}</body>
      </html>
    </ClerkProvider>
  );
}
