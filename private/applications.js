const RAW = 'https://raw.githubusercontent.com/jonathanzhuxh/';
const CAREER = RAW + 'jonathanzhuxh.github.io/main/_career-studio/';
const NEWSPAPER = RAW + 'App_Newspaper/main/';
const HISTORY = RAW + 'App_Private_History/main/';
const EDITIONS = new Map([
  ['newspaper', 'index.html'],
  ['newspaper-morning', 'morning.html'],
  ['newspaper-evening', 'evening.html'],
]);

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

async function newspaper(route, signal) {
  const text = await read(NEWSPAPER + EDITIONS.get(route), signal);
  const doc = parse(text, "default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src data:; form-action 'none'; base-uri 'none'");
  for (const anchor of doc.querySelectorAll('a[href]')) {
    const href = anchor.getAttribute('href');
    if (href.startsWith('#')) continue;
    try {
      const url = new URL(href);
      if (!['https:', 'http:'].includes(url.protocol)) throw new Error('Unsupported link');
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
    } catch {
      anchor.removeAttribute('href');
    }
  }
  for (const control of doc.querySelectorAll('.edition-bar, .edition-tab, .edition-brand')) control.remove();
  return { frame: createFrame(doc, 'Newspaper', 'allow-popups allow-popups-to-escape-sandbox'), urls: [] };
}

function careerAsset(path) {
  const url = new URL(path, CAREER);
  if (!url.href.startsWith(CAREER) || url.search || url.hash) throw new Error('Unsupported Career Studio asset');
  return url.href;
}

async function career(signal) {
  const source = await read(CAREER + 'index.html', signal);
  const original = new DOMParser().parseFromString(source, 'text/html');
  const scriptUrls = Array.from(original.querySelectorAll('script[src]'), script => careerAsset(script.getAttribute('src')));
  const doc = parse(source, "default-src 'none'; script-src blob:; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src data: blob:; form-action 'none'; base-uri 'none'");
  const styleLinks = Array.from(doc.querySelectorAll('link[rel="stylesheet"]'))
    .filter(link => !link.getAttribute('href').startsWith('https://fonts.googleapis.com/'));
  const [sheets, scripts] = await Promise.all([
    Promise.all(styleLinks.map(link => read(careerAsset(link.getAttribute('href')), signal))),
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

  const embeddedHeader = doc.body.querySelector(':scope > header');
  if (embeddedHeader) {
    embeddedHeader.hidden = true;
    embeddedHeader.style.setProperty('display', 'none', 'important');
  }
  const frame = createFrame(doc, 'Career Studio', 'allow-same-origin allow-scripts allow-downloads allow-modals allow-popups allow-popups-to-escape-sandbox');
  frame.allow = 'clipboard-write';
  return { frame, urls };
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
  if (route === 'career') return career(signal);
  if (route === 'history') return privateHistory(signal);
  if (EDITIONS.has(route)) return newspaper(route, signal);
  throw new Error('Unknown application');
}
