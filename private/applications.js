const RAW = 'https://raw.githubusercontent.com/jonathanzhuxh/';
const HISTORY = RAW + 'App_Private_History/main/';
async function read(url, signal) {
  const response = await fetch(url, { credentials: 'omit', cache: 'no-store', signal });
  if (!response.ok) throw new Error('GitHub source unavailable');
  return response.text();
}

function parse(source, policy) {
  const doc = new DOMParser().parseFromString(source, 'text/html');
  for (const node of doc.querySelectorAll('script, base, meta[http-equiv], iframe, object, embed, link[rel="preconnect"]')) {
    node.remove();
  }
  const csp = doc.createElement('meta');
  csp.httpEquiv = 'Content-Security-Policy';
  csp.content = policy;
  doc.head.prepend(csp);
  return doc;
}

function createFrame(doc, title, sandbox) {
  const frame = document.createElement('iframe');
  frame.title = title;
  frame.referrerPolicy = 'no-referrer';
  frame.setAttribute('sandbox', sandbox);
  frame.srcdoc = '<!doctype html>\n' + doc.documentElement.outerHTML;
  return frame;
}

function historyAsset(path) {
  const url = new URL(path, HISTORY);
  if (!url.href.startsWith(HISTORY) || url.search || url.hash) throw new Error('Unsupported Private History asset');
  return url.href;
}

async function privateHistory(signal) {
  const source = await read(HISTORY + 'index.html', signal);
  const original = new DOMParser().parseFromString(source, 'text/html');
  const scriptUrls = Array.from(original.querySelectorAll('script[src]'), script => historyAsset(script.getAttribute('src')));
  const doc = parse(source, "default-src 'none'; script-src blob:; style-src 'unsafe-inline'; img-src data: blob:; form-action 'none'; base-uri 'none'");
  const styleLinks = Array.from(doc.querySelectorAll('link[rel="stylesheet"]'));
  const [sheets, scripts] = await Promise.all([
    Promise.all(styleLinks.map(link => read(historyAsset(link.getAttribute('href')), signal))),
    Promise.all(scriptUrls.map(url => read(url, signal))),
  ]);
  for (const [index, link] of styleLinks.entries()) {
    const style = doc.createElement('style');
    style.textContent = sheets[index];
    link.replaceWith(style);
  }

  const urls = scripts.map((script) => URL.createObjectURL(new Blob([script], { type: 'text/javascript' })));
  for (const url of urls) {
    const script = doc.createElement('script');
    script.src = url;
    script.defer = true;
    doc.head.append(script);
  }

  const frame = createFrame(doc, 'Private History', 'allow-same-origin allow-scripts allow-forms');
  return { frame, urls };
}

export async function loadApplication(route, signal) {
  if (route === 'history') return privateHistory(signal);
  throw new Error('Unknown application');
}
