import { appendFileSync } from 'node:fs';
import { createServer } from 'node:http';

const log = process.argv[2] ?? '';
const server = createServer((request, response) => {
  appendFileSync(log, `${request.url ?? ''}\n`);
  response.statusCode = 404;
  response.end('{}');
});
server.listen(0, '127.0.0.1', () => {
  const bound = server.address();
  process.stdout.write(`${typeof bound === 'object' && bound !== null ? bound.port : 0}\n`);
});
