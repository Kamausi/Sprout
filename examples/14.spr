# py (official package, `sprout add py`): use Python libraries from Sprout. Code goes in as text; values come back as text or JSON.
# Runs with `sprout run`, in native builds (linked to libpython) and here in the playground
# (Python compiled to WebAssembly, loaded the first time; NumPy loads on demand).
import py
import json

py.exec("import numpy as np") or print("Python isn't available:", py.error())

# hand Sprout data to Python as JSON, compute with NumPy, read the answer back
let scores = [72.5, 88.0, 91.25, 64.0, 79.5]
py.set("scores", json.stringify(scores)) or print(py.error())
let mean = py.eval_float("float(np.mean(scores))") or -1.0
let spread = py.eval_float("float(np.std(scores))") or -1.0
print("mean", mean, "std", spread)

let ranked = json.parse(py.eval_json("sorted(scores, reverse=True)") or "[]") or []
print("ranked", ranked)

# Python errors are ordinary Sprout failures
let x = py.eval("1 / 0") or "no answer"
print(x, "because", py.error())
