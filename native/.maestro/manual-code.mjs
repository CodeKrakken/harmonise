import { randomBytes } from "node:crypto";
import { createServer } from "node:http";

export function requestManualCode(role, { timeout = 900000, onReady = (url) => {
  console.log(`${role} verification: ${url}`);
} } = {}) {
  if (!["band", "promoter", "venue"].includes(role)) throw new Error("Invalid verification role.");
  const path = `/${randomBytes(24).toString("base64url")}`;
  let server;
  let timer;
  return new Promise((resolve, reject) => {
    let completed = false;
    server = createServer((request, response) => {
      const origin = `http://127.0.0.1:${server.address().port}`;
      const headers = {
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
        "Content-Type": "text/html; charset=utf-8",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
      };
      if (completed || request.url !== path || request.headers.host !== new URL(origin).host) {
        response.writeHead(404, headers).end("Not found.");
        return;
      }
      if (request.method === "GET") {
        response.writeHead(200, headers).end(
          `<!doctype html><title>Harmonise verification</title><h1>${role} verification</h1>` +
          '<p>Enter the code from your Clerk email. It will not be shown in chat.</p>' +
          '<form method="post"><label>Verification code ' +
          '<input name="code" type="password" inputmode="numeric" pattern="[0-9]{6}" autocomplete="one-time-code" required>' +
          '</label><button type="submit">Continue</button></form>',
        );
        return;
      }
      if (request.method !== "POST" || (request.headers.origin && ![origin, "null"].includes(request.headers.origin)) ||
          request.headers["content-type"]?.split(";")[0] !== "application/x-www-form-urlencoded") {
        response.writeHead(403, headers).end("Invalid request.");
        return;
      }
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk) => {
        body += chunk;
        if (body.length > 1024) request.destroy();
      });
      request.on("end", () => {
        const values = new URLSearchParams(body);
        const code = values.get("code");
        if (completed || values.getAll("code").length !== 1 || !/^\d{6}$/.test(code ?? "")) {
          response.writeHead(400, headers).end("Enter the six-digit code and try again.");
          return;
        }
        completed = true;
        response.writeHead(200, headers).end("Code received. Return to the test run.");
        resolve(code);
      });
    });
    server.on("error", () => reject(new Error("Could not start the local verification prompt.")));
    server.listen(0, "127.0.0.1", () => {
      onReady(`http://127.0.0.1:${server.address().port}${path}`);
    });
    timer = setTimeout(() => reject(new Error(`${role} verification prompt timed out.`)), timeout);
  }).finally(() => {
    clearTimeout(timer);
    server?.close();
  });
}
