import { defineConfig } from 'vite';

// Plain-HTTP dev server for localhost-only testing (localhost is a secure context,
// so WebXR/getUserMedia still work). Use the default HTTPS config for phones on the LAN.
export default defineConfig({
  server: { port: 5174 },
  build: { target: 'es2022' },
});
