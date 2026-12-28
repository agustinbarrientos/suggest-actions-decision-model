// The question and its options. The server and the page share this file
// The model reads each option's key and its description
export const QUESTION = {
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
