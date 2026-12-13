/** Serves dist/ for local testing: `bun serve.ts [port]`. Web Bluetooth needs https or localhost. */
const port = Number(process.argv[2] ?? process.env.PORT ?? 8091);
const root = `${import.meta.dir}/dist`;
Bun.serve({
  port,
  hostname: "0.0.0.0",
  async fetch(req) {
    let path = decodeURIComponent(new URL(req.url).pathname);
    if (path.includes("..")) return new Response("Bad path", { status: 400 });
    if (path.endsWith("/")) path += "index.html";
    const file = Bun.file(root + path);
    return (await file.exists()) ? new Response(file) : new Response("Not found", { status: 404 });
  },
});
console.log(`serving dist/ on :${port}`);
