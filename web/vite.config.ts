import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// A relative base lets the same build run from any path: GitHub Pages
// (/repo-name/), an S3/CloudFront origin, or `npm run preview`.
export default defineConfig({
  base: "./",
  plugins: [react()],
});
