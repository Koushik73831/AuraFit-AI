# AuraFit – Your Best Self Starts Here

**AuraFit** is a web-based personal fitness and wellness platform designed to help users build healthier lifestyles through personalized workout plans, nutrition guidance, progress tracking, and an interactive fitness chatbot.

The application provides a simple and beginner-friendly experience, helping users stay consistent with their fitness goals.

## Features

### User Authentication
- User registration and login.
- Secure password hashing using PBKDF2-HMAC-SHA256.
- Token-based authentication.
- Personalized user profiles.

### Personalized Workout Plans
- Workout recommendations based on fitness goals.
- Customization based on experience level.
- Equipment-based workout suggestions.
- Flexible weekly workout schedules.
- Adjustable workout session duration.
- Guided workouts with set tracking and rest timers.

### Nutrition & Diet Planning
- Daily calorie and macronutrient estimates.
- Personalized nutrition targets.
- Food suggestions based on available grocery items.
- Grocery and pantry management.
- Meal recovery suggestions for everyday situations.

### Fitness Progress Tracking
- Record and monitor body measurements.
- Save progress photos.
- Compare progress over time.
- Export personal fitness data into CSV format.

### AI Fitness Chatbot
- Interactive **Ask AuraFit** chatbot.
- Answers fitness-related questions.
- Provides beginner-friendly workout and nutrition guidance.
- Supports optional Google Gemini integration.
- Includes built-in responses when an AI API key is not configured.

### Pose Analysis
- Uses MediaPipe Pose Landmarker.
- Detects body landmarks from uploaded images.
- Compares normalized body proportions between images.
- Provides basic image-based alignment cues.

### User-Friendly Dashboard
- Modern and responsive interface.
- Light, dark and system themes.
- Daily water tracking.
- Daily fitness intentions.
- Beginner-friendly movement instructions.
- Mobile-friendly navigation.

## Technologies Used

| Component | Technology |
|---|---|
| Frontend | HTML, CSS, JavaScript |
| UI Components | React |
| Backend | Python, FastAPI |
| Database | SQLite |
| Authentication | PBKDF2-HMAC-SHA256 |
| Pose Analysis | MediaPipe |
| AI Chatbot | Google Gemini (Optional) |
| API Communication | REST API |

## Project Structure

```text
AuraFit/
│
├── backend/
│   ├── main.py
│   └── load_coco_subset.py
│
├── frontend/
│   ├── index.html
│   ├── app.js
│   ├── api-client.js
│   ├── features.js
│   ├── pose-analysis.js
│   ├── react-widgets.js
│   ├── styles.css
│   ├── enhancements.css
│   ├── chatbot.js
│   ├── chatbot.css
│   └── vendor/
│
├── download_pose_model.py
├── requirements.txt
├── requirements-dataset.txt
├── .env.example
├── .gitignore
└── README.md
```

## Installation and Setup

Follow these steps to run AuraFit on your local machine.

### 1. Clone the Repository

```bash
git clone https://github.com/YOUR-USERNAME/AuraFit-AI.git
```

### 2. Navigate to the Project Directory

```bash
cd AuraFit
```

### 3. Create a Virtual Environment

```bash
python -m venv .venv
```

Activate the environment:

**Windows:**
```bash
.venv\Scripts\activate
```

**Linux / macOS:**
```bash
source .venv/bin/activate
```

### 4. Install Dependencies

```bash
pip install -r requirements.txt
```

### 5. Configure Environment Variables

Create a `.env` file in the project root directory.

Add the following configuration:

```env
AURAFIT_SECRET_KEY=your_secure_random_secret_key
GEMINI_API_KEY=AQ.Ab8RN6LAfJEGeflHz2m6enra4sqLj4zqL7Ljp9ZzRT-tBO5yTg
GEMINI_MODEL=gemini-2.5-flash
```

Generate a secure secret key using:

```bash
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

The Gemini API key is optional. Without it, the chatbot uses built-in responses.

**Important:** Never upload your `.env` file or private API keys to GitHub.

### 6. Start the Application

Run the following command:

```bash
uvicorn backend.main:app --reload
```

### 7. Open in Browser

Visit:

```text
http://127.0.0.1:8000
```

AuraFit is now running locally!

## Database

AuraFit uses SQLite for persistent data storage.

The database stores:
- User account information.
- User profiles.
- Fitness progress measurements.
- Grocery and pantry information.
- Muscle focus preferences.

Database location:

```text
data/aurafit.sqlite3
```

Users can export their personal information and progress measurements as a CSV file through the dashboard.

## API Endpoints

The backend provides REST API endpoints for application functionality.

Some important endpoints include:

| Endpoint | Description |
|---|---|
| `/api/chat` | Fitness chatbot |
| `/api/diet-plan` | Personalized meal suggestions |
| `/api/diet-recovery` | Meal recovery guidance |
| `/api/pantry` | Grocery management |
| `/api/muscle-focus` | Muscle focus preferences |

The application also provides authentication, profile, workout, nutrition and progress endpoints.

## Limitations

- Workout and nutrition recommendations are rule-based estimates, not medical prescriptions.
- Pose analysis cannot reliably determine body-fat percentage, muscle mass or actual muscle growth.
- Pose comparison accuracy depends on image quality, camera distance, lighting and body positioning.
- Internet access is required for certain externally hosted resources and optional AI functionality.
- The current application is a development prototype and requires additional security improvements before production deployment.

## Future Enhancements

- Advanced AI-powered workout recommendations.
- More accurate pose comparison and movement feedback.
- Integration with wearable fitness devices.
- Advanced fitness analytics and visual progress reports.
- Additional nutrition and meal-planning features.
- Cloud-based user data synchronization.

## Project Objective

The main objective of AuraFit is to make fitness management easier and more accessible by combining personalized workout planning, nutrition guidance, progress monitoring and AI-assisted interaction into a single platform.

## Project Information

**Project Name:** AuraFit – Your Best Self Starts Here

**Project Type:** College Mini Project

**Domain:** Web Development, Fitness & Wellness, Artificial Intelligence

**Developed Using:** HTML, CSS, JavaScript, React and Python FastAPI

---

If you find AuraFit interesting, consider giving this repository a star!

**AuraFit – Build Healthy Habits. Track Your Progress. Become Your Best Self.**
