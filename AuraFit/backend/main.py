"""
AuraFit API — FastAPI + SQLite.
Run from project root:
  python -m venv .venv
  .venv\\Scripts\\activate       (Windows)
  pip install -r requirements.txt
  copy .env.example .env        (then set a long random SECRET_KEY)
  uvicorn backend.main:app --reload
Open http://127.0.0.1:8000
"""
from __future__ import annotations

import base64
import hashlib
import csv
import io
import hmac
import json
import os
import re
import secrets
import sqlite3
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, Depends, HTTPException, UploadFile, File, Form
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
import mimetypes
mimetypes.add_type('application/wasm', '.wasm')
mimetypes.add_type('text/javascript', '.mjs')
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, EmailStr, Field, ConfigDict
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
FRONTEND = ROOT / "frontend"
load_dotenv(ROOT / ".env")
DATA_DIR = ROOT / "data"
DATA_DIR.mkdir(exist_ok=True)
DB_PATH = DATA_DIR / "aurafit.sqlite3"
SECRET_KEY = os.getenv("AURAFIT_SECRET_KEY") or secrets.token_urlsafe(48)
if len(SECRET_KEY) < 32:
    raise RuntimeError("AURAFIT_SECRET_KEY must contain at least 32 characters.")
TOKEN_TTL = 60 * 60 * 24 * 7
bearer = HTTPBearer(auto_error=False)

app = FastAPI(title="AuraFit API", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:8000", "http://localhost:8000",
                   "http://127.0.0.1:5500", "http://localhost:5500"],
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)

def db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    return conn

def init_db():
    with db() as c:
        c.executescript("""
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
          full_name TEXT NOT NULL, password_hash TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS profiles (
          user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          profile_json TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS progress_logs (
          id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          weight_kg REAL, waist_cm REAL, chest_cm REAL, arm_cm REAL,
          adherence TEXT, photo BLOB, photo_mime TEXT, logged_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_progress_user_date
          ON progress_logs(user_id, logged_at);
        CREATE TABLE IF NOT EXISTS pantry_items (
          id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          item_name TEXT NOT NULL, quantity REAL NOT NULL, unit TEXT NOT NULL,
          period TEXT NOT NULL DEFAULT 'week', category TEXT NOT NULL DEFAULT 'other',
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_pantry_user ON pantry_items(user_id);
        CREATE TABLE IF NOT EXISTS muscle_focus (
          user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          priorities_json TEXT NOT NULL, maintain_json TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        """)

@app.on_event("startup")
def startup():
    init_db()

def utc_now():
    return datetime.now(timezone.utc).isoformat()

def password_hash(password: str, salt: Optional[bytes] = None) -> str:
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 310_000)
    return base64.urlsafe_b64encode(salt + digest).decode()

def verify_password(password: str, stored: str) -> bool:
    try:
        raw = base64.urlsafe_b64decode(stored.encode())
        salt, expected = raw[:16], raw[16:]
        actual = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 310_000)
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False

def create_token(user_id: str) -> str:
    payload = json.dumps({"sub": user_id, "exp": int(time.time()) + TOKEN_TTL},
                         separators=(",", ":")).encode()
    body = base64.urlsafe_b64encode(payload).decode().rstrip("=")
    sig = hmac.new(SECRET_KEY.encode(), body.encode(), hashlib.sha256).digest()
    return body + "." + base64.urlsafe_b64encode(sig).decode().rstrip("=")

def current_user(credentials: HTTPAuthorizationCredentials = Depends(bearer)):
    if not credentials:
        raise HTTPException(401, "Sign in required")
    try:
        body, signature = credentials.credentials.split(".", 1)
        expected = hmac.new(SECRET_KEY.encode(), body.encode(), hashlib.sha256).digest()
        supplied = base64.urlsafe_b64decode(signature + "=" * (-len(signature) % 4))
        if not hmac.compare_digest(expected, supplied):
            raise ValueError("bad signature")
        payload = json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))
        if payload["exp"] < time.time():
            raise ValueError("expired")
        with db() as c:
            row = c.execute("SELECT id,email,full_name,created_at FROM users WHERE id=?",
                            (payload["sub"],)).fetchone()
        if not row:
            raise ValueError("user missing")
        return dict(row)
    except Exception:
        raise HTTPException(401, "Invalid or expired session. Please sign in again.")

class RegisterIn(BaseModel):
    full_name: str = Field(min_length=2, max_length=80)
    email: EmailStr
    password: str = Field(min_length=10, max_length=128)

class LoginIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)

class ProfileIn(BaseModel):
    age: int = Field(ge=16, le=100)
    sex: str
    height: float = Field(gt=100, lt=250)
    weight: float = Field(gt=25, lt=350)
    experience: str
    goal: str
    duration: int
    days: int
    equipment: str
    diet: str

    model_config = ConfigDict(extra="forbid")

def public_user(row):
    return {"id": row["id"], "email": row["email"], "full_name": row["full_name"],
            "is_active": True}

app.mount("/vendor", StaticFiles(directory=FRONTEND / "vendor"), name="vendor")

@app.get("/")
def home():
    return FileResponse(FRONTEND / "index.html")


@app.get("/chatbot.css")
def chatbot_css():
    return FileResponse(FRONTEND / "chatbot.css", media_type="text/css")

@app.get("/chatbot.js")
def chatbot_js():
    return FileResponse(FRONTEND / "chatbot.js", media_type="application/javascript")

@app.get("/api-client.js")
def api_client():
    return FileResponse(FRONTEND / "api-client.js", media_type="application/javascript")

@app.get("/styles.css")
def styles_css():
    return FileResponse(FRONTEND / "styles.css", media_type="text/css")

@app.get("/enhancements.css")
def enhancements_css():
    return FileResponse(FRONTEND / "enhancements.css", media_type="text/css")

@app.get("/app.js")
def app_js():
    return FileResponse(FRONTEND / "app.js", media_type="application/javascript")

@app.get("/react-widgets.js")
def react_widgets_js():
    return FileResponse(FRONTEND / "react-widgets.js", media_type="application/javascript")

@app.get("/pose-analysis.js")
def pose_analysis_js():
    return FileResponse(FRONTEND / "pose-analysis.js", media_type="application/javascript")

@app.get("/features.js")
def features_js():
    return FileResponse(FRONTEND / "features.js", media_type="application/javascript")

@app.get("/health")
def health():
    return {"status": "ok", "service": "AuraFit API"}

@app.post("/api/auth/register")
def register(data: RegisterIn):
    email = data.email.lower().strip()
    if not re.match(r"^[^@]+@[^@]+\.[^@]+$", email):
        raise HTTPException(422, "Enter a valid email address")
    user_id = str(uuid.uuid4())
    with db() as c:
        try:
            c.execute("INSERT INTO users VALUES (?,?,?,?,?)",
                      (user_id, email, data.full_name.strip(),
                       password_hash(data.password), utc_now()))
        except sqlite3.IntegrityError:
            raise HTTPException(409, "An account with this email already exists.")
        row = c.execute("SELECT id,email,full_name,created_at FROM users WHERE id=?",
                        (user_id,)).fetchone()
    return {"access_token": create_token(user_id), "token_type": "bearer",
            "user": public_user(row), "profile": None}

@app.post("/api/auth/login")
def login(data: LoginIn):
    with db() as c:
        row = c.execute("SELECT * FROM users WHERE email=? COLLATE NOCASE",
                        (data.email.lower().strip(),)).fetchone()
        if not row or not verify_password(data.password, row["password_hash"]):
            raise HTTPException(401, "Incorrect email or password.")
        profile = c.execute("SELECT profile_json FROM profiles WHERE user_id=?",
                            (row["id"],)).fetchone()
    return {"access_token": create_token(row["id"]), "token_type": "bearer",
            "user": public_user(row),
            "profile": json.loads(profile["profile_json"]) if profile else None}

@app.get("/api/me")
def me(user=Depends(current_user)):
    with db() as c:
        row = c.execute("SELECT profile_json FROM profiles WHERE user_id=?",
                        (user["id"],)).fetchone()
    return {"user": user, "profile": json.loads(row["profile_json"]) if row else None}

@app.get("/api/profile")
def get_profile(user=Depends(current_user)):
    with db() as c:
        row = c.execute("SELECT profile_json FROM profiles WHERE user_id=?",
                        (user["id"],)).fetchone()
    return {"profile": json.loads(row["profile_json"]) if row else None}

@app.put("/api/profile")
def put_profile(data: ProfileIn, user=Depends(current_user)):
    allowed = {
        "sex": {"male", "female"},
        "experience": {"beginner", "intermediate", "advanced"},
        "goal": {"recomposition", "hypertrophy", "strength", "fat_loss", "general"},
        "equipment": {"full_gym", "home_db", "bands", "bodyweight"},
        "diet": {"high_protein", "vegetarian", "vegan", "pescatarian", "keto"},
    }
    values = data.model_dump()
    for field, choices in allowed.items():
        if values[field] not in choices:
            raise HTTPException(422, f"Invalid {field} selection")
    if values["days"] not in (3, 4, 5, 6) or values["duration"] not in (30, 45, 60, 90):
        raise HTTPException(422, "Invalid training schedule")
    with db() as c:
        c.execute("""INSERT INTO profiles(user_id,profile_json,updated_at) VALUES(?,?,?)
          ON CONFLICT(user_id) DO UPDATE SET profile_json=excluded.profile_json,
          updated_at=excluded.updated_at""", (user["id"], json.dumps(values), utc_now()))
    return {"profile": values, "saved": True}

def require_profile(user):
    with db() as c:
        row = c.execute("SELECT profile_json FROM profiles WHERE user_id=?",
                        (user["id"],)).fetchone()
    if not row:
        raise HTTPException(409, "Complete your Profile & Bio first.")
    return json.loads(row["profile_json"])

def nutrition_targets(p):
    weight, height, age = p["weight"], p["height"], p["age"]
    bmr = 10 * weight + 6.25 * height - 5 * age + (5 if p["sex"] == "male" else -161)
    activity = {3: 1.45, 4: 1.55, 5: 1.65, 6: 1.75}[p["days"]]
    maintenance = round(bmr * activity)
    adjustment = {"fat_loss": -300, "hypertrophy": 200, "recomposition": -100,
                  "strength": 100, "general": 0}[p["goal"]]
    calories = max(1200 if p["sex"] == "female" else 1500, maintenance + adjustment)
    protein_factor = {"beginner": 1.6, "intermediate": 1.8, "advanced": 2.0}[p["experience"]]
    protein = round(weight * protein_factor)
    fat = round(weight * 0.8)
    carbs = max(0, round((calories - protein * 4 - fat * 9) / 4))
    return {"bmr_kcal": round(bmr), "maintenance_kcal": maintenance,
            "target_kcal": calories, "protein_g": protein, "carbs_g": carbs,
            "fat_g": fat, "method": "Mifflin-St Jeor estimate with activity and goal adjustment",
            "disclaimer": "Estimates only; adjust using real weight trends and qualified clinical advice."}

EXERCISES = {
 "full_gym": {
  "push": [("Bench press","Chest"),("Incline dumbbell press","Upper chest"),("Seated shoulder press","Shoulders"),("Cable lateral raise","Side delts"),("Triceps pushdown","Triceps")],
  "pull": [("Lat pulldown","Back"),("Seated cable row","Back"),("Chest-supported row","Upper back"),("Face pull","Rear delts"),("Dumbbell curl","Biceps")],
  "legs": [("Goblet or barbell squat","Quads"),("Romanian deadlift","Hamstrings"),("Leg press","Quads"),("Leg curl","Hamstrings"),("Calf raise","Calves")],
  "full": [("Goblet squat","Quads"),("Dumbbell bench press","Chest"),("Lat pulldown","Back"),("Romanian deadlift","Hamstrings"),("Plank","Core")]
 },
 "home_db": {
  "push": [("Dumbbell floor press","Chest"),("Dumbbell shoulder press","Shoulders"),("Dumbbell lateral raise","Side delts"),("Overhead triceps extension","Triceps")],
  "pull": [("One-arm dumbbell row","Back"),("Dumbbell reverse fly","Rear delts"),("Dumbbell curl","Biceps"),("Dumbbell pullover","Lats")],
  "legs": [("Goblet squat","Quads"),("Dumbbell Romanian deadlift","Hamstrings"),("Reverse lunge","Glutes"),("Standing calf raise","Calves")],
  "full": [("Goblet squat","Quads"),("Dumbbell floor press","Chest"),("One-arm dumbbell row","Back"),("Dumbbell Romanian deadlift","Hamstrings")]
 },
 "bands": {
  "push": [("Band chest press","Chest"),("Band overhead press","Shoulders"),("Band lateral raise","Side delts"),("Band triceps extension","Triceps")],
  "pull": [("Band row","Back"),("Band pull-apart","Rear delts"),("Band curl","Biceps"),("Band pulldown","Lats")],
  "legs": [("Band squat","Quads"),("Band good morning","Hamstrings"),("Lateral band walk","Glutes"),("Band calf raise","Calves")],
  "full": [("Band squat","Quads"),("Band chest press","Chest"),("Band row","Back"),("Band good morning","Hamstrings")]
 },
 "bodyweight": {
  "push": [("Push-up (incline/knee as needed)","Chest"),("Pike push-up","Shoulders"),("Close-grip push-up","Triceps")],
  "pull": [("Prone Y-T-W raise","Upper back"),("Reverse snow angel","Rear delts"),("Towel isometric row","Back")],
  "legs": [("Bodyweight squat","Quads"),("Reverse lunge","Glutes"),("Glute bridge","Glutes"),("Calf raise","Calves")],
  "full": [("Bodyweight squat","Quads"),("Push-up variation","Chest"),("Reverse lunge","Glutes"),("Glute bridge","Glutes"),("Plank","Core")]
 }
}

# Plain-language coaching notes. These are general reminders, not medical or real-time form checks.
POSTURE_GUIDANCE = {
    "press": "Keep your back comfortably supported. Move your hands slowly and avoid locking your elbows hard.",
    "squat": "Stand with feet about shoulder-width apart. Bend your knees and hips together, keep your heels on the floor, and only go as low as feels comfortable.",
    "row": "Keep your back long and steady. Bring your elbows gently towards your sides without twisting your body.",
    "curl": "Keep your upper arms close to your sides. Bend and straighten your elbows slowly without swinging.",
    "raise": "Keep a small bend in your elbows. Lift only as high as feels comfortable and avoid shrugging your shoulders.",
    "lunge": "Take a comfortable step. Bend both knees slightly while keeping your front knee pointing in the same direction as your toes.",
    "deadlift": "Keep your back in a natural, comfortable position. Push your hips backwards, keep the weight close, and stop if your back hurts.",
    "plank": "Rest on your hands or forearms. Keep your body in one steady line and breathe normally; put your knees down if needed.",
    "bridge": "Lie on your back with knees bent. Gently lift your hips, keep your feet on the floor, and avoid pushing your back into an uncomfortable arch.",
    "push": "Keep your body steady from head to knees or heels. Lower slowly and use a wall or raised surface if that feels easier.",
    "pull": "Keep your shoulders relaxed and your back steady. Pull gently without jerking or leaning backwards.",
    "default": "Stand or sit comfortably, keep your movements slow and controlled, and stop if you feel pain."
}

def simple_movement_details(name, muscle):
    lower = name.lower()
    if "squat" in lower or "leg press" in lower: key = "squat"
    elif "lunge" in lower or "step-up" in lower: key = "lunge"
    elif "deadlift" in lower or "good morning" in lower: key = "deadlift"
    elif "plank" in lower: key = "plank"
    elif "bridge" in lower or "hip thrust" in lower: key = "bridge"
    elif "row" in lower or "pull" in lower: key = "row"
    elif "curl" in lower: key = "curl"
    elif "raise" in lower or "fly" in lower or "angel" in lower: key = "raise"
    elif "push-up" in lower or "push up" in lower: key = "push"
    elif any(word in lower for word in ("press", "extension")): key = "press"
    else: key = "default"
    body_area = {"Chest":"Chest", "Upper chest":"Upper chest", "Shoulders":"Shoulders", "Side delts":"Sides of shoulders", "Lateral delts":"Sides of shoulders", "Anterior delts":"Front of shoulders", "Rear delts":"Back of shoulders", "Triceps":"Back of upper arms", "Biceps":"Front of upper arms", "Brachialis":"Upper arms", "Back":"Back", "Upper back":"Upper back", "Mid Back":"Middle of back", "Lats":"Sides of back", "Quadriceps":"Front of thighs", "Quads":"Front of thighs", "Hamstrings":"Back of thighs", "Glutes":"Hips and buttocks", "Glute Med":"Side of hips", "Calves":"Lower legs", "Soleus":"Lower legs", "Core":"Middle of your body", "Core / Cardio":"Middle of your body", "Lower Back":"Lower back"}.get(muscle, muscle)
    friendly_names = {
        "Bench press":"Press a weight while lying on a bench", "Incline dumbbell press":"Press hand weights on a slightly raised bench",
        "Seated cable row":"Pull a handle towards your waist while sitting", "Romanian deadlift":"Slide a weight down the front of your legs by moving your hips back",
        "Dumbbell Romanian deadlift":"Slide hand weights down the front of your legs by moving your hips back",
        "Seated shoulder press":"Press hand weights above your head while seated", "Cable lateral raise":"Lift your arms out to the sides using a cable",
        "Triceps pushdown":"Straighten your arms down using a cable", "Chest-supported row":"Pull hand weights towards your sides with chest supported",
        "Face pull":"Pull a cable gently towards your face", "Dumbbell curl":"Bend your elbows to lift hand weights",
        "Goblet or barbell squat":"Bend and straighten your knees while holding a weight", "Goblet squat":"Bend and straighten your knees while holding one weight",
        "Romanian deadlift":"Slide weights down the front of your legs by moving your hips back", "Leg press":"Push a weighted platform away with your feet",
        "Leg curl":"Bend your knees using the leg machine", "Calf raise":"Rise onto your toes and lower slowly",
        "Dumbbell bench press":"Press hand weights while lying down", "Lat pulldown":"Pull a bar down towards your upper chest",
        "Dumbbell floor press":"Press hand weights while lying on the floor", "Dumbbell shoulder press":"Press hand weights above your head",
        "Dumbbell lateral raise":"Lift hand weights out to the sides", "Overhead triceps extension":"Bend and straighten your arms above your head",
        "One-arm dumbbell row":"Pull one hand weight towards your waist", "Dumbbell reverse fly":"Open your arms out to the sides while leaning forward",
        "Dumbbell pullover":"Move one hand weight slowly over and behind your head", "Reverse lunge":"Step one foot backwards and gently bend both knees",
        "Standing calf raise":"Rise onto your toes while standing", "Band chest press":"Push your hands forward against an exercise band",
        "Band overhead press":"Push your hands upwards against an exercise band", "Band lateral raise":"Lift your arms sideways against an exercise band",
        "Band triceps extension":"Straighten your arms against an exercise band", "Band row":"Pull an exercise band towards your waist",
        "Band pull-apart":"Stretch an exercise band by opening your arms", "Band curl":"Bend your elbows while holding an exercise band",
        "Band pulldown":"Pull an exercise band down towards your chest", "Band squat":"Bend and straighten your knees with an exercise band",
        "Band good morning":"Move your hips backwards while an exercise band rests across your shoulders",
        "Lateral band walk":"Take small side steps with an exercise band around your legs", "Band calf raise":"Rise onto your toes with an exercise band",
        "Push-up (incline/knee as needed)":"Push your body away from a wall, bench or floor", "Pike push-up":"Bend your arms while keeping your hips raised",
        "Pike Push-Up":"Bend your arms while keeping your hips raised",
        "Close-grip push-up":"Push your body away from the floor with hands closer together", "Bodyweight squat":"Bend and straighten your knees without weights",
        "Glute bridge":"Lie on your back and gently lift your hips", "Plank":"Hold your body steady on your hands or forearms",
        "Prone Y-T-W raise":"Lie on your stomach and gently raise your arms into different shapes",
        "Reverse snow angel":"Lie on your stomach and slowly move your arms out and in",
        "Towel isometric row":"Pull gently on a towel without moving your hands", "Push-up variation":"Push your body away from a wall, bench or floor"
    }
    return {"simple_name": friendly_names.get(name, name.replace("Dumbbell", "hand weights").replace("DB ", "Hand-weight ").replace("Barbell", "long weight bar").replace("BW ", "Body-weight ")),
            "body_area": body_area, "posture_tip": POSTURE_GUIDANCE[key]}

def workout_plan(p):
    n = p["days"]
    if n == 3: splits = ["full"] * 3
    elif n == 4: splits = ["push", "legs", "pull", "full"]
    elif n == 5: splits = ["push", "pull", "legs", "push", "pull"]
    else: splits = ["push", "pull", "legs", "push", "pull", "legs"]
    exp = p["experience"]
    sets = {"beginner": 2, "intermediate": 3, "advanced": 4}[exp]
    reps = "8–12" if p["goal"] != "strength" else "4–6"
    if p["goal"] == "fat_loss": reps = "10–15"
    rest = 120 if p["goal"] == "strength" else 75
    plans = []
    for day, split in enumerate(splits, 1):
        source = EXERCISES[p["equipment"]][split]
        count = max(3, min(len(source), p["duration"] // 10))
        exercises = []
        for name, muscle in source[:count]:
            exercises.append({"name": name, "muscle": muscle, "sets": sets,
                              "reps": reps, "rest_seconds": rest,
                              "note": "Move at a comfortable pace. Stop if you feel pain.",
                              **simple_movement_details(name, muscle)})
        focus_labels = {"push": "Gentle pushing movements", "pull": "Gentle pulling movements", "legs": "Leg and hip movements", "full": "Whole-body movement"}
        plans.append({"day": day, "focus": split.title(), "focus_label": focus_labels[split], "exercises": exercises})
    return {"days_per_week": n, "session_minutes": p["duration"],
            "experience": exp, "goal": p["goal"], "equipment": p["equipment"],
            "sessions": plans,
            "disclaimer": "These are general movement suggestions, not a live posture check. Choose an easy version, move comfortably, and stop if you feel pain. Ask a qualified health professional for advice if you have an injury or health concern."}

FOOD_OPTIONS = {
 "high_protein": [("Greek yogurt, oats and berries", "Breakfast", 30, 45, 10),
                  ("Chicken/tofu rice bowl with vegetables", "Lunch", 40, 55, 14),
                  ("Fruit and cottage cheese", "Snack", 20, 25, 5),
                  ("Fish/chicken/paneer, potatoes and salad", "Dinner", 40, 45, 18)],
 "vegetarian": [("Greek yogurt or paneer bhurji with whole-grain toast", "Breakfast", 25, 42, 14),
                ("Rajma or chana, rice and vegetable salad", "Lunch", 22, 65, 12),
                ("Milk/curd and roasted chana", "Snack", 18, 25, 8),
                ("Dal, paneer/tofu, roti and vegetables", "Dinner", 32, 55, 16)],
 "vegan": [("Soy yogurt, oats, chia and fruit", "Breakfast", 22, 48, 14),
          ("Tofu/tempeh, rice and vegetables", "Lunch", 30, 58, 16),
          ("Soy milk and roasted edamame", "Snack", 18, 20, 8),
          ("Lentil curry, quinoa and vegetables", "Dinner", 28, 58, 14)],
 "pescatarian": [("Greek yogurt oats or smoked salmon toast", "Breakfast", 28, 42, 14),
                 ("Tuna/chickpea rice bowl", "Lunch", 35, 55, 14),
                 ("Yogurt and fruit", "Snack", 18, 25, 5),
                 ("Fish, potatoes and vegetables", "Dinner", 38, 45, 18)],
 "keto": [("Eggs, paneer/tofu and avocado", "Breakfast", 25, 8, 30),
          ("Paneer/tofu salad with olive oil", "Lunch", 30, 12, 35),
          ("Nuts and unsweetened yogurt", "Snack", 12, 8, 20),
          ("Fish/chicken/tofu with non-starchy vegetables", "Dinner", 35, 10, 35)]
}

@app.get("/api/nutrition")
def get_nutrition(user=Depends(current_user)):
    p = require_profile(user)
    targets = nutrition_targets(p)
    options = FOOD_OPTIONS[p["diet"]]
    meals = []
    # distribute daily macro targets across four meals; portions are scaled from each option's macro template
    ratios = [0.25, 0.30, 0.15, 0.30]
    for (name, slot, base_p, base_c, base_f), ratio in zip(options, ratios):
        meals.append({"slot": slot, "name": name,
                      "protein_g": round(targets["protein_g"] * ratio),
                      "carbs_g": round(targets["carbs_g"] * ratio),
                      "fat_g": round(targets["fat_g"] * ratio),
                      "target_calories": round(targets["target_kcal"] * ratio)})
    return {"targets": targets, "diet": p["diet"], "meals": meals,
            "note": "Meal ideas are suggestions. Quantities must be adjusted to match the displayed macro targets."}

@app.get("/api/workout")
def get_workout(user=Depends(current_user)):
    plan = workout_plan(require_profile(user))
    with db() as c:
        focus = c.execute("SELECT priorities_json FROM muscle_focus WHERE user_id=?", (user["id"],)).fetchone()
    priorities = json.loads(focus["priorities_json"]) if focus else []
    keywords = {
        "chest":("chest",), "shoulders":("shoulder","delt"), "back":("back","lat"),
        "biceps":("bicep","brachialis"), "triceps":("tricep",), "forearms":("forearm",),
        "core":("core",), "glutes":("glute",), "quadriceps":("quad",),
        "hamstrings":("hamstring",), "calves":("calf","soleus")
    }
    adjusted = 0
    for session in plan["sessions"]:
        for exercise in session["exercises"]:
            area = str(exercise.get("muscle", "")).lower()
            selected = next((group for group in priorities if any(word in area for word in keywords.get(group, (group,)))), None)
            if selected:
                exercise["sets"] = min(5, exercise["sets"] + 1)
                exercise["focus_adjustment"] = f"One additional set for your selected {selected} focus."
                adjusted += 1
    plan["muscle_focus"] = priorities
    plan["focus_note"] = ("Your selected muscle priorities have been used to adjust a limited number of exercise sets. Increase training gradually and allow recovery."
                         if priorities else "Choose muscle priorities to personalise exercise emphasis.")
    return plan

@app.post("/api/progress")
async def create_progress(
    weight_kg: Optional[float] = Form(None),
    waist_cm: Optional[float] = Form(None),
    chest_cm: Optional[float] = Form(None),
    arm_cm: Optional[float] = Form(None),
    adherence: Optional[str] = Form(None),
    photo: Optional[UploadFile] = File(None),
    user=Depends(current_user)
):
    require_profile(user)
    photo_bytes = None
    photo_mime = None
    if photo and photo.filename:
        if photo.content_type not in ("image/jpeg", "image/png", "image/webp"):
            raise HTTPException(415, "Photo must be JPG, PNG, or WebP.")
        photo_bytes = await photo.read()
        if len(photo_bytes) > 5 * 1024 * 1024:
            raise HTTPException(413, "Compressed progress photo must be 5 MB or smaller.")
        photo_mime = photo.content_type
    if all(v is None for v in (weight_kg, waist_cm, chest_cm, arm_cm)) and photo_bytes is None:
        raise HTTPException(422, "Add at least one measurement or a progress photo.")
    for label, val in (("weight", weight_kg), ("waist", waist_cm), ("chest", chest_cm), ("arm", arm_cm)):
        if val is not None and val <= 0:
            raise HTTPException(422, f"{label} must be positive.")
    entry_id = str(uuid.uuid4())
    logged_at = datetime.now().date().isoformat()
    with db() as c:
        c.execute("""INSERT INTO progress_logs
          (id,user_id,weight_kg,waist_cm,chest_cm,arm_cm,adherence,photo,photo_mime,logged_at)
          VALUES(?,?,?,?,?,?,?,?,?,?)""",
          (entry_id,user["id"],weight_kg,waist_cm,chest_cm,arm_cm,adherence,
           photo_bytes,photo_mime,logged_at))
    return {"saved": True, "id": entry_id, "logged_at": logged_at}

@app.get("/api/progress")
def get_progress(user=Depends(current_user)):
    with db() as c:
        rows = c.execute("""SELECT * FROM progress_logs WHERE user_id=?
          ORDER BY logged_at ASC""", (user["id"],)).fetchall()
    results = []
    for row in rows:
        item = {k: row[k] for k in ("id","weight_kg","waist_cm","chest_cm","arm_cm","adherence","logged_at")}
        if row["photo"] is not None:
            item["photo_data_url"] = "data:" + row["photo_mime"] + ";base64," + base64.b64encode(row["photo"]).decode()
        else:
            item["photo_data_url"] = None
        results.append(item)
    return {"progress": results}


@app.get("/api/export/csv")
def export_user_data_csv(user=Depends(current_user)):
    """Download the signed-in user's account, profile and progress records as one CSV."""
    with db() as c:
        profile_row = c.execute(
            "SELECT profile_json, updated_at FROM profiles WHERE user_id=?",
            (user["id"],)
        ).fetchone()
        progress_rows = c.execute(
            """SELECT id, weight_kg, waist_cm, chest_cm, arm_cm,
                      adherence, logged_at
               FROM progress_logs WHERE user_id=? ORDER BY logged_at ASC""",
            (user["id"],)
        ).fetchall()

    profile = json.loads(profile_row["profile_json"]) if profile_row else {}
    profile_updated = profile_row["updated_at"] if profile_row else ""
    progress = [dict(row) for row in progress_rows]
    # Never export password hashes, authentication tokens, or private photo blobs.
    columns = [
        "user_id", "full_name", "email", "account_created_at",
        "profile_updated_at", "age", "sex", "height", "weight",
        "experience", "goal", "duration", "days", "equipment", "diet",
        "progress_id", "weight_kg", "waist_cm", "chest_cm", "arm_cm",
        "adherence", "logged_at"
    ]
    output = io.StringIO(newline="")
    writer = csv.DictWriter(output, fieldnames=columns)
    writer.writeheader()
    rows_to_write = progress or [{}]
    for item in rows_to_write:
        row = {
            "user_id": user["id"],
            "full_name": user["full_name"],
            "email": user["email"],
            "account_created_at": user["created_at"],
            "profile_updated_at": profile_updated,
            **profile,
            "progress_id": item.get("id", ""),
            "weight_kg": item.get("weight_kg", ""),
            "waist_cm": item.get("waist_cm", ""),
            "chest_cm": item.get("chest_cm", ""),
            "arm_cm": item.get("arm_cm", ""),
            "adherence": item.get("adherence", ""),
            "logged_at": item.get("logged_at", ""),
        }
        writer.writerow({key: row.get(key, "") for key in columns})
    content = "\ufeff" + output.getvalue()
    return StreamingResponse(
        iter([content]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="aurafit_my_data.csv"'}
    )

@app.post("/api/pose/compare")
def compare_pose(payload: dict, user=Depends(current_user)):
    require_profile(user)
    current = payload.get("current_landmarks")
    target = payload.get("target_landmarks")
    if not isinstance(current, list) or not isinstance(target, list) or len(current) < 29 or len(target) < 29:
        raise HTTPException(422, "Two valid MediaPipe pose landmark arrays are required.")
    def dist(a,b):
        return ((a["x"]-b["x"])**2 + (a["y"]-b["y"])**2) ** 0.5
    def metric(points):
        shoulder = dist(points[11], points[12])
        hip = dist(points[23], points[24])
        torso = dist(points[11], points[23])
        ankle_mid = ((points[27]["y"] + points[28]["y"]) / 2)
        head_y = points[0]["y"]
        body_h = max(0.05, ankle_mid - head_y)
        return {"shoulder_width_body_ratio": shoulder/body_h,
                "hip_width_body_ratio": hip/body_h,
                "shoulder_to_hip_ratio": shoulder/max(hip,0.001),
                "torso_body_ratio": torso/body_h}
    a,b = metric(current),metric(target)
    labels = {"shoulder_width_body_ratio": "Shoulder width compared with height", "hip_width_body_ratio": "Hip width compared with height", "shoulder_to_hip_ratio": "Shoulder width compared with hip width", "torso_body_ratio": "Upper body length compared with full height"}
    movement_plan = [
        {"name": "Easy shoulder circles", "reason": "A relaxed way to move your shoulders and upper back through a comfortable range.", "dose": "2 rounds · 8 slow circles", "tip": "Keep your neck relaxed. Make the circles smaller if needed."},
        {"name": "Wall push-ups", "reason": "A simple strength-building movement for your chest, arms and shoulders.", "dose": "2 rounds · 8–10 times", "tip": "Keep your body in one line and move slowly."},
        {"name": "Chair sit-to-stands", "reason": "Helps build everyday strength in your legs and hips.", "dose": "2 rounds · 8 times", "tip": "Use a steady chair and your hands for support if needed."},
        {"name": "Standing reach and stretch", "reason": "Adds gentle movement for your sides and upper body.", "dose": "2 rounds · 20 seconds each side", "tip": "Reach only as far as feels comfortable; do not force a stretch."}
    ]
    def posture_cues(points):
        # Angles are 2-D image-plane cues only; camera angle and stance affect them.
        def angle(a, b):
            return round(abs(__import__("math").degrees(__import__("math").atan2(
                points[b]["y"]-points[a]["y"], points[b]["x"]-points[a]["x"]))), 1)
        shoulder_tilt = angle(11, 12)
        hip_tilt = angle(23, 24)
        shoulder_mid = ((points[11]["x"]+points[12]["x"])/2,
                        (points[11]["y"]+points[12]["y"])/2)
        hip_mid = ((points[23]["x"]+points[24]["x"])/2,
                   (points[23]["y"]+points[24]["y"])/2)
        trunk_lean = round(abs(__import__("math").degrees(__import__("math").atan2(
            hip_mid[0]-shoulder_mid[0], shoulder_mid[1]-hip_mid[1]))), 1)
        return [
          {"label":"Shoulder-line tilt","value_degrees":shoulder_tilt,
           "note":"Image-plane angle between visible shoulder landmarks; not a clinical alignment test."},
          {"label":"Hip-line tilt","value_degrees":hip_tilt,
           "note":"Image-plane angle between visible hip landmarks; stance and camera position affect this."},
          {"label":"Upper-body lean cue","value_degrees":trunk_lean,
           "note":"Estimated lean of the shoulder-to-hip centre line in this 2-D image."}
        ]
    pct_differences = {k: (round(((b[k]-a[k])/abs(a[k]))*100,1) if abs(a[k])>1e-6 else None) for k in a}
    return {"current": a, "target": b,
            "difference": {k: round(b[k]-a[k],4) for k in a},
            "difference_percent": pct_differences,
            "comparison_labels": labels,
            "posture_cues": posture_cues(current),
            "summary": "Your photos provide a visual reference, not a score. The percentage differences describe normalized landmark ratios between these two images; they are not predicted muscle gain, fat loss or centimetres of body change.",
            "movement_plan": movement_plan,
            "interpretation": "Pose landmarks can describe visible 2-D alignment cues only. They cannot diagnose posture problems, measure body fat or muscle size, or predict future physique changes. Camera angle, clothing, lighting and stance affect results. For fair comparisons, use similar camera height, distance and a natural front-facing stance. Photos are processed in your browser; only pose landmark numbers are sent to AuraFit. Stop if a movement causes pain and ask a qualified health professional for advice if you have an injury or health concern."}




# ---- Grocery-aware meal planning and non-punitive diet recovery ----
class PantryItemIn(BaseModel):
    item_name: str = Field(min_length=2, max_length=80)
    quantity: float = Field(gt=0, le=10000)
    unit: str = Field(min_length=1, max_length=24)
    period: str = Field(default="week", pattern="^(week|month)$")
    category: str = Field(default="other", max_length=32)

class PantryUpdateIn(BaseModel):
    items: list[PantryItemIn] = Field(max_length=100)

class DietRecoveryIn(BaseModel):
    reason: str = Field(default="missed_meal", pattern="^(missed_meal|ate_out|extra_snack|unplanned_meal|low_energy)$")
    energy_level: str = Field(default="normal", pattern="^(low|normal|high)$")

class MuscleFocusIn(BaseModel):
    priorities: list[str] = Field(min_length=1, max_length=8)
    maintain: list[str] = Field(default_factory=list, max_length=8)

MUSCLE_GROUPS = {
    "chest", "shoulders", "back", "biceps", "triceps", "forearms",
    "core", "glutes", "quadriceps", "hamstrings", "calves"
}

@app.get("/api/pantry")
def get_pantry(user=Depends(current_user)):
    with db() as c:
        rows = c.execute("SELECT id,item_name,quantity,unit,period,category,updated_at FROM pantry_items WHERE user_id=? ORDER BY item_name",
                         (user["id"],)).fetchall()
    return {"items": [dict(r) for r in rows]}

@app.put("/api/pantry")
def replace_pantry(payload: PantryUpdateIn, user=Depends(current_user)):
    require_profile(user)
    clean = []
    for item in payload.items:
        name = " ".join(item.item_name.strip().lower().split())
        if not name:
            continue
        clean.append((str(uuid.uuid4()), user["id"], name, item.quantity, item.unit.strip(),
                      item.period, item.category.strip().lower(), utc_now()))
    with db() as c:
        c.execute("DELETE FROM pantry_items WHERE user_id=?", (user["id"],))
        c.executemany("""INSERT INTO pantry_items
          (id,user_id,item_name,quantity,unit,period,category,updated_at)
          VALUES(?,?,?,?,?,?,?,?)""", clean)
    return {"saved": len(clean), "items": [dict(id=x[0], item_name=x[2], quantity=x[3],
            unit=x[4], period=x[5], category=x[6], updated_at=x[7]) for x in clean]}

# Simple ingredient-driven recipe library. Suggestions only use recipes whose main
# ingredients overlap with the user's stock; pantry quantity is not treated as exact nutrition data.
PANTRY_RECIPES = [
 {"name":"Moong dal chilla with curd","slot":"Breakfast","diet":["vegetarian"],"ingredients":["moong dal","curd","yogurt","onion","tomato","spinach"],"steps":"Soak and blend moong dal, add chopped vegetables, cook as savoury pancakes and serve with curd."},
 {"name":"Oats, milk and banana bowl","slot":"Breakfast","diet":["vegetarian"],"ingredients":["oats","milk","banana","peanut butter","nuts"],"steps":"Cook oats in milk and top with banana and a small spoon of peanut butter."},
 {"name":"Egg bhurji with roti","slot":"Breakfast","diet":["high_protein"],"ingredients":["egg","eggs","onion","tomato","roti","whole wheat flour"],"steps":"Scramble eggs with onion and tomato; serve with roti."},
 {"name":"Chana salad bowl","slot":"Lunch","diet":["vegetarian","vegan"],"ingredients":["chickpeas","chana","cucumber","tomato","onion","lemon"],"steps":"Mix cooked chickpeas with chopped vegetables, lemon and spices."},
 {"name":"Rajma rice bowl","slot":"Lunch","diet":["vegetarian","vegan"],"ingredients":["rajma","kidney beans","rice","tomato","onion"],"steps":"Cook rajma with tomato-onion masala and serve with rice."},
 {"name":"Paneer/tofu vegetable stir-fry","slot":"Dinner","diet":["vegetarian","high_protein","vegan"],"ingredients":["paneer","tofu","capsicum","bell pepper","carrot","broccoli","rice"],"steps":"Stir-fry paneer or tofu with available vegetables and serve with rice."},
 {"name":"Dal, rice and greens","slot":"Dinner","diet":["vegetarian","vegan"],"ingredients":["dal","lentils","rice","spinach","greens","tomato"],"steps":"Prepare dal with tomato and greens; serve with rice."},
 {"name":"Curd, fruit and nuts","slot":"Snack","diet":["vegetarian"],"ingredients":["curd","yogurt","apple","banana","fruit","nuts"],"steps":"Combine curd or yogurt with fruit and a small portion of nuts."},
 {"name":"Peanut chaat","slot":"Snack","diet":["vegan","vegetarian"],"ingredients":["peanuts","onion","tomato","lemon","cucumber"],"steps":"Mix boiled peanuts with chopped vegetables and lemon."},
 {"name":"Tofu and vegetable rice","slot":"Lunch","diet":["vegan","vegetarian"],"ingredients":["tofu","rice","carrot","capsicum","peas","beans"],"steps":"Cook tofu with vegetables and rice; season to taste."},
 {"name":"Chicken and rice bowl","slot":"Lunch","diet":["high_protein"],"ingredients":["chicken","rice","capsicum","carrot","beans","spinach"],"steps":"Cook chicken thoroughly and serve with rice and vegetables."},
 {"name":"Egg and vegetable wrap","slot":"Breakfast","diet":["high_protein"],"ingredients":["egg","eggs","roti","whole wheat flour","spinach","tomato"],"steps":"Cook eggs with vegetables and wrap in a roti."},
 {"name":"Fish with rice and greens","slot":"Dinner","diet":["high_protein","pescatarian"],"ingredients":["fish","rice","spinach","beans","lemon"],"steps":"Cook fish thoroughly and serve with rice and greens."},
 {"name":"Paneer and peas bowl","slot":"Lunch","diet":["high_protein","vegetarian"],"ingredients":["paneer","peas","tomato","onion","rice"],"steps":"Cook paneer and peas in a tomato-onion base and serve with rice."},
]
ALIASES = {"eggs":"egg","kidney beans":"rajma","chickpeas":"chana","yoghurt":"yogurt","bell pepper":"capsicum","lentils":"dal"}

def normalized_food(value):
    value = " ".join(value.lower().strip().split())
    return ALIASES.get(value, value)

@app.get("/api/diet-plan")
def grocery_diet_plan(user=Depends(current_user)):
    p = require_profile(user)
    with db() as c:
        rows = c.execute("SELECT item_name,quantity,unit,period,category FROM pantry_items WHERE user_id=?",
                         (user["id"],)).fetchall()
    stock = {normalized_food(r["item_name"]) for r in rows}
    diet = p.get("diet", "vegetarian")
    ranked = []
    for recipe in PANTRY_RECIPES:
        if diet not in recipe["diet"] and not (diet == "high_protein" and "vegetarian" in recipe["diet"]):
            continue
        matched = sorted({normalized_food(x) for x in recipe["ingredients"]} & stock)
        if matched:
            ranked.append((len(matched), recipe, matched))
    ranked.sort(key=lambda x: (-x[0], x[1]["slot"]))
    chosen = []
    by_slot = {"Breakfast": [], "Lunch": [], "Snack": [], "Dinner": []}
    for _, recipe, matched in ranked:
        item = {**recipe, "matched_ingredients": matched,
                "missing_optional_ingredients": [x for x in recipe["ingredients"] if normalized_food(x) not in stock][:3]}
        by_slot.setdefault(recipe["slot"], []).append(item)
        if not any(existing["slot"] == recipe["slot"] for existing in chosen):
            chosen.append(item)
    period_counts = {"week": sum(1 for row in rows if row["period"] == "week"),
                     "month": sum(1 for row in rows if row["period"] == "month")}
    period = "month" if period_counts["month"] > period_counts["week"] else "week"
    horizon = 30 if period == "month" else 7
    slots = ["Breakfast", "Lunch", "Snack", "Dinner"]
    schedule = []
    for day in range(horizon):
        day_meals = []
        for slot_index, slot in enumerate(slots):
            options = by_slot.get(slot, [])
            if options:
                recipe = options[day % len(options)]
                day_meals.append({"slot": slot, "name": recipe["name"],
                                  "matched_ingredients": recipe["matched_ingredients"],
                                  "steps": recipe["steps"]})
        schedule.append({"day": day + 1, "meals": day_meals})
    return {
        "period": period,
        "horizon_days": horizon,
        "pantry_count": len(rows),
        "available_ingredients": sorted(stock),
        "meals": chosen,
        "schedule": schedule,
        "message": ("This " + ("30-day" if period == "month" else "7-day") + " meal rotation is based on ingredients you entered. Check quantities and food labels; the app cannot know exact nutrition or remaining stock from grocery names alone."
                    if chosen else "Add groceries such as rice, dal, vegetables, fruit, eggs, paneer or tofu to get ingredient-matched meal ideas."),
        "nutrition_note": "Portion sizes, calories and exact grocery depletion are not inferred from pantry names. Use package labels and adjust the grocery list as your stock changes."
    }

@app.post("/api/diet-recovery")
def diet_recovery(payload: DietRecoveryIn, user=Depends(current_user)):
    p = require_profile(user)
    reason_text = {
        "missed_meal":"You missed a planned meal.",
        "ate_out":"You ate away from your usual plan.",
        "extra_snack":"You had an extra snack.",
        "unplanned_meal":"Your meal did not match the plan.",
        "low_energy":"You are feeling low on energy."
    }[payload.reason]
    if payload.energy_level == "low" or payload.reason == "low_energy":
        session = {"title":"Gentle recovery day","duration_minutes":10,
                   "activities":["Rest is a valid option today","If it feels good, take an easy 5–10 minute walk","Try gentle shoulder and hip mobility"],
                   "intensity":"Very light"}
    elif payload.reason == "missed_meal":
        session = {"title":"Easy movement after you have eaten","duration_minutes":12,
                   "activities":["Have your next normal balanced meal first","If you feel comfortable afterwards, take an easy walk","Finish with gentle mobility; skip strength work if you feel under-fuelled"],
                   "intensity":"Very light"}
    elif payload.reason in ("ate_out", "extra_snack"):
        session = {"title":"Stay with your normal training rhythm","duration_minutes":15,
                   "activities":["No extra workout is needed to compensate for food","If movement was already planned, follow your usual comfortable session","Otherwise, an optional relaxed walk or mobility break is enough"],
                   "intensity":"Optional / light"}
    else:
        session = {"title":"Return to your usual routine","duration_minutes":20,
                   "activities":["Resume your next planned workout at its usual level","Warm up gently and use your normal rest breaks","Reduce intensity or choose a walk if you feel uncomfortable"],
                   "intensity":"Usual planned level; do not add extra sets to compensate"}
    return {"acknowledgement": reason_text + " — that happens. One meal does not undo your progress.",
            "next_meal":"Return to your next normal, balanced meal: include a protein source, vegetables or fruit, and a satisfying carbohydrate. Do not skip meals or restrict food to compensate.",
            "movement":session,
            "why":"Movement is offered for routine and wellbeing, not to burn off or punish food. You can also choose rest.",
            "safety":"Skip the session if unwell, injured, dizzy or in pain. This is general guidance, not medical advice."}

@app.get("/api/muscle-focus")
def get_muscle_focus(user=Depends(current_user)):
    with db() as c:
        row = c.execute("SELECT priorities_json,maintain_json FROM muscle_focus WHERE user_id=?",
                        (user["id"],)).fetchone()
    if not row:
        return {"priorities":["chest","back","quadriceps"],"maintain":["core"],"focus_share":{"chest":34,"back":33,"quadriceps":33}}
    priorities = json.loads(row["priorities_json"])
    maintain = json.loads(row["maintain_json"])
    share = {name: round(100/len(priorities)) for name in priorities}
    if share: share[priorities[-1]] += 100 - sum(share.values())
    return {"priorities":priorities,"maintain":maintain,"focus_share":share}

@app.put("/api/muscle-focus")
def save_muscle_focus(payload: MuscleFocusIn, user=Depends(current_user)):
    require_profile(user)
    priorities = list(dict.fromkeys(x.lower() for x in payload.priorities))
    maintain = list(dict.fromkeys(x.lower() for x in payload.maintain))
    if not priorities or any(x not in MUSCLE_GROUPS for x in priorities + maintain):
        raise HTTPException(422, "Choose valid muscle groups.")
    maintain = [x for x in maintain if x not in priorities]
    with db() as c:
        c.execute("""INSERT INTO muscle_focus(user_id,priorities_json,maintain_json,updated_at)
          VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET
          priorities_json=excluded.priorities_json,maintain_json=excluded.maintain_json,updated_at=excluded.updated_at""",
          (user["id"], json.dumps(priorities), json.dumps(maintain), utc_now()))
    share = {name: round(100/len(priorities)) for name in priorities}
    share[priorities[-1]] += 100 - sum(share.values())
    return {"saved":True,"priorities":priorities,"maintain":maintain,"focus_share":share,
            "note":"Focus share is your selected planning emphasis, not a prediction of muscle growth."}


class ChatMessageIn(BaseModel):
    message: str = Field(min_length=1, max_length=1500)
    history: list[dict] = Field(default_factory=list, max_length=8)

def friendly_chat_fallback(message: str) -> str:
    q = message.lower()
    if any(k in q for k in ["login", "sign in", "password", "account", "register", "signup"]):
        return ("I can help with that! Open the Sign in area to log in, or choose Create account if this is your first visit. "
                "If your password is not accepted, check for typing mistakes. Your account details are handled by AuraFit's Python server.")
    if any(k in q for k in ["profile", "height", "weight", "goal", "details", "edit"]):
        return ("You can add your age, height, current weight and personal goal in your profile. "
                "These details help AuraFit suggest movement and food ideas that are more relevant to you. "
                "Only enter information you feel comfortable sharing.")
    if any(k in q for k in ["workout", "exercise", "movement", "routine", "beginner", "start"]):
        return ("Start gently and choose movements that feel comfortable. Try a short walk, easy sit-to-stands from a sturdy chair, "
                "or gentle stretching. Move slowly, breathe normally and take breaks. You do not need to push through pain. "
                "Would you like ideas you can do at home or outdoors?")
    if any(k in q for k in ["posture", "position", "back", "shoulder", "knees", "squat", "push up", "push-up"]):
        return ("For a comfortable body position, keep your movements slow and controlled. Let your shoulders relax, "
                "keep your back in a natural position and place your feet where you feel steady. The exact position depends "
                "on the movement and your comfort. Stop if you feel pain. Tell me which movement you mean and I can explain it in simple steps.")
    if any(k in q for k in ["food", "meal", "nutrition", "diet", "eat", "protein", "calorie"]):
        return ("Aim for regular, balanced meals with a mix of vegetables or fruit, filling carbohydrates, and a source of protein. "
                "Drink water through the day. AuraFit's food ideas are general suggestions, not medical or dietary treatment. "
                "Do you want simple meal ideas or help using the food section?")
    if any(k in q for k in ["progress", "photo", "measure", "track", "chart"]):
        return ("Open My progress to save a check-in. You can add measurements and an optional photo. "
                "For photos to be easier to compare, stand naturally, face the camera and try to use similar lighting and camera distance each time. "
                "The comparison is only visual; it does not diagnose health or measure body composition.")
    if any(k in q for k in ["website", "page", "button", "tab", "where", "how do i", "how to use"]):
        return ("I can guide you around AuraFit. Your main areas are your profile, movement ideas, food ideas and progress check-ins. "
                "Sign in first, complete your profile, then open the section you want from the page navigation. "
                "Tell me the name of the page or button you are looking for and I’ll walk you through it.")
    if any(k in q for k in ["pain", "injury", "hurt", "medical", "pregnant", "dizzy", "chest"]):
        return ("Please pause the activity if you feel pain, dizziness, chest discomfort or unusual breathlessness. "
                "I’m not a medical professional and can’t assess symptoms. For severe or worrying symptoms, seek urgent medical help; "
                "for ongoing concerns or an injury, speak with a qualified healthcare professional before exercising.")
    return ("I’m your friendly AuraFit guide. I can help you find things on the website, explain movement and body position in everyday language, "
            "or share general food and activity ideas. Tell me a little more about what you’re unsure about, and we’ll work through it together.")

@app.post("/api/chat")
def chat_with_companion(payload: ChatMessageIn):
    """Public help chat. Uses Gemini when configured, with a useful local fallback."""
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    model = os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip()
    if api_key:
        try:
            import urllib.request
            import urllib.error
            contents = []
            for item in payload.history[-8:]:
                role = "model" if item.get("role") == "assistant" else "user"
                text = str(item.get("text", ""))[:1200]
                if text:
                    contents.append({"role": role, "parts": [{"text": text}]})
            contents.append({"role": "user", "parts": [{"text": payload.message}]})
            body = {
                "system_instruction": {"parts": [{"text":
                    "You are AuraFit's friendly fitness guide, like a patient and encouraging personal trainer. "
                    "Help with both questions about using the AuraFit website and general fitness, movement, posture, "
                    "and everyday food habits. Speak in plain, simple language; avoid gym jargon and explain body position "
                    "in everyday words. Be warm, human, calm, concise and never judgmental. Ask one helpful follow-up question "
                    "when needed. Give beginner-friendly, practical steps. Never diagnose, prescribe treatment, encourage extreme "
                    "dieting, or tell someone to exercise through pain. If the user mentions pain, injury, pregnancy, illness, "
                    "dizziness or chest symptoms, advise pausing and consulting a qualified healthcare professional; urgent "
                    "or severe symptoms need urgent medical care. Do not claim to see or analyze the user's body. "
                    "For website questions, guide them through AuraFit's profile, movement ideas, food ideas, and progress pages. "
                    "You are a supportive guide, not a doctor."
                }]},
                "contents": contents,
                "generationConfig": {"temperature": 0.65, "maxOutputTokens": 350}
            }
            req = urllib.request.Request(
                f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}",
                data=json.dumps(body).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST"
            )
            with urllib.request.urlopen(req, timeout=18) as response:
                result = json.loads(response.read().decode("utf-8"))
            answer = "".join(part.get("text", "") for part in result["candidates"][0]["content"]["parts"]).strip()
            if answer:
                return {"reply": answer, "source": "gemini"}
        except Exception:
            pass
    return {"reply": friendly_chat_fallback(payload.message), "source": "built-in"}


@app.get("/api/dataset-info")
def dataset_info():
    return {
      "dataset": "COCO-2017 validation subset",
      "configured_filters": {"label_types": ["detections","segmentations"],
                              "classes": ["person","car"], "max_samples": 50},
      "purpose": "Optional person/car detection and segmentation experimentation.",
      "limitation": "COCO labels do not provide muscle, body-fat, physique, or fitness-progress ground truth."
    }
