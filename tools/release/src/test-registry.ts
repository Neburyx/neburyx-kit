import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';

const log = process.argv[2] ?? '';
const served = process.argv[3] ?? '';
const server = createServer((request, response) => {
  const url = request.url ?? '';
  appendFileSync(log, `${url}\n`);
  const origin = `http://${request.headers.host ?? ''}`;
  const metadata = served === '' ? undefined : /^\/([^/]+)$/.exec(url)?.[1];
  const tarball = served === '' ? undefined : /^\/[^/]+\/-\/([^/]+\.tgz)$/.exec(url)?.[1];
  if (metadata !== undefined && existsSync(join(served, `${metadata}.json`))) {
    response.end(readFileSync(join(served, `${metadata}.json`), 'utf8').replaceAll('__ORIGIN__', origin));
    return;
  }
  if (tarball !== undefined && existsSync(join(served, tarball))) {
    response.end(readFileSync(join(served, tarball)));
    return;
  }
  response.statusCode = 404;
  response.end('{}');
});
server.listen(0, '127.0.0.1', () => {
  const bound = server.address();
  process.stdout.write(`${typeof bound === 'object' && bound !== null ? bound.port : 0}\n`);
});
