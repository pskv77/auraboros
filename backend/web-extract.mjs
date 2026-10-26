import { parentPort, workerData } from 'node:worker_threads';
import { Readability } from '@mozilla/readability';
import { JSDOM } from 'jsdom';

// Parsing runs off the protocol thread so the deadline and cancellation remain effective.
const dom = new JSDOM(workerData.body, { url: workerData.url });
try {
  // No runScripts or resources: scripts and subresource fetching are disabled.
  const article = new Readability(dom.window.document, { maxElemsToParse: 30000 }).parse();
  if (!article?.textContent?.trim()) throw new Error('No readable article');
  parentPort?.postMessage(
    {
      url: workerData.url,
      title: article.title || new URL(workerData.url).hostname,
      text: article.textContent,
    },
    [],
  );
} finally {
  dom.window.close();
}
