// Read-only smoke checks for a deployed environment.
const [base, slug] = process.argv.slice(2);
if (!base || !/^[a-z0-9.-]+\.[a-z]+$/.test(base) || !slug || !/^[a-z0-9-]+$/.test(slug))
  throw new Error('Usage: node deploy/check.mjs fitbrand.example ironclub');

async function check(host, path, status, verify) {
  const url = 'https://' + host + path;
  try {
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(10000) });
    if (res.status !== status || !(await verify(res))) throw new Error('Unexpected response HTTP ' + res.status);
    console.log('PASS', url);
  } catch (error) {
    console.error('FAIL', url, error.message);
    process.exitCode = 1;
  }
}
const html = async res => res.headers.get('content-type')?.includes('text/html') && (await res.text()).includes('<script');
await check('api.' + base, '/api/v1/ready', 200, async res => (await res.json()).data.ok === true);
await check(base, '/member-app/', 200, html);
await check('vendor.' + base, '/vendor-console', 200, html);
await check(slug + '.' + base, '/admin', 200, html);
await check(slug + '.' + base, '/api/v1/public/gym', 200, async res => (await res.json()).data?.slug === slug);
await check('unknown-' + crypto.randomUUID() + '.' + base, '/admin', 404, () => true);
