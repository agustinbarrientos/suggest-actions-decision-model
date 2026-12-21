// The demo's server. It serves the page, keeps the Gemini API key and asks
// the decision model which action fits the text a person selected.
//
// Run it with: npm start

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { GoogleGenAI } from '@google/genai';

// The key lives in the .env file. It can also come from the environment.
try {
  process.loadEnvFile();
} catch {
  // There is no .env file.
}
if (!process.env.GEMINI_API_KEY) {
  console.error('There is no API key. Copy .env.example to .env and paste your key in it.');
  process.exit(1);
}

// The client reads the key from the GEMINI_API_KEY environment variable.
const ai = new GoogleGenAI({ apiVersion: 'v1beta' });

const MODEL = 'gemini-decision-2';

// A wrong suggestion costs a glance at an extra button.
// A missed one costs nothing.
// That makes half enough here. Check it again with your own selections.
const THRESHOLD = 0.5;

// The API bills by the length of the input.
// A long selection rarely needs one action anyway.
const MAX_LENGTH = 500;

// The model reads each option's key and its description.
// It never sees the question's own key, which is "action" below.
const QUESTION = {
  type: 'choice',
  instructions:
    'A person selected `selected_text` in a comment of a task tracker. ' +
    'Which one action should the app suggest for it?',
  criteria: {
    create_task:
      'Work that someone has to do: a bug to fix, a request, or an assignment.',
    save_in_calendar: 'A meeting, a call, or an event with a day or a time.',
    set_reminder: 'Something to remember or check again later.',
    none: 'No action fits: thanks, small talk, news, or more than one request.',
  },
};

/**
 * Asks the model which action fits a selection.
 *
 * @param {string} text The text the person selected.
 * @return {Promise<string|null>} The action to suggest, or null for none.
 */
async function suggestAction(text) {
  const result = await ai.decisions.create({
    model: MODEL,
    // The instructions name this field.
    input: JSON.stringify({ selected_text: text }),
    questions: { action: QUESTION },
  });

  const answer = result.answers?.action;
  if (answer?.type !== 'choice' || answer.choice === 'none') {
    return null;
  }
  // For a choice, the confidence is the probability of the option it picked.
  return answer.confidence >= THRESHOLD ? answer.choice : null;
}

const port = Number(process.env.PORT ?? 8080);

// The origins of the pages that may call this server. Its own page is the only one.
const ALLOWED_ORIGINS = [`http://localhost:${port}`, `http://127.0.0.1:${port}`];

// Each address gets this many requests per minute.
const REQUESTS_PER_MINUTE = 30;
const recentRequests = new Map();

function isRateLimited(address) {
  const now = Date.now();
  const recent = (recentRequests.get(address) ?? []).filter(
    (time) => now - time < 60_000,
  );
  recent.push(now);
  recentRequests.set(address, recent);
  return recent.length > REQUESTS_PER_MINUTE;
}

// Forgets the addresses that have been quiet for a minute.
setInterval(() => {
  const now = Date.now();
  for (const [address, times] of recentRequests) {
    if (now - times.at(-1) >= 60_000) {
      recentRequests.delete(address);
    }
  }
}, 60_000).unref();

// The files of the page, by the path the browser asks for.
const PAGE_FOLDER = new URL('../page/', import.meta.url);
const PAGE_FILES = {
  '/': { name: 'index.html', type: 'text/html; charset=utf-8' },
  '/styles.css': { name: 'styles.css', type: 'text/css; charset=utf-8' },
  '/app.js': { name: 'app.js', type: 'text/javascript; charset=utf-8' },
};

async function sendPageFile(response, file) {
  const content = await readFile(new URL(file.name, PAGE_FOLDER));
  response.writeHead(200, { 'Content-Type': file.type });
  response.end(content);
}

async function readJson(request) {
  let body = '';
  try {
    for await (const chunk of request) {
      body += chunk;
      if (body.length > 4 * MAX_LENGTH) {
        return null;
      }
    }
    return JSON.parse(body);
  } catch {
    // The body was not JSON, or the browser went away before it arrived.
    return null;
  }
}

function send(response, status, data) {
  // A new selection cancels the request for the old one.
  // Nobody is listening for this answer then.
  if (response.destroyed) {
    return;
  }
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(data));
}

async function handle(request, response) {
  const { origin } = request.headers;
  const { pathname } = new URL(request.url, 'http://localhost');

  const file = PAGE_FILES[pathname];
  if (file && request.method === 'GET') {
    return sendPageFile(response, file);
  }
  if (pathname !== '/suggest') {
    return send(response, 404, { error: 'Not found' });
  }
  if (request.method !== 'POST') {
    return send(response, 405, { error: 'Use POST' });
  }
  // A page on another site must not spend your calls to the model.
  if (origin !== undefined && !ALLOWED_ORIGINS.includes(origin)) {
    return send(response, 403, { error: 'This page is not allowed' });
  }
  if (isRateLimited(request.socket.remoteAddress)) {
    return send(response, 429, { error: 'Too many requests' });
  }

  const body = await readJson(request);
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  if (text === '' || text.length > MAX_LENGTH) {
    return send(response, 400, { error: `Send 1 to ${MAX_LENGTH} characters` });
  }

  try {
    send(response, 200, { action: await suggestAction(text) });
  } catch (error) {
    // The page keeps Quote alone when the model can't answer.
    console.error(error);
    send(response, 502, { error: 'The model did not answer' });
  }
}

const server = createServer((request, response) => {
  // One request that breaks must not stop the server for everyone else.
  handle(request, response).catch((error) => {
    console.error(error);
    response.destroy();
  });
});

server.listen(port, () => {
  console.log(`The demo is on http://localhost:${port}`);
});
