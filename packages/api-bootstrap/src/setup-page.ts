/** The one-form page of `GET /` (03 §6.3). It loads nothing from elsewhere. */
export const setupPage = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>kapsle setup</title>
<style>
body { font-family: sans-serif; max-width: 28rem; margin: 2rem auto; padding: 0 1rem; }
label, input { display: block; box-sizing: border-box; width: 100%; }
label { margin-top: 1rem; }
button { margin-top: 1.5rem; }
pre { white-space: pre-wrap; }
</style>
</head>
<body>
<h1>Create the WS API</h1>
<p><strong>The new API has no authentication.</strong> Everything is open until you set it up.</p>
<form id="setup">
<label>Listen host <input name="host" placeholder="0.0.0.0"></label>
<label>Listen port <input name="port" type="number" min="1" max="65535" value="8401" required></label>
<fieldset>
<legend>TLS (optional)</legend>
<label>Certificate file <input name="certFile"></label>
<label>Key file <input name="keyFile"></label>
</fieldset>
<label>Public URL (optional) <input name="publicUrl" type="url"></label>
<button>Create</button>
</form>
<pre id="result" role="alert"></pre>
<script>
const form = document.getElementById('setup');
const result = document.getElementById('result');
const explain = (answer) => {
  if (answer.issues) {
    return answer.issues
      .map((i) => i.path.join('.') + ': ' + (i.message.en || i.message))
      .join('\\n');
  }
  if (answer.error === 'conflict' || answer.error === 'busy') {
    return 'The configuration is being changed. Try again.';
  }
  if (answer.error === 'ws-exists') return 'A WS API already exists. Reload this page.';
  return 'Failed: ' + answer.error + ' ' + (answer.detail || answer.ref || '');
};
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const value = (name) => form.elements.namedItem(name).value.trim();
  const body = { port: Number(value('port')) };
  if (value('host')) body.host = value('host');
  if (value('publicUrl')) body.publicUrl = value('publicUrl');
  if (value('certFile') || value('keyFile')) {
    body.tls = { certFile: value('certFile'), keyFile: value('keyFile') };
  }
  result.textContent = '';
  try {
    const response = await fetch('/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
    const answer = await response.json();
    if (response.status === 201) location.assign(answer.url);
    else result.textContent = explain(answer);
  } catch (error) {
    result.textContent = 'No answer: ' + error.message;
  }
});
</script>
</body>
</html>
`;
