"""
Optional COCO-2017 sample loader for dataset exploration.
Install separately: pip install fiftyone
Run: python backend/load_coco_subset.py

This is a detection/segmentation data exploration utility, not a physique dataset.
"""
import fiftyone as fo
import fiftyone.zoo as foz

dataset = foz.load_zoo_dataset(
    "coco-2017",
    split="validation",
    label_types=["detections", "segmentations"],
    classes=["person", "car"],
    max_samples=50,
)
session = fo.launch_app(dataset)
session.wait()
