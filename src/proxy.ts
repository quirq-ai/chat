import { clerkMiddleware } from "@clerk/nextjs/server";

// Clerk reads the session on every request; pages and route handlers check auth() themselves.
export default clerkMiddleware();

export const config = {
  matcher: [
    "/((?!_next|healthz|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|txt|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
