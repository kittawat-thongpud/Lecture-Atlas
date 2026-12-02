const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm',
  '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png'
};
function handleRequest(root, req, res) {
  if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405).end();
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
  catch { return res.writeHead(400).end(); }
  const filename = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
  if (!filename.startsWith(root + path.sep) || filename.includes('\0')) return res.writeHead(404).end();
  fs.stat(filename, (error, stat) => {
    if (error || !stat.isFile()) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': types[path.extname(filename)] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff', 'Content-Length': stat.size, 'Cache-Control': 'no-cache' });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(filename).on('error', () => res.destroy()).pipe(res);
  });
}

function createPreviewServer(directory = path.join(__dirname, 'web')) {
  return http.createServer(handleRequest.bind(null,path.resolve(directory)));
}

if (require.main === module) {
  const port = Number(process.argv[2] || 8785);
  const server = createPreviewServer();
  server.listen(port, '127.0.0.1', () => console.log('Lecture Atlas: http://127.0.0.1:' + server.address().port + '/'));
}

module.exports = { createPreviewServer };
