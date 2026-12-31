"""Optional: download the pose model once so MediaPipe works fully offline.
Run from the project folder:  python download_pose_model.py
Needs access to storage.googleapis.com (try a different network if blocked)."""
import urllib.request, pathlib
URL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task"
dest = pathlib.Path(__file__).parent / "frontend" / "vendor" / "mediapipe" / "pose_landmarker_lite.task"
dest.parent.mkdir(parents=True, exist_ok=True)
urllib.request.urlretrieve(URL, dest)
print("Saved", dest, dest.stat().st_size, "bytes")
