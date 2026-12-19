# Opas Uhr (grandpa's meal clock)

Plain HTML/CSS/ES5 page for iOS 12 Safari (iPad Air 1). No build step: upload the folder as it is.

## Files
- `settings.json` — the ONLY file Marvin edits: meals, outings (`plans`), appointments, bedtime.
- `index.html`, `style.css`, `clock.js` — the page. `sw.js` keeps it working offline.
- `version.txt` — bump this AND `APP_VERSION` in clock.js after changing code; the iPad then reloads by itself.
- `fonts/` — Atkinson Hyperlegible (SIL Open Font License), bundled so it works offline.

## Editing settings.json
- Times `"HH:MM"` (24h), dates `"YYYY-MM-DD"`. Keep the quotes and commas.
- Outing: `{ "date": "2026-12-20", "meal": "lunch", "text": "Heute im Gasthaus:" }` (meal = breakfast/lunch/coffee/dinner).
- Appointment: `{ "date": "2027-01-19", "name": "Opas Geburtstag" }`. Past ones are ignored, so they can stay.
- The iPad checks for changes every 10 minutes. If the file has a typo, the iPad ignores it and keeps the last good version.

## Testing a time of day
Add `?at=11:35` (and optionally `&day=2026-12-24`) to the address.

## Grandma's button
Round checkmark bottom right. Holding it 3 s marks the meal on screen as done for today; the screen jumps to the next meal. Resets at midnight.

## Tiny dot bottom left
Shows only when the iPad hasn't fetched settings for over a day (no internet).
