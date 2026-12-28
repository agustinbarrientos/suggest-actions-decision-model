import { QUESTION } from './question.js';

// The server keeps the API key and asks the model. It serves this page too
const ENDPOINT = '/suggest';

// What each answer from the server becomes on the page
const ACTIONS = {
  create_task: { label: 'Create task', created: 'Task' },
  save_in_calendar: { label: 'Save in calendar', created: 'Calendar event' },
  set_reminder: { label: 'Set reminder', created: 'Reminder' },
};

// Everything the page shows comes from this object
// The handlers only change it, and render() draws it
let state = {
  comments: [
    {
      id: 'c1',
      author: 'Ana',
      time: '9:12 AM',
      text:
        'The annual plan shows the monthly price on phones. ' +
        'Can someone fix it before the launch?',
    },
    {
      id: 'c2',
      author: 'Kenji',
      time: '9:40 AM',
      text: "Let's meet Thursday at 3 PM.",
    },
    {
      id: 'c3',
      author: 'Sofia',
      time: '9:58 AM',
      text: 'Remind me to check the sign-up numbers a week after we ship.',
    },
    {
      id: 'c4',
      author: 'Omar',
      time: '10:05 AM',
      text: 'Thanks, looks good!',
    },
    {
      id: 'c5',
      author: 'Lena',
      time: '10:20 AM',
      text:
        "Fix the typo in the footer, and let's meet Monday at 10 " +
        'to plan the next release.',
    },
  ],
  // The text selected inside one comment, and where it ends on the page
  selection: null,
  // The action the model picked for that text. Null means Quote alone
  suggestion: null,
  // What the person made with a suggested action
  created: [],
  // The text in the reply box
  reply: '',
  // What a screen reader hears when something changes
  announcement: '',
};

const elements = {
  comments: document.querySelector('#comments'),
  bar: document.querySelector('#bar'),
  quote: document.querySelector('#quote'),
  suggested: document.querySelector('#suggested'),
  status: document.querySelector('#status'),
  reply: document.querySelector('#reply'),
  replyText: document.querySelector('#reply-text'),
  created: document.querySelector('#created'),
  createdEmpty: document.querySelector('#created-empty'),
};

function setState(changes) {
  state = { ...state, ...changes };
  render();
}

function element(tag, properties = {}, ...children) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

function commentElement(comment) {
  const body = element('p', { className: 'body' }, comment.text);
  body.dataset.comment = comment.id;

  const more = element('button', { type: 'button' }, 'Actions');
  more.className = 'more';
  more.dataset.actionsFor = comment.id;
  more.setAttribute(
    'aria-label',
    `Actions for the comment by ${comment.author}`,
  );

  const avatar = element('span', { className: 'avatar' }, comment.author[0]);
  avatar.setAttribute('aria-hidden', 'true');

  return element(
    'li',
    { className: 'comment' },
    avatar,
    element(
      'div',
      {},
      element(
        'p',
        { className: 'meta' },
        element('b', {}, comment.author),
        element('time', {}, comment.time),
        more,
      ),
      body,
    ),
  );
}

function createdElement(item) {
  const kind = element('b', {}, `${ACTIONS[item.action].created}:`);
  return element('li', {}, kind, ` ${item.text}`);
}

const finePointer = window.matchMedia('(pointer: fine)');

// The widest the bar gets, measured once with every label
// Keeping that much room means Quote never moves when a suggestion arrives
let widestBar = 0;

function measureBar() {
  elements.bar.hidden = false;
  elements.suggested.hidden = false;
  for (const { label } of Object.values(ACTIONS)) {
    elements.suggested.textContent = label;
    widestBar = Math.max(widestBar, elements.bar.offsetWidth);
  }
}

// The comments are drawn again only when the list changes,
// because new elements would lose the selection inside them
let drawnComments = null;

function render() {
  if (state.comments !== drawnComments) {
    elements.comments.replaceChildren(...state.comments.map(commentElement));
    drawnComments = state.comments;
  }

  const { selection, suggestion } = state;
  const known = Object.hasOwn(ACTIONS, suggestion ?? '');
  const action = known ? ACTIONS[suggestion] : null;

  elements.bar.hidden = selection === null;
  elements.suggested.hidden = action === null;
  elements.suggested.textContent = action?.label ?? '';

  if (selection !== null) {
    // With a mouse the bar goes over the selection, like in a text editor
    // On a phone it goes under, because the phone's own menu shows over it
    const over = selection.top - elements.bar.offsetHeight - 8;
    const fits = finePointer.matches && over >= window.scrollY;
    const width = document.documentElement.clientWidth;
    const room = width - widestBar - 8;
    const left = Math.max(8, Math.min(selection.left, room));
    elements.bar.style.top = `${fits ? over : selection.bottom + 8}px`;
    elements.bar.style.left = `${left}px`;
  }

  elements.created.replaceChildren(...state.created.map(createdElement));
  elements.createdEmpty.hidden = state.created.length > 0;
  // Writing the same text again could make a screen reader repeat it
  if (elements.status.textContent !== state.announcement) {
    elements.status.textContent = state.announcement;
  }

  if (elements.replyText.value !== state.reply) {
    elements.replyText.value = state.reply;
  }
}

function commentBody(node) {
  const parent = node?.nodeType === Node.TEXT_NODE ? node.parentElement : node;
  return parent?.closest?.('.body') ?? null;
}

// Line breaks and runs of spaces count as one space
function oneLine(text) {
  return text.replace(/\s+/g, ' ').trim();
}

// Returns the selection when it sits whole inside one comment, or null
function readSelection() {
  const selection = document.getSelection();
  const text = selection.toString().trim();
  if (selection.rangeCount === 0 || selection.isCollapsed || text === '') {
    return null;
  }

  const range = selection.getRangeAt(0).cloneRange();
  const body = commentBody(range.startContainer);
  if (body === null) {
    return null;
  }
  // A triple click can end the selection at the start of the next element
  if (!body.contains(range.endContainer)) {
    range.setEnd(body, body.childNodes.length);
  }
  // More text than the comment holds means the selection covers more than it
  if (oneLine(range.toString()) !== oneLine(text)) {
    return null;
  }

  const box = range.getBoundingClientRect();
  return {
    text,
    left: box.left + window.scrollX,
    top: box.top + window.scrollY,
    bottom: box.bottom + window.scrollY,
  };
}

// The answers the server already gave, so the same text is asked once
const answers = new Map();
let request = null;

async function askModel(text) {
  // A newer selection replaces the request for the older one
  request?.abort();

  if (answers.has(text)) {
    showSuggestion(text, answers.get(text));
    return;
  }

  request = new AbortController();
  try {
    const action = await askServerOrBrowser(text, request.signal);
    showSuggestion(text, action);
  } catch (error) {
    // Without an answer, the bar keeps Quote alone
    if (error.name !== 'AbortError') {
      console.error(error);
    }
  }
}

async function askServerOrBrowser(text, signal) {
  // The user is offline, but the browser can still answer
  if (!navigator.onLine && await hasLocalModel()) {
    return askBrowser(text, signal);
  }
  return askServer(text, signal);
}

// The browser has the API, and it already downloaded the model
async function hasLocalModel() {
  return 'DecisionModel' in window &&
    await DecisionModel.availability(LOCAL_QUESTION) === 'available';
}

// Runs suggestAction() in our server and returns the key, or null
async function askServer(text, signal) {
  const response = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
    signal,
  });
  if (!response.ok) {
    throw new Error(`The server answered ${response.status}`);
  }

  const { action } = await response.json();
  // Only these are remembered, so the server gets asked once we're back online
  answers.set(text, action);
  return action;
}

// The question we ask Gemini, in the format of Chrome's Decisions API
const LOCAL_QUESTION = {
  questions: [{
    id: 'action',
    type: 'choice',
    prompt: QUESTION.instructions,
    options: Object.entries(QUESTION.criteria).map(
      ([label, description]) => ({ label, description }),
    ),
  }],
};

// The threshold for this model, from its own tests
const LOCAL_THRESHOLD = 0.5;

let localModel;

// Chrome downloads the model once, and only after the user does something
async function downloadLocalModel() {
  if ('DecisionModel' in window) {
    localModel ??= await DecisionModel.create(LOCAL_QUESTION);
  }
}

async function askBrowser(text, signal) {
  localModel ??= await DecisionModel.create(LOCAL_QUESTION);

  const { action } = await localModel.decide(
    JSON.stringify({ selected_text: text }),
    { signal },
  );
  if (action.label === 'none') {
    return null;
  }

  // The probability of the option it picked
  const probability = action.probabilities[action.label];
  return probability >= LOCAL_THRESHOLD ? action.label : null;
}

function showSuggestion(text, action) {
  // The person may have selected something else while the model answered
  if (state.selection?.text !== text || !Object.hasOwn(ACTIONS, action ?? '')) {
    return;
  }
  setState({
    suggestion: action,
    announcement: `Suggested action: ${ACTIONS[action].label}`,
  });
}

let settleTimer = null;
let pressingBar = false;
// The Actions button that opened the bar, which gets the focus back
let opener = null;

function selectionSettled() {
  clearTimeout(settleTimer);

  // Pressing or focusing the bar is not a new selection
  if (pressingBar || elements.bar.contains(document.activeElement)) {
    return;
  }

  const selection = readSelection();
  if (selection?.text === state.selection?.text) {
    // The same text can move, for example when the window changes size
    if (selection !== null) {
      setState({ selection });
    }
    return;
  }

  setState({ selection, suggestion: null, announcement: '' });
  if (selection === null) {
    request?.abort();
  } else {
    askModel(selection.text);
  }
}

function closeBar(changes = {}) {
  document.getSelection().removeAllRanges();
  request?.abort();
  setState({ selection: null, suggestion: null, ...changes });
}

// A selection changes many times while someone drags, so wait until it stops
document.addEventListener('selectionchange', () => {
  clearTimeout(settleTimer);
  settleTimer = setTimeout(selectionSettled, 250);
});

document.addEventListener('pointerdown', (event) => {
  pressingBar = elements.bar.contains(event.target);
  // A press anywhere else starts something new, so the old bar goes away
  if (!pressingBar && state.selection !== null) {
    request?.abort();
    setState({ selection: null, suggestion: null, announcement: '' });
  }
});

document.addEventListener('pointerup', () => {
  pressingBar = false;
  // With a mouse, the selection is final when the button goes up
  setTimeout(selectionSettled);
});

document.addEventListener('pointercancel', () => {
  pressingBar = false;
});

window.addEventListener('resize', selectionSettled);

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && state.selection !== null) {
    closeBar({ announcement: '' });
    opener?.focus();
    opener = null;
  }
});

// Keeps the text selected while someone clicks a button in the bar
elements.bar.addEventListener('mousedown', (event) => event.preventDefault());

// In a toolbar, the arrow keys move between the buttons and Tab leaves it
elements.bar.addEventListener('keydown', (event) => {
  if (event.key === 'Tab') {
    // The focus goes back to the button that opened the bar,
    // and the browser moves on from there
    closeBar({ announcement: '' });
    opener?.focus();
    opener = null;
    return;
  }
  if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') {
    return;
  }
  const buttons = [...elements.bar.querySelectorAll('button:not([hidden])')];
  const step = event.key === 'ArrowRight' ? 1 : -1;
  const next = buttons.indexOf(document.activeElement) + step;
  buttons[(next + buttons.length) % buttons.length].focus();
  event.preventDefault();
});

elements.quote.addEventListener('click', () => {
  closeBar({
    reply: `${state.reply}> ${state.selection.text}\n`,
    announcement: 'Quote added to your reply',
  });
  opener = null;
  elements.replyText.focus();
});

elements.suggested.addEventListener('click', () => {
  // They use these actions, so have them ready for when they're offline
  downloadLocalModel().catch(console.warn);

  const item = { action: state.suggestion, text: state.selection.text };
  closeBar({
    created: [...state.created, item],
    announcement: `${ACTIONS[item.action].created} created`,
  });
  opener?.focus();
  opener = null;
});

// The Actions button selects the whole comment, for people who don't drag
elements.comments.addEventListener('click', (event) => {
  const button = event.target.closest('[data-actions-for]');
  if (button === null) {
    return;
  }
  const body = elements.comments.querySelector(
    `[data-comment="${button.dataset.actionsFor}"]`,
  );
  document.getSelection().selectAllChildren(body);
  selectionSettled();
  opener = button;
  elements.quote.focus();
});

elements.replyText.addEventListener('input', () => {
  setState({ reply: elements.replyText.value });
});

elements.reply.addEventListener('submit', (event) => {
  event.preventDefault();
  const text = state.reply.trim();
  if (text === '') {
    return;
  }
  const time = new Date().toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
  setState({
    comments: [
      ...state.comments,
      { id: `c${state.comments.length + 1}`, author: 'You', time, text },
    ],
    reply: '',
    announcement: 'Comment added',
  });
});

measureBar();
render();
