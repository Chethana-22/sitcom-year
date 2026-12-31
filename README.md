# My sitcom year

A win calendar for any year and four habit trackers, themed on five sitcoms. Plain HTML, CSS and JavaScript with no build step.

- `index.html`, `style.css`: the page
- `data.js`: wording, colours and page order for each tracker and month
- `app.js`: the pages, scores, streaks and printing
- `store.js`: saves entries in the browser, makes backups, and syncs with the online database after logging in
- `config.js`: which Firebase project to use
- `firestore.rules`: who may read what; paste into Firestore > Rules in the Firebase console

No entries are stored in this repository. They stay in the visitor's browser and, after logging in, in a Firebase database where each login can only reach its own entries.

A personal, non-commercial project. Show names and photographs belong to their owners.

When you change a CSS or JavaScript file, raise the `?v=` number in `index.html` so browsers load the new one.
