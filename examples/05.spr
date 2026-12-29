# Formats: every file type is a library on top of raw bytes. Nothing here is built
# into the compiler; each module below is written in Sprout. json is in the standard
# library (lib/); the rest are official packages (packages/): a project adds one with
# `sprout add image`, and the playground has them all.
import json
import toml
import yaml
import zip
import image
import gif
import obj
import gltf
import wav
import detect

let load = fn(path: str) -> bytes { read_file(path) or new_bytes(0) }

# What is this file? Magic numbers, not file extensions.
for f in ["level.json", "settings.toml", "gradient.png", "photo.jpg", "anim.gif", "tri.glb", "blip.wav", "assets.zip"] {
  let d = detect.describe(load("data/" + f))
  print(f, "->", d["format"] or "?", "(" + str(d["mime"] or "?") + ")")
}

# Data: JSON, TOML, YAML
let level = json.parse(text(load("data/level.json"))) or null
print("\nlevel:", json.at(level, "name") or "?", " boss hp:", json.at(level, "enemies.1.hp") or 0)
let cfg = toml.parse(text(load("data/settings.toml"))) or dict()
print("settings:", cfg["title"] or "?", " volume:", json.at(cfg, "audio.volume") or 0, " jump key:", json.at(cfg, "controls.0.key") or "?")
let enemy = yaml.parse(text(load("data/enemy.yaml"))) or null
print("enemy:", json.at(enemy, "name") or "?", " attacks:", len(json.at(enemy, "attacks") or []), " weak to:", json.at(enemy, "weak_to") or [])
print("as JSON:", json.stringify(json.at(enemy, "attacks.0") or null))

# Archives: list and extract (DEFLATE decompression is also written in Sprout)
let pack = load("data/assets.zip")
for e in zip.list(pack) or [] { print("zip entry:", e["name"] or "?", e["size"] or 0, "bytes") }
print("from zip:", json.at(json.parse(text(zip.read(pack, "level.json") or new_bytes(0))) or null, "par") or 0)

# Images: decode a compressed PNG, edit pixels, re-encode in other formats
if let img = image.decode(load("data/gradient.png")) {
  print("\nimage:", img.width, "x", img.height, " pixel(15,15):", image.get(img, 15, 15) or [])
  for y in 0..img.height { try { image.set(img, y, y, [255, 255, 255, 255]) } else { } }
  let q = image.qoi(img)
  let back = image.decode(q) or image.new(1, 1)
  print("QOI:", len(q), "bytes, lossless:", back.pixels == img.pixels, " BMP:", len(image.bmp(img)), "bytes")
}

# JPEG (baseline, decoded in Sprout) and animated GIF frames
if let photo = image.decode(load("data/photo.jpg")) { print("jpeg:", photo.width, "x", photo.height, " pixel(10,10):", image.get(photo, 10, 10) or []) }
for fr in gif.frames(load("data/anim.gif")) or [] { print("gif frame:", fr["width"] or 0, "x", fr["height"] or 0, "shown for", fr["delay_ms"] or 0, "ms") }

# 3D: OBJ meshes and binary glTF
let cube = obj.parse(text(load("data/cube.obj"))) or dict()
print("\nobj:", len(cube["positions"] or []), "vertices,", len(cube["faces"] or []), "triangles, bounds", obj.bounds(cube) or [])
let scene = gltf.load_glb(load("data/tri.glb")) or dict()
print("glb:", gltf.meshes(scene) or [], " positions:", gltf.accessor(scene, 0) or [])

# Audio: read a WAV, then synthesize a new one
let blip = wav.parse(load("data/blip.wav")) or dict()
print("\nwav:", blip["rate"] or 0, "Hz,", blip["bits"] or 0, "bit,", wav.seconds(blip) or 0.0, "seconds")
var saw: [float] = []
for i in 0..800 { push(saw, float(i % 20) / 10.0 - 1.0) }
write_file("data/saw.wav", wav.create(saw, 8000, 1))
print("wrote saw.wav:", detect.detect(load("data/saw.wav")))
