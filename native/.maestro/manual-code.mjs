import { randomBytes } from "node:crypto";
import { createServer } from "node:http";

function requestManualValue(role, kind, { timeout = 900000, onReady = (url) => {
  console.log(`${role} ${kind}: ${url}`);
} } = {}) {
  if (!["band", "promoter", "venue"].includes(role)) throw new Error("Invalid fixture role.");
  const isCode = kind === "verification";
  const field = isCode ? "code" : "password";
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
          `<!doctype html><title>Harmonise ${kind}</title><h1>${role} ${kind}</h1>` +
          `<p>Enter the fixture ${isCode ? "verification code" : "password"}. It will not be shown in chat.</p>` +
          `<form method="post"><label>${isCode ? "Verification code" : "Password"} ` +
          `<input name="${field}" type="password" ${isCode ? 'inputmode="numeric" pattern="[0-9]{6}" autocomplete="one-time-code"' : 'autocomplete="off"'} required>` +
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
        if (body.length > 8192) request.destroy();
      });
      request.on("end", () => {
        const values = new URLSearchParams(body);
        const value = values.get(field);
        const valid = isCode ? /^\d{6}$/.test(value ?? "") :
          typeof value === "string" && value.length > 0 && value.length <= 1024 && !/[\r\n\0]/.test(value);
        if (completed || values.getAll(field).length !== 1 || !valid) {
          response.writeHead(400, headers).end(isCode ? "Enter the six-digit code and try again." :
            "Enter a valid password and try again.");
          return;
        }
        completed = true;
        response.writeHead(200, headers).end("Input received. Return to the test run.");
        resolve(value);
      });
    });
    server.on("error", () => reject(new Error(`Could not start the local ${kind} prompt.`)));
    server.listen(0, "127.0.0.1", () => {
      onReady(`http://127.0.0.1:${server.address().port}${path}`);
    });
    timer = setTimeout(() => reject(new Error(`${role} ${kind} prompt timed out.`)), timeout);
  }).finally(() => {
    clearTimeout(timer);
    server?.close();
  });
}

export function requestManualCode(role, options) {
  return requestManualValue(role, "verification", options);
}

export function requestManualPassword(role, options) {
  return requestManualValue(role, "password", options);
}
