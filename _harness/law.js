// Local harness: run api/law-search.js handler with a mock req/res
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
process.chdir(ROOT);
const handler = require(path.join(ROOT, 'api/law-search.js'));

function call(q, scope) {
  return new Promise((resolve) => {
    const req = { method: 'GET', query: { q, scope: scope || 'all' } };
    const res = {
      statusCode: 200,
      headers: {},
      setHeader(k, v) { this.headers[k] = v; },
      status(c) { this.statusCode = c; return this; },
      json(obj) { resolve({ code: this.statusCode, body: obj }); return this; },
      end() { resolve({ code: this.statusCode, body: null }); return this; },
    };
    handler(req, res).catch((e) => resolve({ code: 500, body: { error: String((e && e.stack) || e) } }));
  });
}

(async () => {
  const args = process.argv.slice(2);
  const scope = process.env.SCOPE || 'all';
  for (const q of args) {
    const t0 = Date.now();
    const { code, body } = await call(q, scope);
    console.log('Q:', q, 'code', code, 'ms', Date.now() - t0);
    if (!body || body.error) { console.log('ERROR', body && body.error); continue; }
    console.log('counts', JSON.stringify(body.counts));
    console.log('notes', JSON.stringify(body.notes), 'errors', JSON.stringify(body.errors));
    console.log('domestic:');
    (body.domestic || []).slice(0, 15).forEach((x) => console.log('  ', x.law, x.no, '|', x.title, '| score', x.score));
    console.log('intl:');
    (body.intl || []).slice(0, 6).forEach((x) => console.log('  ', x.agency, x.ref, '|', x.heading));
    console.log('--------------------------------------------------');
  }
})();
