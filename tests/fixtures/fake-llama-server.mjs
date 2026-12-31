// Stands in for llama-server.exe: same flags that matter (--port, API key from the environment).
import { createServer } from 'node:http';

const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
const gpu = process.argv.includes('99');
if (process.env.FAKE_FAIL_ALWAYS || (process.env.FAKE_FAIL_GPU && gpu)) process.exit(1);
createServer((req, res) => {
  if (req.url === '/health') return res.writeHead(200).end('{"status":"ok"}');
  if (req.headers.authorization !== `Bearer ${process.env.LLAMA_API_KEY}`) return res.writeHead(401).end();
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Hello there.' } }] })}\n\n`);
  res.end('data: [DONE]\n\n');
  if (process.env.FAKE_CRASH_AFTER_CHAT) setTimeout(() => process.exit(3), 30);
}).listen(port, '127.0.0.1');
