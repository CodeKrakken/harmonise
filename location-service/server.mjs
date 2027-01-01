import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createService } from './service.mjs';

const northernIreland = JSON.parse(readFileSync(new URL('./data/ni-postcodes.json', import.meta.url), 'utf8'));
if (!Array.isArray(northernIreland) || northernIreland.length === 0) {
  throw new Error('Northern Ireland place data is missing or empty; run npm run build');
}
const port = Number(process.env.PORT ?? 10000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be a valid TCP port');
const handle = createService({ northernIreland, hasuraEndpoint: process.env.HASURA_GRAPHQL_ENDPOINT });
createServer(async (request, response) => {
  try {
    const result = await handle(new Request(new URL(request.url, 'http://localhost'), { method: request.method }));
    response.writeHead(result.status, Object.fromEntries(result.headers));
    response.end(await result.text());
  } catch (error) {
    console.error('Local HTTP server error:', error);
    response.writeHead(500).end('Internal server error');
  }
}).listen(port, '0.0.0.0', () => {
  console.log(`Location service listening on port ${port}`);
});
