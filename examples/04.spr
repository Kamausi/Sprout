# Files: raw bytes in the core, file formats in libraries, assets baked in at compile time.
import csv
import bin

# Read a whole file as bytes and let a library interpret it.
let rows = csv.parse(read_file("data/scores.csv") or bytes_of(""))
print("rows:", len(rows), " header:", rows[0] or [])
for name in csv.column(rows, "player") or [] { print(" -", name) }

# Binary formats are just bytes: the width and height of a PNG live at offsets 16 and 20.
let png = read_file("data/logo.png") or bytes_of("")
if bin.starts_with(png, [137, 80, 78, 71]) {
  print("PNG image:", bin.u32be(png, 16) or 0, "x", bin.u32be(png, 20) or 0)
}

# Zero-copy: a slice is a view into the same bytes, not a copy.
let sig = slice(png, 1, 4) or png
print("signature:", text(sig), " hex:", bin.hex(sig))

# Big files stream in chunks; each read yields, so nothing freezes.
if let f = open("data/scores.csv") {
  var total = 0
  var chunks = 0
  while true {
    let c = read_chunk(f, 16)
    if len(c) == 0 { break }
    total += len(c)
    chunks += 1
  }
  close(f)
  print("streamed", total, "bytes in", chunks, "chunks")
}

# Compile-time embedding: these files are read by the compiler and baked into the program.
print(embed("data/banner.txt"))
let icon = embed_bytes("data/logo.png")
print("embedded icon:", len(icon), "bytes, same as on disk:", icon == png)

# Writing works the same way.
write_file("data/out.csv", csv.to_text([["player", "score"], ["Zoe", "2048"]]))
print("wrote:", text(read_file("data/out.csv") or bytes_of("")))
