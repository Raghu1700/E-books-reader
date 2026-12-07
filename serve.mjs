import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const root = new URL('./dist/', import.meta.url);
const types = {html:'text/html; charset=utf-8',css:'text/css; charset=utf-8',mjs:'text/javascript; charset=utf-8',wasm:'application/wasm',webmanifest:'application/manifest+json',png:'image/png'};
const port = Number(process.env.FOLIO_PORT || 4173);

createServer(async (request,response) => {
  const path = new URL(request.url, 'http://localhost').pathname;
  const file = path === '/' ? 'index.html' : path.slice(1);
  if (!/^(?:index\.html|style\.css|app\.mjs|manifest\.webmanifest|icon-(?:192|512)\.png|vendor\/(?:[\w.-]+\/)?[\w.-]+)$/.test(file) || file.split('/').some(part => part === '.' || part === '..')) {
    response.writeHead(404).end();
    return;
  }
  try {
    const content = await readFile(new URL(file,root));
    response.writeHead(200,{
      'Content-Type':types[file.split('.').at(-1)] || 'application/octet-stream',
      'X-Content-Type-Options':'nosniff'
    }).end(content);
  } catch {
    response.writeHead(404).end();
  }
}).listen(port,'127.0.0.1',() => console.log('Folio is running at http://127.0.0.1:' + port + '/'));

