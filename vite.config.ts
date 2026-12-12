import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { siteEnv } from "./vite.site-env";

/** Variáveis VITE_* definidas no ambiente (CI, servidor) valem mais que as do arquivo .env. */
function pickVite(env: NodeJS.ProcessEnv): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter(([k, v]) => k.startsWith("VITE_") && typeof v === "string")) as Record<string, string>;
}

// msDev's — Vite production config
export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8080,
    hmr: {
      overlay: false,
    },
  },
  // Endereços do backend e do site entram no HTML pelas variáveis VITE_SUPABASE_URL e VITE_SITE_URL.
  plugins: [react(), siteEnv({ ...loadEnv(mode, process.cwd(), "VITE_"), ...pickVite(process.env) })],
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  optimizeDeps: {
    include: ["react", "react-dom", "@tanstack/react-query", "react-router-dom", "react-helmet-async"],
  },
}));
