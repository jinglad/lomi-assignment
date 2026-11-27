// Drives an installed Chrome over the DevTools protocol with Node's own WebSocket: no packages.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const DEFAULT_CHROME = {
  darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  win32: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
};
export const CHROME = process.env.CHROME_PATH ?? DEFAULT_CHROME[process.platform] ?? '/usr/bin/google-chrome';

export async function openChrome(profile) {
  const chrome = spawn(
    CHROME,
    ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0',
      `--user-data-dir=${profile}`, '--window-size=1100,900', 'about:blank'],
    { stdio: 'ignore' },
  );
  // Port 0 means "any free port"; Chrome writes the one it took into its profile.
  let target;
  for (let i = 0; i < 100 && !target; i++) {
    await sleep(200);
    try {
      const [port] = readFileSync(`${profile}/DevToolsActivePort`, 'utf8').split('\n');
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = targets.find((each) => each.type === 'page');
    } catch {
      // still starting
    }
  }
  if (!target) throw new Error('Chrome did not start');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }));

  let id = 0;
  const waiting = new Map();
  /** `accept` is the answer given to the next confirm dialogs; their text collects in `dialogs`. */
  const page = { apiRequests: [], errors: [], dialogs: [], accept: true };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      waiting.set(++id, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
      ws.send(JSON.stringify({ id, method, params }));
    });
  ws.addEventListener('message', ({ data }) => {
    const { id: reply, method, params, ...rest } = JSON.parse(data);
    if (reply) return waiting.get(reply)?.(rest);
    if (method === 'Network.requestWillBeSent' && params.request.url.includes('/api/')) {
      page.apiRequests.push(`${params.request.method} ${params.request.url.split('/api')[1]}`);
    }
    if (method === 'Page.javascriptDialogOpening') {
      page.dialogs.push(params.message);
      send('Page.handleJavaScriptDialog', { accept: page.accept });
    }
    if (method === 'Runtime.exceptionThrown') page.errors.push(params.exceptionDetails.text);
    if (method === 'Runtime.consoleAPICalled' && params.type === 'error') {
      page.errors.push(params.args.map((arg) => arg.value ?? arg.description).join(' '));
    }
  });
  for (const domain of ['Runtime', 'Network', 'Page', 'DOM']) await send(`${domain}.enable`);

  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (exceptionDetails) throw new Error(`${exceptionDetails.text}: ${expression.slice(0, 120)}`);
    return result.value;
  };

  return Object.assign(page, {
    evaluate,
    goto: (url) => send('Page.navigate', { url }),
    waitFor: async (expression, seconds = 40) => {
      for (let i = 0; i < seconds * 5; i++) {
        if (await evaluate(expression).catch(() => false)) return true;
        await sleep(200);
      }
      return false;
    },
    setFile: async (selector, path) => {
      const { root } = await send('DOM.getDocument');
      const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector });
      await send('DOM.setFileInputFiles', { files: [path], nodeId });
    },
    close: () =>
      new Promise((resolve) => {
        chrome.once('exit', resolve);
        ws.close();
        chrome.kill();
      }),
  });
}
