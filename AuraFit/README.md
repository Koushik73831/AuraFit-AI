# AuraFit: Your Best Self Starts Here.

A friendly fitness companion for realistic workouts, grocery-aware meals and progress check-ins.

## What changed
- Theme switcher cycles **Light → Dark → System** and remembers the preference.
- FastAPI backend with SQLite persistence.
- Server-side registration/login, PBKDF2 password hashing, signed expiring bearer tokens.
- Profile saved on the server; later dashboards remain locked until profile completion.
- Workout plan generated from saved days, equipment, duration, experience and goal.
- Nutrition targets calculated from saved age, sex, height, weight, activity and goal using Mifflin–St Jeor estimates.
- Progress measurements and optional compressed photos saved to SQLite.
- MediaPipe Pose Landmarker runs in the browser; landmark geometry is sent to the backend for comparison.
- Fake seeded physique scan data and fixed radar-chart measurements are no longer used.

## Run on Windows
1. Extract this folder.
2. Open this folder in VS Code (the folder containing `backend`, `frontend`, and `requirements.txt`).
3. In the VS Code terminal:

   ```powershell
   py -m venv .venv
   .venv\Scripts\Activate.ps1
   pip install -r requirements.txt
   Copy-Item .env.example .env
   ```

4. Edit `.env` and set `AURAFIT_SECRET_KEY` to a random secret of at least 32 characters. Example generator:

   ```powershell
   py -c "import secrets; print(secrets.token_urlsafe(48))"
   ```

   Put the generated value after `AURAFIT_SECRET_KEY=` in `.env`.

5. Start the API and website:

   ```powershell
   uvicorn backend.main:app --reload
   ```

7. Open **http://127.0.0.1:8000**. Do not double-click `frontend/index.html`; the browser must use the FastAPI server so API requests work.

## Dataset setup (optional)
The COCO loader is separate from normal application startup:
```powershell
pip install -r requirements-dataset.txt
python backend/load_coco_subset.py
```
FiftyOne may download a large dataset on first run. The supplied COCO subset has person/car detection and segmentation labels. It is useful for testing person detection/segmentation workflows, but it has **no ground-truth labels for muscle size, body fat, physique quality, or fitness progress**. Do not train a physique estimator on these labels.

## MediaPipe pose limits
The frontend loads MediaPipe Tasks Vision and the Lite pose model from public CDNs when the user runs physique analysis. It compares normalized pose landmark ratios between two images. It cannot reliably infer body-fat percentage, muscle mass, or actual hypertrophy. For a fair comparison use front-facing full-body images with similar pose, camera distance, clothing, and lighting.

## API key safety
The key pasted in the chat has not been added to this project. Its provider/endpoint/model was not specified, so it cannot be safely integrated. Revoke/rotate it. Store a new key in the backend `.env` only after identifying the provider and configuring a server-side integration. Never put it in `index.html` or `api-client.js`.

## Important prototype limitations
- This is a local development backend. Before deployment use HTTPS, a managed secret store, rate limiting, email verification, password reset, secure cookie/session strategy, backups, and production database migrations.
- The token is stored in localStorage for this prototype. For production, prefer secure HttpOnly cookies and CSRF protection.
- Nutrition and workout output is a rules-based personalization engine, not a medical prescription or a generative AI model.
- The API key was intentionally not hardcoded.


## Interactive frontend upgrade
The original AuraFit layout and feature flows are preserved. The frontend is now separated into:
- `frontend/index.html` — page structure and script/style references
- `frontend/styles.css` — original stylesheet extracted without redesigning the core
- `frontend/enhancements.css` — additive responsive styling for the companion widget
- `frontend/app.js` — original frontend application logic
- `frontend/api-client.js` — backend API/authentication integration
- `frontend/react-widgets.js` — a lightweight React 18 component for daily intention and hydration check-ins

The React companion is intentionally an isolated React island, so it does not replace AuraFit's existing UI or application state. Its daily intention and water count are stored locally in the browser and reset automatically on a new date.

## Free services and API keys
No paid API key is required to run the included application. FastAPI, SQLite, React, and MediaPipe are used without a paid subscription. React and MediaPipe assets are loaded from public CDNs, so an internet connection is needed for those browser features. Do not add secret keys to frontend files. Set only `AURAFIT_SECRET_KEY` in `.env`; generate it locally with the command above. The application does not fabricate an external AI API key.


## Friendly redesign
- The sign-in and sign-up screen now uses a dark, photo-led layout inspired by the supplied reference, with a clear two-tab form and responsive mobile layout.
- The advanced photo comparison and adaptive-feedback sections were removed from the main experience to reduce clutter.
- Profile and progress labels use everyday language. The existing profile, workout, food-plan and progress flows remain connected to the Python API.
- The backend and database schema are retained. No paid API key is needed; set `AURAFIT_SECRET_KEY` in `.env` as described above.
- The sign-in panel uses a free Unsplash-hosted fitness centre image. An internet connection is needed to load that image.


## Friendly movement language
The movement plan uses everyday descriptions instead of specialist exercise terms. Each suggestion includes a plain-language body-position reminder. These reminders are general guidance only; the app does not watch a person live or certify that a movement is being done correctly. Stop if you feel pain and seek qualified advice for injuries or health concerns.


## Friendly AuraFit chatbot and running loading screen

- A floating **Ask AuraFit** chat helper is available on every page. It answers questions about navigating the website and offers beginner-friendly, everyday movement and food guidance.
- The chatbot uses the Python `POST /api/chat` endpoint. If a Google Gemini key is configured, replies are generated by Gemini; otherwise, built-in helpful replies work without a key.
- To enable AI replies, add `GEMINI_API_KEY` to the root `.env` file. The optional model setting defaults to `gemini-2.5-flash`. Keep the key on the backend only; never add it to frontend JavaScript.
- On page load, a small animated runner appears while the website starts. The animation respects the browser's reduced-motion setting and has a timeout so it cannot cover the page indefinitely.
- Chat history is kept in the current browser page session only; it is not stored in the database.
- The chatbot gives general information, not medical advice. It must not be used to diagnose pain, injuries or health conditions. Stop activity if it hurts and ask a qualified healthcare professional about health concerns.

### Chatbot API
`POST /api/chat`
```json
{
  "message": "How do I get started?",
  "history": [
    {"role": "user", "text": "I am new to this"},
    {"role": "assistant", "text": "That's completely okay..."}
  ]
}
```


## Fixes: MediaPipe and CSV export

- Pose analysis now tries jsDelivr, esm.sh and unpkg instead of depending on jsDelivr alone.
- If GPU initialization fails, MediaPipe retries using the CPU delegate.
- The pose library still needs an internet connection to load its module, WASM files and model. If your college/office network blocks all three CDNs or Google model hosting, allow those domains or use a network that permits them.
- Sign in and open **My progress**. Select **Export data CSV** to download `aurafit_my_data.csv`.
- The CSV contains the signed-in user's account details, saved profile and progress measurements. It intentionally excludes password hashes, session tokens and uploaded photo binaries.
- The database is SQLite at `data/aurafit.sqlite3`. The CSV export is generated from the live database each time you click the button.


## New personalisation features
- **Grocery list:** enter food items manually with quantity, unit and week/month stock period. The backend stores each user's pantry in SQLite.
- **Ingredient-matched meals:** `/api/diet-plan` suggests meal ideas only when entered pantry items overlap the recipe ingredients. It does not infer exact calories or portions from grocery names.
- **Diet recovery:** `/api/diet-recovery` responds to a missed meal, eating out, extra snack or low energy with a balanced next-meal suggestion and optional light movement. It explicitly does not prescribe exercise to compensate for food.
- **Muscle focus planner:** drag or tap muscle groups into Prioritise and Maintain zones. `/api/muscle-focus` stores the selection and the workout endpoint modestly adjusts sets for matching exercises.
- **Photo comparison and posture cues:** MediaPipe landmarks are used to calculate a few normalized 2-D body proportions and image-plane alignment cues (shoulder-line tilt, hip-line tilt and upper-body lean). These are not medical posture diagnoses and cannot estimate muscle mass, body-fat percentage or future growth.
- Main page title: **AuraFit: Your Best Self Starts Here.**

## New API endpoints
- `GET /api/pantry`
- `PUT /api/pantry`
- `GET /api/diet-plan`
- `POST /api/diet-recovery`
- `GET /api/muscle-focus`
- `PUT /api/muscle-focus`

All pantry and muscle-focus endpoints require a signed-in user; writes also require profile completion.

## Guided workouts

Save your details, open Daily movement and select Start workout. Mark each set complete to start its rest countdown. You can skip a rest, undo a set or close the session and resume on the same browser. The timer continues while closed. A changed exercise list can replace saved session progress. Expand Customize my plan for photo analysis and muscle preferences.

Guided sets and daily habits use browser storage by account. They do not sync across devices. Keep your existing data folder and .env when updating an existing installation. Back up both before upgrading. Neither is bundled in this distribution.

The sign-in photo is a local copy of the original Unsplash asset https://images.unsplash.com/photo-1581009146145-b5ef050c2e1e

## Dashboard edition

After saving a profile, use Overview to choose a training day, launch or resume that workout, log water, set a daily focus or open the meal plan. Set progress reflects the selected workout. Daily nutrition shows estimated targets, not food consumed. The navigation moves to the bottom on small screens. The theme control cycles through light, dark and system settings. Motion follows the operating system's reduced motion preference.

The bundled Manrope typeface is distributed under the SIL Open Font License in frontend/vendor/OFL.txt.
