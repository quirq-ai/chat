import type { MetadataRoute } from "next";

// The web app manifest (served at /manifest.webmanifest): what a phone or desktop needs to install quirq chat
// as an app of its own, with its name, icons and colours, opening in its own window.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "quirq chat",
    short_name: "quirq",
    description: "Chat with the open models on quirq inference.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#141414",
    theme_color: "#141414",
    categories: ["productivity", "utilities"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: "/favicon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
    ],
    shortcuts: [{ name: "New chat", url: "/", icons: [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }] }],
  };
}
