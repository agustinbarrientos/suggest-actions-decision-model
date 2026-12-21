# Suggest actions for selected text with a decision model

A task tracker that suggests one action for the text you select in a comment.
A decision model picks the action from the ones the app offers: Create task, Save in calendar or Set reminder.

The model is Gemini Decision 2, called through the Gemini Decisions API from a small server that keeps the API key.

## Run it

You need Node.js 22 or later and a free API key from [Google AI Studio](https://aistudio.google.com/apikey).

Copy `.env.example` to `.env` and paste your key after `GEMINI_API_KEY=`.

```bash
npm install
```

```bash
npm start
```

Then open http://localhost:8080 and select text in a comment.

## What is here

- `page/` has the page: `index.html`, `styles.css` and `app.js`.
- `server/server.js` is the server. It serves the page and has one endpoint, `POST /suggest`.

The server accepts at most 500 characters, only answers its own page and allows 30 requests a minute from one address.
To use another port, start it with `PORT=3000 npm start`.
