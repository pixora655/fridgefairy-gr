import { defineConfig } from "vite";
import tsConfigPaths from "vite-tsconfig-paths";
import tailwindcss from "@tailwindcss/vite";
import viteReact from "@vitejs/plugin-react";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import { fileURLToPath } from "node:url";

// The Netlify adapter touches Node-only globals while it is imported. Load it
// for production builds only so the Lovable development runtime can boot Vite.
export default defineConfig(async ({ command }) => ({
  plugins: [
    tsConfigPaths(),
    tailwindcss(),
    tanstackStart(),
    ...(command === "build" ? [(await import("@netlify/vite-plugin-tanstack-start")).default()] : []),
    viteReact(),
  ],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) }, dedupe: ["react", "react-dom", "@tanstack/react-router"] },
}));
