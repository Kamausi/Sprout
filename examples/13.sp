# native-only
# Wrapping battle-tested C libraries over the C ABI. Each official package below
# (packages/libz, sqlite, webp, pdf, video: add one with `sprout add sqlite`) is plain Sprout:
# `extern "lib" { fn ... }` plus `unsafe { }` around the calls, with a safe Sprout API on top.
# Build with:
#   sprout build examples/07-c-libraries-sqlite-pdf-video-see-llvm-ir-.sp
import libz
import sqlite
import webp
import pdf
import video

print("linked: zlib", libz.version(), "| sqlite", sqlite.version(), "| libwebp", webp.version(), "| poppler", pdf.version(), "| libavformat", video.version())

# zlib: real DEFLATE compression
let data = bytes_of("Sprout calls C. Sprout calls C. Sprout calls C. Sprout calls C. Sprout calls C. ")
let packed = libz.compress(data, 9) or new_bytes(0)
print("\nzlib:", len(data), "->", len(packed), "bytes, round trip ok:", (libz.uncompress_any(packed) or new_bytes(0)) == data)
let gz = libz.gzip(data, 9) or new_bytes(0)
print("gzip:", len(gz), "bytes, crc32", libz.crc32(data), "back:", (libz.gunzip(gz) or new_bytes(0)) == data)

# SQLite: a real database engine
if let db = sqlite.open(":memory:") {
  try {
    sqlite.exec(db, "create table scores(player text, points int)")
    sqlite.exec(db, "insert into scores values ('Ava', 1200), ('Kai', 980), ('Mo', 1530)")
    for row in sqlite.query(db, "select player, points from scores order by points desc") { print("sqlite:", row) }
    sqlite.exec(db, "select * from missing_table")
  } else { print("sqlite error, handled:", sqlite.error(db)) }
  sqlite.close(db)
}

# WebP: decoded by libwebp
let wp = read_file("pic.webp") or new_bytes(0)
let px = webp.decode(wp) or new_bytes(0)
print("\nwebp:", webp.size(wp) or [], "first pixel", [px[0] or 0, px[1] or 0, px[2] or 0, px[3] or 0])
let sz = webp.size(wp) or [0, 0]
let lossy = webp.encode(px, sz[0] or 0, sz[1] or 0, 50.0) or new_bytes(0)
let exact = webp.encode_lossless(px, sz[0] or 0, sz[1] or 0) or new_bytes(0)
print("webp encode: lossy", len(lossy), "bytes, lossless", len(exact), "bytes, same pixels back:", (webp.decode(exact) or new_bytes(0)) == px)

# PDF: pages, sizes and text via Poppler
if let doc = pdf.open("notes.pdf") {
  print("\npdf:", pdf.title(doc), "|", pdf.pages(doc), "pages | page 1 is", pdf.page_size(doc, 0) or [], "points")
  for i in 0..pdf.pages(doc) { print("page", i + 1, "text:", replace(trim(pdf.text(doc, i) or ""), "\n", " / ")) }
  pdf.close(doc)
}

# Video: container + streams via FFmpeg's libavformat
if let v = video.open("clip.mp4") {
  print("\nvideo:", video.format(v) or "?", "|", video.seconds(v) or 0.0, "s |", video.bit_rate(v) or 0, "bit/s")
  for i in 0..(video.streams(v) or 0) {
    if (video.kind(v, i) or "") == "video" { print("stream", i, ": video", video.codec(v, i) or "?", video.size(v, i) or [], video.fps(v, i) or 0.0, "fps") }
    else { print("stream", i, ":", video.kind(v, i) or "?", video.codec(v, i) or "?", video.sample_rate(v, i) or 0, "Hz") }
  }
  let frame = video.frame(v, 0, 1.0) or new_bytes(0)
  print("frame at 1 s:", len(frame), "RGBA bytes, first pixel", [frame[0] or 0, frame[1] or 0, frame[2] or 0, frame[3] or 0])
  video.close(v)
}
