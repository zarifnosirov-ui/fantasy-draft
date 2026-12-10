// Мини-прокси: supabase-js ходит на /rest/v1/*, а локальный PostgREST слушает корень.
import http from "node:http";
const target = process.env.PGRST_URL ?? "http://127.0.0.1:3001";
const port = Number(process.env.PROXY_PORT ?? 3002);
http
  .createServer((req, res) => {
    // Заглушка Supabase Auth для локальной проверки интерфейса: GET /auth/v1/user по JWT из заголовка.
    if (req.url.startsWith("/auth/v1/user")) {
      const token = (req.headers.authorization ?? "").replace(/^Bearer /, "");
      try {
        const claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ id: claims.sub, aud: "authenticated", role: "authenticated", email: claims.email ?? "", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() }));
      } catch {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ message: "invalid token" }));
      }
      return;
    }
    const url = req.url.replace(/^\/rest\/v1/, "");
    const p = http.request(target + url, { method: req.method, headers: { ...req.headers, host: new URL(target).host } }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    p.on("error", (e) => {
      res.writeHead(502);
      res.end(String(e));
    });
    req.pipe(p);
  })
  .listen(port, () => console.log(`proxy :${port} → ${target}`));
